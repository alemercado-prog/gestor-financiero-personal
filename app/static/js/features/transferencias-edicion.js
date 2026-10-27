/* Edición de transferencias y pagos de tarjeta en el modal compartido. */

import { apiFetch } from "../core/api.js";
import { mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, numero } from "../core/format.js";
import { valorMonto, establecerMonto } from "../core/money.js";
import { abrirModalEdicion, notaBloqueo } from "../core/modal-edicion.js";
import { state, simboloDeCuenta, aplicarSaldos, recargarCatalogos } from "../store.js";

const centavos = (n) => Math.round(n * 100);
const cuentaPorId = (id) => state.cuentas.find((c) => c.id_cuenta === Number(id));

/* Fondos usables de una cuenta: el saldo, o (en tarjetas) el límite menos la deuda. */
function disponible(cuenta) {
  const saldo = numero(cuenta.saldo_actual);
  if (cuenta.tipo_cuenta !== "credito") return saldo;
  return numero(cuenta.cuenta_credito && cuenta.cuenta_credito.limite_credito) + saldo;
}

function montoParaCampo(valor) {
  const redondeado = Math.floor(valor * 100) / 100;
  return Number.isInteger(redondeado) ? String(redondeado) : redondeado.toFixed(2);
}

const detalleDe = (t, rol) => (t.detalles || []).find((d) => d.rol === rol);
const fechaParaCampo = (v) => String(v || "").slice(0, 16);

function opciones(lista, seleccionada) {
  const items = lista.map((c) => {
    const sel = String(seleccionada) === String(c.id_cuenta) ? " selected" : "";
    return `<option value="${c.id_cuenta}"${sel}>${escaparHtml(c.nombre)} · ${escaparHtml(simboloDeCuenta(c.id_cuenta))}</option>`;
  }).join("");
  return `<option value="">Selecciona…</option>${items}`;
}

function textoDeuda(cuenta, saldo) {
  const simbolo = simboloDeCuenta(cuenta.id_cuenta);
  return cuenta.tipo_cuenta === "credito"
    ? `una deuda de ${formatearMonto(Math.max(0, -saldo), simbolo)}`
    : formatearMonto(saldo, simbolo);
}

export async function abrirEdicionTransferencia(id, { abridor, alGuardar, alRecargar, alCerrar } = {}) {
  if (abridor) abridor.disabled = true;
  let info;
  try {
    info = await apiFetch(`/transferencias/${id}/edicion`);
  } catch (err) {
    mostrarToast(err.message, "error");
    if (err.status === 404 && alRecargar) alRecargar();
    return;
  } finally {
    if (abridor) abridor.disabled = false;
  }

  const trx = info.transaccion;
  const permitidos = new Set(info.campos || []);
  const puede = (campo) => permitidos.has(campo);
  const detOrigen = detalleDe(trx, "origen");
  const detDestino = detalleDe(trx, "destino");
  const idOrigen0 = detOrigen ? detOrigen.id_cuenta : null;
  const idDestino0 = detDestino ? detDestino.id_cuenta : null;
  const destino0 = cuentaPorId(idDestino0);
  const esPago = !!destino0 && destino0.tipo_cuenta === "credito";
  const monto0 = numero(trx.monto_total);
  const descripcion0 = trx.descripcion || "";
  const fecha0 = fechaParaCampo(trx.fecha_movimiento || trx.fecha_creacion);

  const activas = () => state.cuentas.filter((c) => c.activa);
  const tarjetas = (sel) => state.cuentas.filter((c) => c.tipo_cuenta === "credito" && (c.activa || String(c.id_cuenta) === String(sel)));
  const incluirSel = (lista, sel) => {
    const extra = state.cuentas.find((c) => String(c.id_cuenta) === String(sel) && !lista.includes(c));
    return extra ? [...lista, extra] : lista;
  };

  const rotuloDestino = esPago ? "Tarjeta a pagar" : "Cuenta de destino";
  const rotuloOrigen = esPago ? "Pagar desde" : "Cuenta de origen";
  const swap = esPago ? "" : `
    <div class="tre-swap">
      <button type="button" class="btn btn-icon btn-ghost" id="te-intercambiar" aria-label="Intercambiar origen y destino" title="Intercambiar origen y destino"><i data-lucide="arrow-up-down" aria-hidden="true"></i></button>
    </div>`;
  const campoOrigen = `
    <div class="form-field"><label class="label" for="te-origen">${rotuloOrigen}</label>
      <select id="te-origen" aria-describedby="te-err-origen te-saldo"></select>
      <p class="campo-error" id="te-err-origen"></p>
      <p class="tr-saldo" id="te-saldo"></p>
    </div>`;
  const campoDestino = `
    <div class="form-field"><label class="label" for="te-destino">${rotuloDestino}</label>
      <select id="te-destino" aria-describedby="te-err-destino"></select>
      <p class="campo-error" id="te-err-destino"></p>
    </div>`;

  const cuerpo = document.createElement("form");
  cuerpo.className = "tre-form";
  cuerpo.noValidate = true;
  cuerpo.innerHTML = `
    ${esPago ? campoDestino + campoOrigen : campoOrigen + swap + campoDestino}
    <div class="form-field"><label class="label" for="te-monto">Monto</label>
      <div class="mov-monto-grupo">
        <span class="mov-moneda" id="te-moneda"></span>
        <input id="te-monto" type="text" inputmode="decimal" class="input-dinero" placeholder="0" autocomplete="off" aria-describedby="te-err-monto">
      </div>
      <p class="campo-error" id="te-err-monto"></p>
    </div>
    <div class="tr-moneda-aviso hidden" id="te-moneda-aviso" role="status"></div>
    <div class="form-field"><label class="label" for="te-fecha">${esPago ? "Fecha del pago" : "Fecha y hora"}</label>
      <input id="te-fecha" type="datetime-local" aria-describedby="te-err-fecha">
      <p class="campo-error" id="te-err-fecha"></p>
    </div>
    <div class="form-field"><label class="label" for="te-descripcion">Descripción</label>
      <input id="te-descripcion" type="text" maxlength="255" autocomplete="off">
    </div>
    <div class="tr-resumen tre-impacto hidden" id="te-impacto" aria-live="polite" aria-atomic="true"></div>`;

  const q = (sel) => cuerpo.querySelector(sel);
  const selOrigen = q("#te-origen");
  const selDestino = q("#te-destino");
  const inMonto = q("#te-monto");
  const inFecha = q("#te-fecha");
  const inDesc = q("#te-descripcion");

  function llenar(sel, lista, valor) {
    sel.innerHTML = opciones(incluirSel(lista, valor), valor);
    sel.value = String(valor || "");
  }
  /* Origen y destino se excluyen entre sí; en pago, el destino siempre es una tarjeta. */
  function refrescarSelects() {
    const o = selOrigen.value;
    const d = selDestino.value;
    llenar(selOrigen, activas().filter((c) => String(c.id_cuenta) !== d), o);
    llenar(selDestino, esPago ? tarjetas(d) : activas().filter((c) => String(c.id_cuenta) !== o), d);
  }

  llenar(selOrigen, activas(), idOrigen0);
  llenar(selDestino, esPago ? tarjetas(idDestino0) : activas(), idDestino0);
  refrescarSelects();
  establecerMonto(inMonto, montoParaCampo(monto0));
  inFecha.value = fecha0;
  inDesc.value = descripcion0;

  selOrigen.disabled = !puede("id_cuenta_origen");
  selDestino.disabled = !puede("id_cuenta_destino");
  inMonto.disabled = !puede("monto");
  inFecha.disabled = !puede("fecha_movimiento");
  inDesc.disabled = !puede("descripcion");
  const btnSwap = q("#te-intercambiar");
  if (btnSwap) btnSwap.disabled = selOrigen.disabled || selDestino.disabled;

  let modal = null;
  let inexistente = false;
  let monedaDistinta = false;

  /* Al editar, el saldo actual ya descontó el monto original: lo devolvemos para saber lo que realmente se puede usar. */
  function disponibleEfectivo(cuenta) {
    const ajuste = (cuenta.id_cuenta === idOrigen0 ? monto0 : 0) - (cuenta.id_cuenta === idDestino0 ? monto0 : 0);
    return disponible(cuenta) + ajuste;
  }

  function error(idCampo, mensaje) {
    const campo = q(`#te-${idCampo}`);
    q(`#te-err-${idCampo}`).textContent = mensaje || "";
    if (mensaje) campo.setAttribute("aria-invalid", "true");
    else campo.removeAttribute("aria-invalid");
  }

  function valores() {
    return {
      origen: cuentaPorId(selOrigen.value),
      destino: cuentaPorId(selDestino.value),
      monto: valorMonto(inMonto),
    };
  }

  function cambiaMonto(monto) { return puede("monto") && centavos(monto) !== centavos(monto0); }
  function cambiaCuentas(origen, destino) {
    return (puede("id_cuenta_origen") && origen && origen.id_cuenta !== idOrigen0)
      || (puede("id_cuenta_destino") && destino && destino.id_cuenta !== idDestino0);
  }

  /* Devuelve true si todo es válido; con `mostrar` pinta los errores bajo cada campo. */
  function validar(mostrar = true) {
    const { origen, destino, monto } = valores();
    const errores = {};
    if (!origen) errores.origen = esPago ? "Elige la cuenta desde la que se paga." : "Elige la cuenta de origen.";
    if (!destino) errores.destino = esPago ? "Elige la tarjeta a pagar." : "Elige la cuenta de destino.";
    if (origen && destino && origen.id_cuenta === destino.id_cuenta) errores.destino = "El destino debe ser otra cuenta.";
    if (puede("monto") && !(monto > 0)) errores.monto = "Ingresa un monto mayor a cero.";
    else if (origen && (cambiaMonto(monto) || cambiaCuentas(origen, destino)) && monto > 0
      && centavos(monto) > centavos(disponibleEfectivo(origen))) {
      errores.monto = `El monto supera el saldo disponible (${formatearMonto(disponibleEfectivo(origen), simboloDeCuenta(origen.id_cuenta))}).`;
    }
    if (mostrar) {
      error("origen", errores.origen);
      error("destino", errores.destino);
      error("monto", errores.monto);
    }
    return !Object.keys(errores).length;
  }

  function actualizarAvisoMoneda(origen, destino) {
    monedaDistinta = !!origen && !!destino && origen.id_moneda !== destino.id_moneda;
    const caja = q("#te-moneda-aviso");
    caja.classList.toggle("hidden", !monedaDistinta);
    const rotulo = esPago ? "la tarjeta" : "el destino";
    caja.textContent = monedaDistinta
      ? `${origen.nombre} usa ${simboloDeCuenta(origen.id_cuenta)} y ${rotulo} ${destino.nombre} usa ${simboloDeCuenta(destino.id_cuenta)}. `
        + "Todavía no hay conversión de moneda: elige cuentas con la misma moneda para continuar."
      : "";
  }

  /* Revierte la transferencia original y aplica la nueva sobre los saldos actuales. */
  function renderImpacto(origen, destino, monto) {
    const caja = q("#te-impacto");
    const delta = new Map();
    const suma = (id, v) => delta.set(id, (delta.get(id) || 0) + v);
    if (!(monto > 0) || !origen || !destino || origen.id_cuenta === destino.id_cuenta || monedaDistinta) {
      caja.classList.add("hidden");
      caja.textContent = "";
      return;
    }
    suma(idOrigen0, monto0);
    suma(idDestino0, -monto0);
    suma(origen.id_cuenta, -monto);
    suma(destino.id_cuenta, monto);
    const lineas = [];
    for (const [idCuenta, d] of delta) {
      if (centavos(d) === 0) continue;
      const cuenta = cuentaPorId(idCuenta);
      if (!cuenta) continue;
      const antes = numero(cuenta.saldo_actual);
      lineas.push(`<li>${cuenta.tipo_cuenta === "credito" ? "La tarjeta" : "La cuenta"} <strong>${escaparHtml(cuenta.nombre)}</strong> pasará de `
        + `<strong>${escaparHtml(textoDeuda(cuenta, antes))}</strong> a <strong>${escaparHtml(textoDeuda(cuenta, antes + d))}</strong>.</li>`);
    }
    caja.classList.toggle("hidden", !lineas.length);
    caja.innerHTML = lineas.length ? `<ul>${lineas.join("")}</ul>` : "";
  }

  function diferencias() {
    const { origen, destino, monto } = valores();
    const cuerpoPatch = {};
    if (puede("id_cuenta_origen") && origen && origen.id_cuenta !== idOrigen0) cuerpoPatch.id_cuenta_origen = origen.id_cuenta;
    if (puede("id_cuenta_destino") && destino && destino.id_cuenta !== idDestino0) cuerpoPatch.id_cuenta_destino = destino.id_cuenta;
    if (cambiaMonto(monto)) cuerpoPatch.monto = monto;
    if (puede("fecha_movimiento") && inFecha.value && inFecha.value !== fecha0) cuerpoPatch.fecha_movimiento = inFecha.value;
    if (puede("descripcion") && inDesc.value.trim() !== descripcion0.trim()) cuerpoPatch.descripcion = inDesc.value.trim() || null;
    return cuerpoPatch;
  }

  function refrescar(mostrarErrores = true) {
    const { origen, destino, monto } = valores();
    q("#te-saldo").textContent = origen
      ? `${origen.tipo_cuenta === "credito" ? "Disponible (límite − deuda)" : "Saldo disponible"}: `
        + formatearMonto(disponibleEfectivo(origen), simboloDeCuenta(origen.id_cuenta))
      : "";
    const base = esPago ? (destino || origen) : origen;
    const simbolo = base ? simboloDeCuenta(base.id_cuenta) : "";
    q("#te-moneda").textContent = simbolo;
    q("#te-moneda").classList.toggle("hidden", !simbolo);
    actualizarAvisoMoneda(origen, destino);
    validar(mostrarErrores);
    renderImpacto(origen, destino, monto);
    if (modal) modal.actualizarEstado();
  }

  selOrigen.addEventListener("change", () => { refrescarSelects(); refrescar(); });
  selDestino.addEventListener("change", () => { refrescarSelects(); refrescar(); });
  inMonto.addEventListener("input", () => refrescar());
  inFecha.addEventListener("input", () => modal && modal.actualizarEstado());
  inDesc.addEventListener("input", () => modal && modal.actualizarEstado());
  if (btnSwap) {
    btnSwap.addEventListener("click", () => {
      const o = selOrigen.value;
      const d = selDestino.value;
      llenar(selOrigen, activas(), d);
      llenar(selDestino, activas(), o);
      refrescarSelects();
      refrescar();
    });
  }

  function errorNoExiste() {
    inexistente = true;
    const caja = document.createElement("div");
    caja.className = "tre-noexiste";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm btn-ghost";
    btn.textContent = "Recargar el histórico";
    btn.addEventListener("click", () => { modal.cerrar(true); if (alRecargar) alRecargar(); });
    caja.append(notaBloqueo("Esta operación ya no existe: pudo haberse eliminado desde otra sesión."), btn);
    modal.setNota(caja);
    return new Error("Esta operación ya no existe. Recarga el histórico para ver el estado actual.");
  }

  modal = abrirModalEdicion({
    titulo: esPago ? "Editar pago de tarjeta" : "Editar transferencia",
    cuerpo,
    abridor,
    tieneCambios: () => Object.keys(diferencias()).length > 0,
    puedeGuardar: () => !inexistente && !monedaDistinta && validar(false),
    alCerrar,
    onGuardar: async () => {
      const patch = diferencias();
      if (!Object.keys(patch).length) return;
      if (!validar(true)) throw new Error("Revisa los campos marcados antes de guardar.");
      let resp;
      try {
        resp = await apiFetch(`/transferencias/${id}`, { method: "PATCH", body: patch });
      } catch (err) {
        if (err.status === 404) throw errorNoExiste();
        throw err;
      }
      aplicarSaldos(resp.saldos);
      try { await recargarCatalogos(); } catch (_) { /* los saldos ya se aplicaron localmente */ }
      if (alGuardar) alGuardar(resp.transaccion);
      mostrarToast(esPago ? "Pago de tarjeta actualizado." : "Transferencia actualizada.", "success");
    },
  });

  if (info.motivo || permitidos.size < 5) {
    modal.setNota(info.motivo || "Algunos campos no se pueden editar en esta operación.");
  }
  if (window.lucide) window.lucide.createIcons();
  refrescar(false);
}
