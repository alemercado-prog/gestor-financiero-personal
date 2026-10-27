/* Feature: Tarjetas de crédito (resumen, tarjetas y panel de movimientos). */

import { apiFetch } from "../core/api.js";
import { $, $$ } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFechaHora, numero } from "../core/format.js";
import { CLASE_ESTADO } from "../core/constants.js";
import { state } from "../store.js";
import { editarMovimiento } from "./movimientos-edicion.js";
import { botonEditarHtml } from "./movimientos.js";

const DIAS_POR_VENCER = 5;
const USO_ALTO = 90; // % del límite a partir del cual se avisa "Límite casi agotado"
const USO_MEDIO = 70;
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/* ------------------------------ Fechas ----------------------------------- */
const pad = (n) => String(n).padStart(2, "0");
const fechaIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hoyLocal = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const sumarDias = (fecha, dias) => new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() + dias);
export const diasEntre = (hasta, desde) => Math.round((hasta - desde) / 86400000);
export const fechaCorta = (d) => `${d.getDate()} ${MESES[d.getMonth()]}`;

/* Fecha con ese día de mes (se ajusta en meses más cortos); `mes` puede desbordar el año. */
function fechaDia(anio, mes, dia) {
  const ultimo = new Date(anio, mes + 1, 0).getDate();
  return new Date(anio, mes, Math.min(dia, ultimo));
}
/* Primera fecha >= `desde` que cae en ese día del mes. */
export function proximaFecha(dia, desde) {
  const f = fechaDia(desde.getFullYear(), desde.getMonth(), dia);
  return f < desde ? fechaDia(desde.getFullYear(), desde.getMonth() + 1, dia) : f;
}
/* Última fecha < `antes` que cae en ese día del mes. */
function fechaAnterior(dia, antes) {
  const f = fechaDia(antes.getFullYear(), antes.getMonth(), dia);
  return f >= antes ? fechaDia(antes.getFullYear(), antes.getMonth() - 1, dia) : f;
}

export function textoDias(dias) {
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  if (dias === -1) return "ayer";
  return dias > 0 ? `en ${dias} días` : `hace ${-dias} días`;
}

/* ------------------------- Análisis de una tarjeta ------------------------ */
/* Todo se deriva de `/reportes/tarjetas`: no hay estados de resumen en el backend.
   Saldo del último corte = deuda actual − consumo desde el corte + pagos desde el corte. */
function analizar(t, periodo) {
  const hoy = hoyLocal();
  const deuda = numero(t.deuda);
  const limite = numero(t.limite_credito);
  const proxCorte = proximaFecha(t.dia_corte, hoy);
  const ultCorte = fechaAnterior(t.dia_corte, proxCorte);
  const inicio = sumarDias(ultCorte, 1);
  const consumo = numero(periodo.consumo_periodo);
  const pagos = numero(periodo.pagos_periodo);
  const saldoCerrado = Math.max(0, deuda - consumo + pagos);
  const vencResumen = proximaFecha(t.dia_pago_limite, inicio); // vencimiento del último resumen
  const vencida = saldoCerrado > 0 && vencResumen < hoy;
  const fechaVence = saldoCerrado > 0 ? vencResumen : proximaFecha(t.dia_pago_limite, hoy);
  const diasVence = diasEntre(fechaVence, hoy);
  const uso = limite > 0 ? (deuda / limite) * 100 : 0;
  const porVencer = !vencida && deuda > 0 && diasVence <= DIAS_POR_VENCER;

  const badges = [];
  if (vencida) badges.push(["badge-danger", "Vencida"]);
  else if (porVencer) badges.push(["badge-warning", "Vence pronto"]);
  if (uso > USO_ALTO) badges.push(["badge-warning", "Límite casi agotado"]);
  if (!badges.length) badges.push(["badge-success", "Al día"]);

  return {
    t, deuda, limite, uso, consumo, pagos, badges, vencida, porVencer,
    simbolo: t.simbolo || "",
    inicioPeriodo: inicio, ultCorte, proxCorte, diasCorte: diasEntre(proxCorte, hoy),
    fechaVence, diasVence,
  };
}

/* ------------------------------ Datos ------------------------------------ */
let tarjetas = [];
let cargando = false;
let errorCarga = null;
let peticion = 0;

export async function cargar() {
  const id = ++peticion;
  cargando = true;
  errorCarga = null;
  render();
  try {
    const base = await apiFetch("/reportes/tarjetas");
    const activas = base.tarjetas.filter((t) => {
      const cuenta = state.cuentas.find((c) => c.id_cuenta === t.id_cuenta);
      return !cuenta || cuenta.activa;
    });
    // Consumo y pagos del período actual (desde el último corte): una consulta por cada día de corte distinto.
    const hoy = hoyLocal();
    const porCorte = new Map();
    await Promise.all([...new Set(activas.map((t) => t.dia_corte))].map(async (dia) => {
      const inicio = sumarDias(fechaAnterior(dia, proximaFecha(dia, hoy)), 1);
      const r = await apiFetch(`/reportes/tarjetas?fecha_desde=${fechaIso(inicio)}&fecha_hasta=${fechaIso(hoy)}`);
      porCorte.set(dia, r.tarjetas);
    }));
    if (id !== peticion) return;
    state.tarjetas = base.tarjetas;
    tarjetas = activas.map((t) => analizar(t, (porCorte.get(t.dia_corte) || []).find((p) => p.id_cuenta === t.id_cuenta) || {}));
  } catch (err) {
    if (id !== peticion) return;
    tarjetas = [];
    errorCarga = err.message;
  }
  cargando = false;
  render();
  if (panelAbierto !== null) cargarPanel();
}

/* ------------------------------ Render ----------------------------------- */
function resumenHtml() {
  const porMoneda = new Map();
  for (const a of tarjetas) {
    const m = porMoneda.get(a.simbolo) || { deuda: 0, disponible: 0 };
    m.deuda += a.deuda;
    m.disponible += numero(a.t.disponible);
    porMoneda.set(a.simbolo, m);
  }
  const lineas = (campo) => [...porMoneda].map(([simbolo, m]) =>
    `<span class="tj-monto">${escaparHtml(formatearMonto(m[campo], simbolo))}</span>`).join("");

  const conDeuda = tarjetas.filter((a) => a.deuda > 0).sort((a, b) => a.fechaVence - b.fechaVence);
  const prox = conDeuda[0];
  const venc = prox
    ? `<span class="tj-monto ${prox.vencida || prox.porVencer ? "tj-alerta" : ""}">${escaparHtml(fechaCorta(prox.fechaVence))}</span>
       <span class="small muted">${escaparHtml(prox.t.nombre)} · ${prox.vencida ? "vencida " : ""}${escaparHtml(textoDias(prox.diasVence))}</span>`
    : '<span class="small muted">Sin deudas pendientes</span>';

  return `
    <div class="tj-metrica"><h3>Deuda total</h3>${lineas("deuda")}</div>
    <div class="tj-metrica"><h3>Disponible total</h3>${lineas("disponible")}</div>
    <div class="tj-metrica"><h3>Próximo vencimiento</h3>${venc}</div>`;
}

function tarjetaHtml(a) {
  const { t } = a;
  const claseUso = a.uso > USO_ALTO ? "alto" : a.uso >= USO_MEDIO ? "medio" : "bajo";
  const pct = Math.round(a.uso);
  const nombre = escaparHtml(t.nombre);
  const venceTexto = a.vencida ? "Venció" : "Vence";
  const alertaVence = a.vencida || a.porVencer;
  return `
    <article class="card tj-tarjeta" aria-label="Tarjeta ${nombre}">
      <header class="tj-cab">
        <h3>${nombre} <span class="muted">· ${escaparHtml(a.simbolo)}</span></h3>
        <div class="tj-badges">${a.badges.map(([clase, texto]) => `<span class="badge ${clase}">${texto}</span>`).join("")}</div>
      </header>

      <div class="tj-deuda">
        <span class="tj-etiqueta">Deuda</span>
        <span class="tj-deuda-valor ${a.deuda > 0 ? "con-deuda" : ""}">${escaparHtml(formatearMonto(a.deuda, a.simbolo))}</span>
      </div>

      <div class="tj-uso">
        <div class="tj-barra" role="progressbar" aria-label="Uso del límite de ${nombre}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, pct)}" aria-valuetext="${pct}% del límite usado">
          <span class="tj-barra-relleno ${claseUso}" style="width:${Math.min(100, Math.max(0, a.uso)).toFixed(1)}%"></span>
        </div>
        <span class="tj-uso-pct">${pct}% usado</span>
      </div>
      <dl class="tj-par">
        <div><dt>Disponible</dt><dd>${escaparHtml(formatearMonto(t.disponible, a.simbolo))}</dd></div>
        <div><dt>Límite</dt><dd>${escaparHtml(formatearMonto(t.limite_credito, a.simbolo))}</dd></div>
      </dl>

      <section class="tj-periodo" aria-label="Período actual de ${nombre}">
        <h4>Período actual <span class="muted">· ${escaparHtml(fechaCorta(a.inicioPeriodo))} – ${escaparHtml(fechaCorta(a.proxCorte))}</span></h4>
        <dl class="tj-filas">
          <div><dt>Consumo</dt><dd>${escaparHtml(formatearMonto(a.consumo, a.simbolo))}</dd></div>
          <div><dt>Pagos</dt><dd>${escaparHtml(formatearMonto(a.pagos, a.simbolo))}</dd></div>
        </dl>
      </section>

      <ul class="tj-fechas">
        <li>Próximo corte: <strong>${escaparHtml(fechaCorta(a.proxCorte))}</strong> (${escaparHtml(textoDias(a.diasCorte))})</li>
        <li class="${alertaVence ? "tj-alerta" : ""}">${venceTexto}: <strong>${escaparHtml(fechaCorta(a.fechaVence))}</strong> (${escaparHtml(textoDias(a.diasVence))})</li>
      </ul>

      <footer class="tj-acciones">
        <a class="btn btn-primary" href="/dashboard?vista=transferencias&amp;tarjeta=${t.id_cuenta}" data-pagar="${t.id_cuenta}">Pagar tarjeta</a>
        <button type="button" class="btn btn-ghost" data-ver-mov="${t.id_cuenta}">Ver movimientos</button>
      </footer>
    </article>`;
}

function esqueletoHtml() {
  const tarjeta = `<div class="card tj-tarjeta" aria-hidden="true">
    <span class="sk" style="width:55%"></span><span class="sk tj-sk-grande"></span><span class="sk"></span>
    <span class="sk" style="width:80%"></span><span class="sk" style="width:65%"></span><span class="sk" style="width:70%"></span></div>`;
  return tarjeta.repeat(3);
}

function render() {
  const lista = $("#tarjetas-lista");
  const resumen = $("#tj-resumen");
  lista.setAttribute("aria-busy", String(cargando));

  if (cargando && !tarjetas.length) {
    resumen.innerHTML = "";
    lista.innerHTML = esqueletoHtml();
    return;
  }
  if (errorCarga) {
    resumen.innerHTML = "";
    lista.innerHTML = `<div class="empty tj-estado"><p>No se pudieron cargar las tarjetas.</p><span class="small">${escaparHtml(errorCarga)}</span>
      <div><button type="button" class="btn btn-primary" data-tj-reintentar>Reintentar</button></div></div>`;
    return;
  }
  if (!tarjetas.length) {
    resumen.innerHTML = "";
    lista.innerHTML = `<div class="empty tj-estado"><p>No tienes tarjetas de crédito.</p><span class="small">Crea una desde la pantalla de cuentas.</span>
      <div><button type="button" class="btn btn-primary" data-ir-vista="cuentas">Ir a Cuentas</button></div></div>`;
    return;
  }
  resumen.innerHTML = resumenHtml();
  lista.innerHTML = tarjetas.map(tarjetaHtml).join("");
}

/* ============================ Panel de movimientos ======================== */
let panelAbierto = null; // id de la tarjeta cuyo panel está abierto
let filasPanel = [];
let cargandoPanel = false;
let errorPanel = null;
let peticionPanel = 0;
let disparador = null;

function rangoPeriodo(a, clave) {
  const hoy = hoyLocal();
  switch (clave) {
    case "actual": return [fechaIso(a.inicioPeriodo), fechaIso(hoy)];
    case "anterior": {
      const previo = fechaAnterior(a.t.dia_corte, a.ultCorte);
      return [fechaIso(sumarDias(previo, 1)), fechaIso(a.ultCorte)];
    }
    case "30d": return [fechaIso(sumarDias(hoy, -29)), fechaIso(hoy)];
    default: return ["", ""];
  }
}

const analisisDe = (id) => tarjetas.find((a) => a.t.id_cuenta === id);

export function abrirPanel(id, origen) {
  const a = analisisDe(id);
  if (!a) return;
  panelAbierto = id;
  disparador = origen || null;
  $("#tj-periodo").value = "actual";
  $("#tj-panel-titulo").textContent = `Movimientos · ${a.t.nombre}`;
  $("#tj-panel-sub").textContent = `Compras y abonos de la tarjeta (${a.simbolo})`;
  $("#tj-fondo").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  $("#tj-panel-cerrar").focus();
  cargarPanel();
}

function cerrarPanel() {
  panelAbierto = null;
  $("#tj-fondo").classList.add("hidden");
  document.body.style.overflow = "";
  state.transacciones = [];
  if (disparador && document.contains(disparador)) disparador.focus();
  disparador = null;
}

async function cargarPanel() {
  const a = analisisDe(panelAbierto);
  if (!a) return cerrarPanel();
  const id = ++peticionPanel;
  cargandoPanel = true;
  errorPanel = null;
  renderPanel();
  const [desde, hasta] = rangoPeriodo(a, $("#tj-periodo").value);
  const p = new URLSearchParams({ id_cuenta: String(a.t.id_cuenta), limit: "500" });
  if (desde) p.set("fecha_desde", desde);
  if (hasta) p.set("fecha_hasta", hasta);
  try {
    const lista = await apiFetch("/transacciones?" + p.toString());
    if (id !== peticionPanel) return;
    filasPanel = lista;
    state.transacciones = lista; // el modal de abonos busca la transacción aquí
  } catch (err) {
    if (id !== peticionPanel) return;
    filasPanel = [];
    errorPanel = err.message;
  }
  cargandoPanel = false;
  renderPanel();
}

function filaPanelHtml(t, a) {
  const factor = t.tipo_movimiento ? t.tipo_movimiento.factor_multiplicador : 0;
  const detalles = t.detalles || [];
  const aqui = detalles.filter((d) => d.id_cuenta === a.t.id_cuenta);
  const enTarjeta = aqui.reduce((s, d) => s + numero(d.monto_parcial), 0);
  const esPago = factor === 0 && aqui.some((d) => d.rol === "destino");
  const tipo = esPago ? "Pago" : factor < 0 ? "Compra" : factor > 0 ? "Ingreso" : "Transferencia";
  const claseMonto = esPago ? "monto-ingreso" : factor < 0 ? "monto-gasto" : "";
  const signo = esPago ? "+" : factor < 0 ? "−" : "";
  const parcial = aqui.length && Math.abs(enTarjeta - numero(t.monto_total)) > 0.004
    ? `<span class="small muted">En esta tarjeta: ${escaparHtml(formatearMonto(enTarjeta, a.simbolo))}</span>` : "";
  const estado = String(t.estado || "").replace("_", " ");
  const mora = numero(t.monto_interes) > 0 ? `<span class="badge badge-danger" title="Interés por mora: ${escaparHtml(formatearMonto(t.monto_interes, a.simbolo))}">Mora</span>` : "";
  const puedeAbonar = (t.estado === "pendiente" || t.estado === "pago_parcial")
    && t.tipo_movimiento && t.tipo_movimiento.nombre !== "transferencia";
  return `
    <li class="tj-mov">
      <div class="tj-mov-linea">
        <span class="tj-mov-desc">${escaparHtml(t.descripcion || "—")}</span>
        <span class="tj-mov-monto ${claseMonto}">${signo}${escaparHtml(formatearMonto(t.monto_total, a.simbolo))}</span>
      </div>
      <div class="tj-mov-linea small muted">
        <span>${escaparHtml(formatearFechaHora(t.fecha_movimiento || t.fecha_creacion))} · ${tipo}</span>
        ${parcial}
      </div>
      <div class="tj-mov-linea">
        <span class="tj-mov-badges"><span class="badge ${CLASE_ESTADO[t.estado] || ""}">${escaparHtml(estado.charAt(0).toUpperCase() + estado.slice(1))}</span>${mora}</span>
        <span class="acciones-fila">${botonEditarHtml(t)}${puedeAbonar ? `<button type="button" class="btn btn-sm btn-ghost" data-abonar="${t.id_transaccion}" aria-label="Abonar a ${escaparHtml(t.descripcion || "la transacción")}">Abonar</button>` : ""}</span>
      </div>
    </li>`;
}

function renderPanel() {
  const a = analisisDe(panelAbierto);
  const cuerpo = $("#tj-panel-cuerpo");
  const total = $("#tj-panel-total");
  cuerpo.setAttribute("aria-busy", String(cargandoPanel));
  if (!a) return;

  if (cargandoPanel) {
    total.textContent = "Cargando…";
    cuerpo.innerHTML = `<div aria-hidden="true">${'<div class="tj-mov"><span class="sk"></span><span class="sk" style="width:60%"></span><span class="sk" style="width:40%"></span></div>'.repeat(4)}</div>`;
    return;
  }
  if (errorPanel) {
    total.textContent = "";
    cuerpo.innerHTML = `<div class="empty tj-estado"><p>No se pudieron cargar los movimientos.</p><span class="small">${escaparHtml(errorPanel)}</span>
      <div><button type="button" class="btn btn-primary" data-tj-panel-reintentar>Reintentar</button></div></div>`;
    return;
  }
  if (!filasPanel.length) {
    total.textContent = "0 movimientos";
    cuerpo.innerHTML = '<div class="empty tj-estado"><p>No hay movimientos en este período.</p></div>';
    return;
  }
  let compras = 0;
  let pagos = 0;
  for (const t of filasPanel) {
    const aqui = (t.detalles || []).filter((d) => d.id_cuenta === a.t.id_cuenta);
    const monto = aqui.length ? aqui.reduce((s, d) => s + numero(d.monto_parcial), 0) : numero(t.monto_total);
    const factor = t.tipo_movimiento ? t.tipo_movimiento.factor_multiplicador : 0;
    if (factor === 0 && aqui.some((d) => d.rol === "destino")) pagos += monto;
    else if (factor < 0) compras += monto;
  }
  total.innerHTML = `${filasPanel.length} ${filasPanel.length === 1 ? "movimiento" : "movimientos"} · `
    + `Compras <strong>${escaparHtml(formatearMonto(compras, a.simbolo))}</strong> · Pagos <strong>${escaparHtml(formatearMonto(pagos, a.simbolo))}</strong>`;
  cuerpo.innerHTML = `<ul class="tj-movs">${filasPanel.map((t) => filaPanelHtml(t, a)).join("")}</ul>`;
}

/* Mantiene el foco dentro del panel mientras está abierto. */
function atraparFoco(e) {
  if (e.key === "Escape") { e.stopPropagation(); return cerrarPanel(); }
  if (e.key !== "Tab") return;
  const foco = $$("button:not([disabled]), select, [href]", $("#tj-panel")).filter((el) => el.offsetParent !== null);
  if (!foco.length) return;
  const primero = foco[0];
  const ultimo = foco[foco.length - 1];
  if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
  else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
}

/* ============================ Ciclo de vida =============================== */
export function entrar() {
  if (panelAbierto !== null) cerrarPanel();
}

export function bind() {
  $("#view-tarjetas").addEventListener("click", (e) => {
    const editar = e.target.closest("[data-editar]");
    if (editar) {
      return editarMovimiento(Number(editar.dataset.editar), editar, { alGuardar: () => cargar(), alNoExiste: () => cargarPanel() });
    }
    const ver = e.target.closest("[data-ver-mov]");
    if (ver) return abrirPanel(Number(ver.dataset.verMov), ver);
    if (e.target.closest("[data-tj-reintentar]")) return cargar();
    if (e.target.closest("[data-tj-panel-reintentar]")) return cargarPanel();
    if (e.target.id === "tj-fondo") return cerrarPanel();
  });
  $("#tj-panel-cerrar").addEventListener("click", cerrarPanel);
  $("#tj-fondo").addEventListener("keydown", atraparFoco);
  $("#tj-periodo").addEventListener("change", cargarPanel);
}
