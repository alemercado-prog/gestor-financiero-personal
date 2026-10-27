/* Edición de un movimiento (gasto o ingreso) dentro del modal compartido. */

import { apiFetch } from "../core/api.js";
import { mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, numero } from "../core/format.js";
import { valorMonto, establecerMonto } from "../core/money.js";
import { abrirModalEdicion, notaBloqueo } from "../core/modal-edicion.js";
import {
  state, opcionesCategorias, simboloDeCuenta, aplicarSaldos, emitir,
} from "../store.js";

const centavos = (n) => Math.round(n * 100);
const etiquetaTipo = (nombre) => nombre.charAt(0).toUpperCase() + nombre.slice(1);
const SEGMENTO = { "-1": ["seg-gasto", "minus"], "1": ["seg-ingreso", "plus"] };

function pintarIconos(raiz) {
  if (window.lucide) window.lucide.createIcons({ root: raiz });
}

function opcionesCuenta(seleccionada) {
  return state.cuentas
    .filter((c) => c.activa || c.id_cuenta === Number(seleccionada))
    .map((c) => {
      const sel = c.id_cuenta === Number(seleccionada) ? " selected" : "";
      const simbolo = (c.moneda && c.moneda.simbolo) || simboloDeCuenta(c.id_cuenta);
      return `<option value="${c.id_cuenta}"${sel}>${escaparHtml(c.nombre)} · ${escaparHtml(simbolo)}</option>`;
    })
    .join("");
}

const cuentaPorId = (id) => state.cuentas.find((c) => c.id_cuenta === Number(id));
const esTarjeta = (id) => { const c = cuentaPorId(id); return !!c && c.tipo_cuenta === "credito"; };

/* Abre el modal de edición del movimiento `id`.
   opciones.alGuardar(transaccion) recibe la transacción actualizada;
   opciones.alNoExiste() se llama cuando el movimiento ya no existe (recargar la lista). */
export async function editarMovimiento(id, abridor, { alGuardar, alNoExiste } = {}) {
  let info;
  try {
    info = await apiFetch(`/transacciones/${id}/edicion`);
  } catch (err) {
    if (err.status === 404) {
      mostrarToast("El movimiento ya no existe.", "warning");
      if (alNoExiste) alNoExiste();
    } else {
      mostrarToast(err.message, "error");
    }
    return;
  }

  const t = info.transaccion;
  const permitidos = new Set(info.campos || []);
  const puede = (campo) => permitidos.has(campo);
  const detallesIni = t.detalles || [];
  const dividido = detallesIni.length > 1;
  const tiposEditables = [...state.tipos]
    .filter((x) => x.factor_multiplicador !== 0)
    .sort((a, b) => a.factor_multiplicador - b.factor_multiplicador);
  const factorIni = t.tipo_movimiento ? t.tipo_movimiento.factor_multiplicador : 0;

  const ini = {
    tipo: t.id_tipo_movimiento,
    categoria: t.id_categoria || 0,
    monto: numero(t.monto_total),
    cuenta: detallesIni.length ? detallesIni[0].id_cuenta : 0,
    fecha: String(t.fecha_movimiento || "").slice(0, 16),
    venc: String(t.fecha_vencimiento || "").slice(0, 10),
    desc: t.descripcion || "",
  };

  const cuerpo = document.createElement("form");
  cuerpo.className = "med-form";
  cuerpo.noValidate = true;
  cuerpo.setAttribute("autocomplete", "off");
  cuerpo.innerHTML = `
    <div class="form-field">
      <span class="label" id="med-tipo-etiqueta">Tipo de movimiento</span>
      <div class="seg-tipo" id="med-tipo" role="radiogroup" aria-labelledby="med-tipo-etiqueta">
        ${tiposEditables.map((x) => {
          const [clase, icono] = SEGMENTO[String(Math.sign(x.factor_multiplicador))];
          return `<label class="seg-opcion ${clase}">
            <input type="radio" name="med-tipo" value="${x.id_tipo_movimiento}" ${x.id_tipo_movimiento === ini.tipo ? "checked" : ""}>
            <span class="seg-cara"><i data-lucide="${icono}" aria-hidden="true"></i>${escaparHtml(etiquetaTipo(x.nombre))}</span>
          </label>`;
        }).join("")}
      </div>
    </div>
    <div class="form-field">
      <label class="label" for="med-categoria">Categoría</label>
      <select id="med-categoria"></select>
      <p class="campo-error" id="med-err-categoria" role="alert"></p>
    </div>
    <div class="form-field" id="med-simple">
      <label class="label" for="med-cuenta">Cuenta</label>
      <select id="med-cuenta">${opcionesCuenta(ini.cuenta)}</select>
      <p class="campo-error" id="med-err-cuenta" role="alert"></p>
    </div>
    <div class="form-field">
      <label class="label" for="med-monto">Monto total</label>
      <div class="mov-monto-grupo">
        <span class="mov-moneda hidden" id="med-moneda" aria-hidden="true"></span>
        <input id="med-monto" type="text" inputmode="decimal" class="input-dinero" placeholder="0" autocomplete="off">
      </div>
      <p class="campo-error" id="med-err-monto" role="alert"></p>
    </div>
    <div class="med-division hidden" id="med-division">
      <span class="label" id="med-partes-etiqueta">Pago dividido entre cuentas</span>
      <div class="split-rows" id="med-partes" role="group" aria-labelledby="med-partes-etiqueta"></div>
      <p class="campo-error" id="med-err-detalles" role="alert"></p>
      <span class="med-suma" id="med-suma" aria-live="polite"></span>
    </div>
    <div class="med-par">
      <div class="form-field">
        <label class="label" for="med-fecha">Fecha y hora</label>
        <input id="med-fecha" type="datetime-local">
        <p class="campo-error" id="med-err-fecha" role="alert"></p>
      </div>
      <div class="form-field hidden" id="med-venc-campo">
        <label class="label" for="med-venc">Vencimiento</label>
        <input id="med-venc" type="date">
      </div>
    </div>
    <div class="form-field">
      <label class="label" for="med-desc">Descripción</label>
      <input id="med-desc" maxlength="255" placeholder="Opcional">
    </div>
    <div class="med-impacto hidden" id="med-impacto" aria-live="polite"></div>`;

  const q = (sel) => cuerpo.querySelector(sel);
  const selCategoria = q("#med-categoria");
  const selCuenta = q("#med-cuenta");
  const inMonto = q("#med-monto");
  const inFecha = q("#med-fecha");
  const inVenc = q("#med-venc");
  const inDesc = q("#med-desc");
  const contPartes = q("#med-partes");

  /* Estado inicial de los campos */
  const tipoActual = () => {
    const r = cuerpo.querySelector("#med-tipo input:checked");
    return r ? state.tipos.find((x) => x.id_tipo_movimiento === Number(r.value)) : null;
  };

  function cargarCategorias(conservar) {
    const tipo = tipoActual();
    selCategoria.innerHTML = opcionesCategorias(tipo ? tipo.nombre : "");
    if (conservar) selCategoria.value = String(conservar);
    if (conservar && selCategoria.value !== String(conservar) && t.categoria && t.id_categoria === conservar) {
      const op = document.createElement("option");
      op.value = String(conservar);
      op.textContent = t.categoria.nombre;
      selCategoria.append(op);
      selCategoria.value = String(conservar);
    }
  }
  cargarCategorias(ini.categoria);

  establecerMonto(inMonto, t.monto_total);
  inFecha.value = ini.fecha;
  inVenc.value = ini.venc;
  inDesc.value = ini.desc;
  if (!dividido && !selCuenta.value && ini.cuenta) selCuenta.value = String(ini.cuenta);

  if (dividido) {
    contPartes.innerHTML = detallesIni.map((d, i) => `
      <div class="split-row">
        <select class="detalle-cuenta" aria-label="Cuenta del pago ${i + 1}">${opcionesCuenta(d.id_cuenta)}</select>
        <input class="detalle-monto input-dinero" type="text" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="Monto del pago ${i + 1}">
      </div>`).join("");
    [...contPartes.querySelectorAll(".detalle-monto")].forEach((el, i) => establecerMonto(el, detallesIni[i].monto_parcial));
    q("#med-simple").classList.add("hidden");
    q("#med-division").classList.remove("hidden");
  }

  /* Bloqueos por campo */
  const bloquear = (nodos, campo) => {
    if (puede(campo)) return;
    nodos.forEach((n) => { n.disabled = true; });
  };
  bloquear(cuerpo.querySelectorAll("#med-tipo input"), "id_tipo_movimiento");
  bloquear([selCategoria], "id_categoria");
  bloquear([selCuenta, ...contPartes.querySelectorAll("select")], "detalles");
  bloquear([inMonto], "monto_total");
  if (dividido && !puede("monto_total")) inMonto.disabled = true;
  bloquear([inFecha], "fecha_movimiento");
  bloquear([inVenc], "fecha_vencimiento");
  bloquear([inDesc], "descripcion");
  if (!puede("detalles")) contPartes.querySelectorAll("input").forEach((n) => { n.disabled = true; });

  /* Lecturas */
  const filas = () => [...contPartes.querySelectorAll(".split-row")];
  const partes = () => (dividido
    ? filas().map((r) => ({
      id_cuenta: Number(r.querySelector(".detalle-cuenta").value),
      monto_parcial: valorMonto(r.querySelector(".detalle-monto")),
    }))
    : [{ id_cuenta: Number(selCuenta.value), monto_parcial: valorMonto(inMonto) }]);
  const cuentasActuales = () => partes().map((p) => p.id_cuenta).filter(Boolean);
  const hayTarjeta = () => cuentasActuales().some(esTarjeta);
  const vencVisible = () => hayTarjeta();

  function simboloUnico() {
    const s = new Set(cuentasActuales().map((c) => simboloDeCuenta(c)).filter(Boolean));
    return s.size === 1 ? [...s][0] : "";
  }

  function setError(clave, mensaje, campo) {
    const p = q(`#med-err-${clave}`);
    if (!p) return;
    p.textContent = mensaje || "";
    const nodo = campo || q(`#med-${clave}`);
    if (nodo) {
      if (mensaje) { nodo.setAttribute("aria-invalid", "true"); nodo.setAttribute("aria-describedby", p.id); }
      else { nodo.removeAttribute("aria-invalid"); nodo.removeAttribute("aria-describedby"); }
    }
  }

  /* Validación: devuelve true si no hay errores y los pinta inline. */
  function validar() {
    const total = valorMonto(inMonto);
    const tipo = tipoActual();
    let ok = true;
    const falla = (clave, msg, campo) => { setError(clave, msg, campo); if (msg) ok = false; };

    const necesitaCategoria = !!tipo && (tipo.id_tipo_movimiento !== ini.tipo || ini.categoria);
    falla("categoria", necesitaCategoria && !Number(selCategoria.value) ? "Selecciona una categoría." : "");
    falla("monto", puede("monto_total") && total <= 0 ? "Ingresa un monto mayor a 0." : "");
    falla("fecha", puede("fecha_movimiento") && !inFecha.value ? "Indica la fecha y hora." : "");

    if (dividido) {
      const ps = partes();
      let msg = "";
      if (puede("detalles") || puede("monto_total")) {
        if (ps.some((p) => !p.id_cuenta || p.monto_parcial <= 0)) msg = "Completa la cuenta y el monto de cada fila.";
        else if (centavos(ps.reduce((a, p) => a + p.monto_parcial, 0)) !== centavos(total)) msg = "La suma de los pagos debe ser igual al monto total.";
      }
      falla("detalles", msg, contPartes);
    } else {
      falla("cuenta", puede("detalles") && !Number(selCuenta.value) ? "Selecciona una cuenta." : "");
    }
    return ok;
  }

  /* Cuerpo del PATCH con solo lo que cambió. */
  function diferencias() {
    const cuerpoPatch = {};
    const tipo = tipoActual();
    if (puede("id_tipo_movimiento") && tipo && tipo.id_tipo_movimiento !== ini.tipo) cuerpoPatch.id_tipo_movimiento = tipo.id_tipo_movimiento;
    const cat = Number(selCategoria.value);
    if (puede("id_categoria") && cat && cat !== ini.categoria) cuerpoPatch.id_categoria = cat;
    const total = valorMonto(inMonto);
    if (puede("monto_total") && centavos(total) !== centavos(ini.monto)) cuerpoPatch.monto_total = total;

    if (puede("detalles") || puede("monto_total")) {
      const ps = partes();
      if (dividido) {
        const igual = ps.length === detallesIni.length
          && ps.every((p, i) => p.id_cuenta === detallesIni[i].id_cuenta && centavos(p.monto_parcial) === centavos(numero(detallesIni[i].monto_parcial)));
        if (!igual) cuerpoPatch.detalles = ps;
      } else if (puede("detalles") && ps[0].id_cuenta !== ini.cuenta) {
        cuerpoPatch.detalles = [{ id_cuenta: ps[0].id_cuenta, monto_parcial: total }];
      }
    }

    const desc = inDesc.value.trim();
    if (puede("descripcion") && desc !== ini.desc.trim()) cuerpoPatch.descripcion = desc || null;
    if (puede("fecha_movimiento") && inFecha.value && inFecha.value !== ini.fecha) cuerpoPatch.fecha_movimiento = inFecha.value;
    if (puede("fecha_vencimiento")) {
      const venc = vencVisible() ? inVenc.value : "";
      if (venc !== ini.venc) cuerpoPatch.fecha_vencimiento = venc || null;
    }
    return cuerpoPatch;
  }

  /* Resumen de impacto en los saldos (antes de guardar). */
  function actualizarImpacto() {
    const caja = q("#med-impacto");
    const tipo = tipoActual();
    const financiero = puede("monto_total") || puede("detalles") || puede("id_tipo_movimiento");
    const lineas = [];
    if (financiero && tipo && validarSilencioso()) {
      const delta = new Map();
      for (const d of detallesIni) delta.set(d.id_cuenta, (delta.get(d.id_cuenta) || 0) - numero(d.monto_parcial) * factorIni);
      for (const p of partes()) delta.set(p.id_cuenta, (delta.get(p.id_cuenta) || 0) + p.monto_parcial * tipo.factor_multiplicador);
      for (const [idCuenta, d] of delta) {
        const cuenta = cuentaPorId(idCuenta);
        if (!cuenta || Math.abs(d) < 0.005) continue;
        const antes = numero(cuenta.saldo_actual);
        const simbolo = simboloDeCuenta(idCuenta);
        lineas.push(`La cuenta ${cuenta.nombre} pasará de ${formatearMonto(antes, simbolo)} a ${formatearMonto(antes + d, simbolo)}`);
      }
    }
    caja.replaceChildren();
    if (lineas.length) {
      const ul = document.createElement("ul");
      for (const l of lineas) { const li = document.createElement("li"); li.textContent = l; ul.append(li); }
      caja.append(ul);
    }
    caja.classList.toggle("hidden", !lineas.length);
  }

  function validarSilencioso() {
    if (!puede("monto_total") && !puede("detalles")) return true;
    const total = valorMonto(inMonto);
    if (puede("monto_total") && total <= 0) return false;
    const ps = partes();
    if (ps.some((p) => !p.id_cuenta)) return false;
    return centavos(ps.reduce((a, p) => a + p.monto_parcial, 0)) === centavos(total) && ps.every((p) => p.monto_parcial > 0);
  }

  function actualizarVista() {
    const simbolo = simboloUnico();
    const moneda = q("#med-moneda");
    moneda.textContent = simbolo;
    moneda.classList.toggle("hidden", !simbolo);
    q("#med-venc-campo").classList.toggle("hidden", !vencVisible());
    if (dividido) {
      const suma = partes().reduce((a, p) => a + p.monto_parcial, 0);
      const total = valorMonto(inMonto);
      const el = q("#med-suma");
      el.textContent = `Asignado ${formatearMonto(suma, simbolo)} / ${formatearMonto(total, simbolo)}`;
      el.className = `med-suma ${centavos(suma) === centavos(total) && total > 0 ? "ok" : "bad"}`;
    }
    validar();
    actualizarImpacto();
  }

  const refrescar = () => { actualizarVista(); modal.actualizarEstado(); modal.limpiarError(); };

  cuerpo.addEventListener("input", refrescar);
  cuerpo.addEventListener("change", (e) => {
    if (e.target.name === "med-tipo") cargarCategorias(Number(e.target.value) === ini.tipo ? ini.categoria : 0);
    refrescar();
  });

  const abridorFoco = {
    get isConnected() { return true; },
    focus() {
      const el = abridor && abridor.isConnected ? abridor : document.querySelector(`[data-editar="${id}"]`);
      if (el) el.focus();
    },
  };

  const modal = abrirModalEdicion({
    titulo: "Editar movimiento",
    cuerpo,
    abridor: abridorFoco,
    tieneCambios: () => Object.keys(diferencias()).length > 0,
    puedeGuardar: () => validarSilencioso() && validar(),
    onGuardar: async () => {
      const patch = diferencias();
      let resp;
      try {
        resp = await apiFetch(`/transacciones/${id}`, { method: "PATCH", body: patch });
      } catch (err) {
        if (err.status === 404) {
          const aviso = document.createElement("div");
          aviso.append(notaBloqueo("El movimiento ya no existe."));
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn btn-sm btn-ghost";
          btn.textContent = "Recargar lista";
          btn.addEventListener("click", () => { modal.cerrar(true); if (alNoExiste) alNoExiste(); });
          aviso.append(btn);
          modal.setNota(aviso);
          throw new Error("El movimiento ya no existe. Recarga la lista para ver el estado actual.");
        }
        throw err;
      }
      aplicarSaldos(resp.saldos);
      if (resp.saldos && resp.saldos.length) emitir("catalogos");
      if (alGuardar) alGuardar(resp.transaccion);
      mostrarToast("Movimiento actualizado.", "success");
    },
  });

  if (info.motivo) modal.setNota(notaBloqueo(info.motivo));
  pintarIconos(cuerpo);
  actualizarVista();
  modal.actualizarEstado();
}
