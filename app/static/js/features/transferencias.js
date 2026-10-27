/* Feature: Transferencias entre cuentas propias, pago de tarjeta e histórico. */

import { apiFetch } from "../core/api.js";
import { $, $$, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFechaHora, numero } from "../core/format.js";
import { valorMonto, establecerMonto } from "../core/money.js";
import { resaltarFila } from "../core/modal-edicion.js";
import { abrirEdicionTransferencia } from "./transferencias-edicion.js";
import {
  state, tarjetasCredito, nombreCuenta, simboloDeCuenta, recargarCatalogos,
} from "../store.js";

const MAX_FILAS = 500; // tope del endpoint; el total se informa como "500+" si se alcanza
const PAGINA = 50;
const DIAS_POR_VENCER = 5;

/* ------------------------------ Utilidades ------------------------------- */
const pad = (n) => String(n).padStart(2, "0");
const fechaIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ahoraLocal = () => {
  const d = new Date();
  return `${fechaIso(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const centavos = (n) => Math.round(n * 100);

function pintarIconos() {
  if (window.lucide) window.lucide.createIcons();
}

const cuentaPorId = (id) => state.cuentas.find((c) => c.id_cuenta === Number(id));
const cuentasActivas = () => state.cuentas.filter((c) => c.activa);

/* Fondos usables de una cuenta: el saldo, o (en tarjetas) el límite menos la deuda. */
function disponible(cuenta) {
  const saldo = numero(cuenta.saldo_actual);
  if (cuenta.tipo_cuenta !== "credito") return saldo;
  return numero(cuenta.cuenta_credito && cuenta.cuenta_credito.limite_credito) + saldo;
}

function textoSaldo(cuenta) {
  const etiqueta = cuenta.tipo_cuenta === "credito" ? "Disponible (límite − deuda)" : "Saldo disponible";
  return `${etiqueta}: ${formatearMonto(disponible(cuenta), simboloDeCuenta(cuenta.id_cuenta))}`;
}

/* Monto como texto para el campo (sin decimales si es entero). */
function montoParaCampo(valor) {
  const redondeado = Math.floor(valor * 100) / 100;
  return Number.isInteger(redondeado) ? String(redondeado) : redondeado.toFixed(2);
}

/* ------------------------------ Validación ------------------------------- */
function mostrarError(id, mensaje) {
  const p = $(`#err-${id}`);
  const campo = $(`#${id}`);
  p.textContent = mensaje;
  campo.setAttribute("aria-invalid", "true");
}
function limpiarError(id) {
  $(`#err-${id}`).textContent = "";
  $(`#${id}`).removeAttribute("aria-invalid");
}
function enfocarPrimerError(ids) {
  const id = ids.find((x) => $(`#${x}`).getAttribute("aria-invalid") === "true");
  if (id) $(`#${id}`).focus();
}

/* ------------------------------ Selects de cuentas ----------------------- */
function opcionesSeleccion(lista, seleccionada) {
  const opciones = lista.map((c) => {
    const sel = String(seleccionada) === String(c.id_cuenta) ? " selected" : "";
    return `<option value="${c.id_cuenta}"${sel}>${escaparHtml(c.nombre)} · ${escaparHtml(simboloDeCuenta(c.id_cuenta))}</option>`;
  }).join("");
  return `<option value="">Selecciona…</option>${opciones}`;
}

/* Regenera un select conservando su valor si la cuenta sigue disponible; si no, vuelve a "Selecciona…". */
function llenarCuentas(selector, lista) {
  const el = $(selector);
  const previo = el.value;
  el.innerHTML = opcionesSeleccion(lista, previo);
  el.value = lista.some((c) => String(c.id_cuenta) === previo) ? previo : "";
}

/* Origen y destino se excluyen entre sí para no poder transferir a la misma cuenta. */
function refrescarSelectsTransferencia() {
  const activas = cuentasActivas();
  llenarCuentas("#tr-origen", activas.filter((c) => String(c.id_cuenta) !== $("#tr-destino").value));
  llenarCuentas("#tr-destino", activas.filter((c) => String(c.id_cuenta) !== $("#tr-origen").value));
}

function refrescarSelectsPago() {
  llenarCuentas("#pt-tarjeta", tarjetasCredito());
  llenarCuentas("#pt-origen", cuentasActivas().filter((c) => String(c.id_cuenta) !== $("#pt-tarjeta").value));
}

/* ------------------------------ Avisos ----------------------------------- */
function avisoHtml(texto, vista, boton) {
  return `<div class="mov-aviso-item"><span>${texto}</span>
    <button type="button" class="btn btn-sm btn-ghost" data-ir-vista="${vista}">${boton}</button></div>`;
}

function renderAvisos() {
  const pocasCuentas = cuentasActivas().length < 2;
  $("#tr-aviso").classList.toggle("hidden", !pocasCuentas);
  $("#tr-aviso").innerHTML = pocasCuentas ? avisoHtml("Necesitas al menos dos cuentas activas para transferir.", "cuentas", "Ir a Cuentas") : "";
  $("#tr-campos").disabled = pocasCuentas;

  const sinTarjetas = tarjetasCredito().length === 0;
  const bloqueaPago = sinTarjetas || pocasCuentas;
  $("#pt-aviso").classList.toggle("hidden", !bloqueaPago);
  $("#pt-aviso").innerHTML = sinTarjetas
    ? avisoHtml("No tienes tarjetas de crédito.", "cuentas", "Ir a Cuentas")
    : bloqueaPago ? avisoHtml("Necesitas otra cuenta activa desde la que pagar.", "cuentas", "Ir a Cuentas") : "";
  $("#pt-campos").disabled = bloqueaPago;
}

/* ============================ Transferencia =============================== */
let enviandoTr = false;
let monedaDistintaTr = false;

function avisoMoneda(contenedor, origen, destino, rotuloDestino) {
  const distinta = !!origen && !!destino && origen.id_moneda !== destino.id_moneda;
  const caja = $(contenedor);
  caja.classList.toggle("hidden", !distinta);
  caja.textContent = distinta
    ? `${origen.nombre} usa ${simboloDeCuenta(origen.id_cuenta)} y ${rotuloDestino} ${destino.nombre} usa ${simboloDeCuenta(destino.id_cuenta)}. `
      + "Todavía no hay conversión de moneda: elige cuentas con la misma moneda para continuar."
    : "";
  return distinta;
}

function prefijoMoneda(selector, cuenta) {
  const simbolo = cuenta ? simboloDeCuenta(cuenta.id_cuenta) : "";
  $(selector).textContent = simbolo;
  $(selector).classList.toggle("hidden", !simbolo);
}

function actualizarTransferencia() {
  const origen = cuentaPorId($("#tr-origen").value);
  const destino = cuentaPorId($("#tr-destino").value);
  $("#tr-saldo").textContent = origen ? textoSaldo(origen) : "";
  prefijoMoneda("#tr-moneda", origen);
  monedaDistintaTr = avisoMoneda("#tr-moneda-aviso", origen, destino, "el destino");
  $("#btn-transferir").disabled = enviandoTr || monedaDistintaTr;

  const monto = valorMonto($("#tr-monto"));
  const completo = origen && destino && monto > 0 && !monedaDistintaTr && centavos(monto) <= centavos(disponible(origen));
  const resumen = $("#tr-resumen");
  resumen.classList.toggle("hidden", !completo);
  if (completo) {
    const simbolo = simboloDeCuenta(origen.id_cuenta);
    resumen.innerHTML = `Se descontarán <strong>${escaparHtml(formatearMonto(monto, simbolo))}</strong> de ${escaparHtml(origen.nombre)} `
      + `y se acreditarán <strong>${escaparHtml(formatearMonto(monto, simbolo))}</strong> en ${escaparHtml(destino.nombre)}.`;
  }
}

function revisarExcesoTransferencia() {
  const origen = cuentaPorId($("#tr-origen").value);
  const monto = valorMonto($("#tr-monto"));
  if (origen && monto > 0 && centavos(monto) > centavos(disponible(origen))) {
    mostrarError("tr-monto", `El monto supera el saldo disponible (${formatearMonto(disponible(origen), simboloDeCuenta(origen.id_cuenta))}).`);
  } else {
    limpiarError("tr-monto");
  }
}

function validarTransferencia() {
  const ids = ["tr-origen", "tr-destino", "tr-monto"];
  ids.forEach(limpiarError);
  const origen = cuentaPorId($("#tr-origen").value);
  const destino = cuentaPorId($("#tr-destino").value);
  const monto = valorMonto($("#tr-monto"));
  if (!origen) mostrarError("tr-origen", "Elige la cuenta de origen.");
  if (!destino) mostrarError("tr-destino", "Elige la cuenta de destino.");
  if (origen && destino && origen.id_cuenta === destino.id_cuenta) mostrarError("tr-destino", "El destino debe ser otra cuenta.");
  if (!(monto > 0)) mostrarError("tr-monto", "Ingresa un monto mayor a cero.");
  else if (origen && centavos(monto) > centavos(disponible(origen))) revisarExcesoTransferencia();
  if (ids.some((x) => $(`#${x}`).getAttribute("aria-invalid") === "true")) { enfocarPrimerError(ids); return null; }

  const cuerpo = { id_cuenta_origen: origen.id_cuenta, id_cuenta_destino: destino.id_cuenta, monto };
  if ($("#tr-descripcion").value.trim()) cuerpo.descripcion = $("#tr-descripcion").value.trim();
  if ($("#tr-fecha").value) cuerpo.fecha_movimiento = $("#tr-fecha").value;
  return cuerpo;
}

function reiniciarTransferencia() {
  $("#form-transferencia").reset();
  ["tr-origen", "tr-destino", "tr-monto"].forEach(limpiarError);
  $("#tr-fecha").value = ahoraLocal();
  refrescarSelectsTransferencia();
  actualizarTransferencia();
}

async function enviarTransferencia(evento) {
  evento.preventDefault();
  if (enviandoTr || monedaDistintaTr) return;
  const cuerpo = validarTransferencia();
  if (!cuerpo) return;

  const boton = $("#btn-transferir");
  enviandoTr = true;
  boton.textContent = "Transfiriendo…";
  actualizarTransferencia();
  try {
    await apiFetch("/transferencias", { method: "POST", body: cuerpo });
    mostrarToast("Transferencia realizada.", "success");
    reiniciarTransferencia();
    $("#tr-origen").focus();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  } finally {
    enviandoTr = false;
    boton.textContent = "Transferir";
    actualizarTransferencia();
  }
}

function intercambiar() {
  const origen = $("#tr-origen").value;
  const destino = $("#tr-destino").value;
  // Se regeneran con todas las cuentas para que la exclusión mutua no descarte ninguna opción al invertir.
  const activas = cuentasActivas();
  llenarCuentas("#tr-origen", activas);
  llenarCuentas("#tr-destino", activas);
  $("#tr-origen").value = destino;
  $("#tr-destino").value = origen;
  refrescarSelectsTransferencia();
  ["tr-origen", "tr-destino"].forEach(limpiarError);
  revisarExcesoTransferencia();
  actualizarTransferencia();
}

function aplicarPorcentaje(pct) {
  const origen = cuentaPorId($("#tr-origen").value);
  if (!origen) { mostrarError("tr-origen", "Elige primero la cuenta de origen."); return $("#tr-origen").focus(); }
  const base = disponible(origen);
  if (!(base > 0)) { mostrarError("tr-monto", "La cuenta de origen no tiene saldo disponible."); return $("#tr-monto").focus(); }
  establecerMonto($("#tr-monto"), montoParaCampo((base * pct) / 100));
  limpiarError("tr-monto");
  actualizarTransferencia();
}

/* ============================ Pago de tarjeta ============================= */
let enviandoPt = false;
let monedaDistintaPt = false;

function proximoVencimiento(diaLimite) {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const enMes = (anio, mes) => new Date(anio, mes, Math.min(diaLimite, new Date(anio, mes + 1, 0).getDate()));
  let fecha = enMes(hoy.getFullYear(), hoy.getMonth());
  if (fecha < hoy) fecha = enMes(hoy.getFullYear(), hoy.getMonth() + 1);
  return { fecha, dias: Math.round((fecha - hoy) / 86400000) };
}

const deudaDe = (tarjeta) => Math.max(0, -numero(tarjeta.saldo_actual));

function renderInfoTarjeta() {
  const tarjeta = cuentaPorId($("#pt-tarjeta").value);
  const caja = $("#pt-info");
  caja.classList.toggle("hidden", !tarjeta);
  if (!tarjeta) { caja.innerHTML = ""; return; }

  const simbolo = simboloDeCuenta(tarjeta.id_cuenta);
  const deuda = deudaDe(tarjeta);
  const credito = tarjeta.cuenta_credito;
  let vencimiento = "—";
  let claseVenc = "";
  if (credito) {
    const v = proximoVencimiento(credito.dia_pago_limite);
    const fecha = `${pad(v.fecha.getDate())}/${pad(v.fecha.getMonth() + 1)}/${v.fecha.getFullYear()}`;
    const alerta = deuda > 0 && v.dias <= DIAS_POR_VENCER;
    const plazo = v.dias === 0 ? "vence hoy" : v.dias === 1 ? "vence mañana" : `vence en ${v.dias} días`;
    vencimiento = alerta ? `${fecha} · ${plazo}` : fecha;
    claseVenc = alerta ? " tr-alerta" : "";
  }
  caja.innerHTML = `
    <div><dt>Deuda actual</dt><dd class="${deuda > 0 ? "tr-deuda" : ""}">${escaparHtml(formatearMonto(deuda, simbolo))}</dd></div>
    <div><dt>Próximo vencimiento</dt><dd class="${claseVenc.trim()}">${escaparHtml(vencimiento)}</dd></div>
    ${credito ? `<div><dt>Límite</dt><dd>${escaparHtml(formatearMonto(credito.limite_credito, simbolo))}</dd></div>` : ""}`;
}

function actualizarPago() {
  const tarjeta = cuentaPorId($("#pt-tarjeta").value);
  const origen = cuentaPorId($("#pt-origen").value);
  $("#pt-saldo").textContent = origen ? textoSaldo(origen) : "";
  prefijoMoneda("#pt-moneda", tarjeta || origen);
  monedaDistintaPt = avisoMoneda("#pt-moneda-aviso", origen, tarjeta, "la tarjeta");
  $("#btn-pagar-tarjeta").disabled = enviandoPt || monedaDistintaPt;

  const monto = valorMonto($("#pt-monto"));
  const completo = tarjeta && origen && monto > 0 && !monedaDistintaPt && centavos(monto) <= centavos(disponible(origen));
  const resumen = $("#pt-resumen");
  resumen.classList.toggle("hidden", !completo);
  if (completo) {
    const simbolo = simboloDeCuenta(origen.id_cuenta);
    resumen.innerHTML = `Se descontarán <strong>${escaparHtml(formatearMonto(monto, simbolo))}</strong> de ${escaparHtml(origen.nombre)} `
      + `y se acreditarán en ${escaparHtml(tarjeta.nombre)}.`;
  }
}

function revisarExcesoPago() {
  const origen = cuentaPorId($("#pt-origen").value);
  const monto = valorMonto($("#pt-monto"));
  if (origen && monto > 0 && centavos(monto) > centavos(disponible(origen))) {
    mostrarError("pt-monto", `El monto supera el saldo disponible (${formatearMonto(disponible(origen), simboloDeCuenta(origen.id_cuenta))}).`);
  } else {
    limpiarError("pt-monto");
  }
}

function validarPago() {
  const ids = ["pt-tarjeta", "pt-origen", "pt-monto"];
  ids.forEach(limpiarError);
  const tarjeta = cuentaPorId($("#pt-tarjeta").value);
  const origen = cuentaPorId($("#pt-origen").value);
  const monto = valorMonto($("#pt-monto"));
  if (!tarjeta) mostrarError("pt-tarjeta", "Elige la tarjeta a pagar.");
  if (!origen) mostrarError("pt-origen", "Elige la cuenta desde la que se paga.");
  if (!(monto > 0)) mostrarError("pt-monto", "Ingresa un monto mayor a cero.");
  else if (origen && centavos(monto) > centavos(disponible(origen))) revisarExcesoPago();
  if (ids.some((x) => $(`#${x}`).getAttribute("aria-invalid") === "true")) { enfocarPrimerError(ids); return null; }

  const cuerpo = { id_cuenta_origen: origen.id_cuenta, monto };
  if ($("#pt-descripcion").value.trim()) cuerpo.descripcion = $("#pt-descripcion").value.trim();
  if ($("#pt-fecha").value) cuerpo.fecha_movimiento = $("#pt-fecha").value;
  return { idTarjeta: tarjeta.id_cuenta, cuerpo };
}

function reiniciarPago() {
  $("#form-pago-tarjeta").reset();
  ["pt-tarjeta", "pt-origen", "pt-monto"].forEach(limpiarError);
  $("#pt-fecha").value = ahoraLocal();
  refrescarSelectsPago();
  renderInfoTarjeta();
  actualizarPago();
}

async function enviarPago(evento) {
  evento.preventDefault();
  if (enviandoPt || monedaDistintaPt) return;
  const datos = validarPago();
  if (!datos) return;

  const boton = $("#btn-pagar-tarjeta");
  enviandoPt = true;
  boton.textContent = "Pagando…";
  actualizarPago();
  try {
    await apiFetch(`/tarjetas/${datos.idTarjeta}/pagos`, { method: "POST", body: datos.cuerpo });
    mostrarToast("Pago de tarjeta registrado.", "success");
    reiniciarPago();
    $("#pt-tarjeta").focus();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  } finally {
    enviandoPt = false;
    boton.textContent = "Pagar tarjeta";
    actualizarPago();
  }
}

function atajoPago(clave) {
  if (clave === "otro") {
    $("#pt-monto").value = "";
    limpiarError("pt-monto");
    actualizarPago();
    return $("#pt-monto").focus();
  }
  const tarjeta = cuentaPorId($("#pt-tarjeta").value);
  if (!tarjeta) { mostrarError("pt-tarjeta", "Elige primero la tarjeta."); return $("#pt-tarjeta").focus(); }
  const deuda = deudaDe(tarjeta);
  if (!(deuda > 0)) { mostrarError("pt-monto", "La tarjeta no tiene deuda para pagar."); return $("#pt-monto").focus(); }
  establecerMonto($("#pt-monto"), montoParaCampo(deuda));
  revisarExcesoPago();
  actualizarPago();
}

/* ============================== Histórico ================================= */
const RANGOS = {
  "7d": "en los últimos 7 días",
  "30d": "en los últimos 30 días",
  mes: "este mes",
  todo: "",
};

function calcularRango(clave) {
  const hoy = new Date();
  const fin = fechaIso(hoy);
  const atras = (dias) => { const d = new Date(); d.setDate(d.getDate() - dias); return fechaIso(d); };
  switch (clave) {
    case "7d": return [atras(6), fin];
    case "30d": return [atras(29), fin];
    case "mes": return [fechaIso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), fin];
    default: return ["", ""];
  }
}

let rangoActivo = "30d"; // null cuando se editan las fechas a mano
let todas = []; // transferencias y pagos que devolvió el servidor para los filtros actuales
let visibles = PAGINA;
let truncado = false;
let cargando = false;
let errorCarga = null;
let peticion = 0; // descarta respuestas viejas si se filtra rápido

function marcarChipsRango() {
  $$("[data-tr-rango]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.trRango === rangoActivo)));
}

function aplicarRango(clave) {
  rangoActivo = clave;
  const [desde, hasta] = calcularRango(clave);
  $("#trf-desde").value = desde;
  $("#trf-hasta").value = hasta;
  marcarChipsRango();
}

/* Un pago de tarjeta es una transferencia cuyo destino es una tarjeta de crédito. */
function esPagoTarjeta(t) {
  const destino = (t.detalles || []).find((d) => d.rol === "destino");
  const cuenta = destino && cuentaPorId(destino.id_cuenta);
  return !!cuenta && cuenta.tipo_cuenta === "credito";
}

function leerFiltros() {
  return { desde: $("#trf-desde").value, hasta: $("#trf-hasta").value, tipo: $("#trf-tipo").value, cuenta: $("#trf-cuenta").value };
}

function parametros() {
  const f = leerFiltros();
  const p = new URLSearchParams();
  const tipo = state.tipos.find((t) => t.nombre === "transferencia");
  if (tipo) p.set("id_tipo_movimiento", String(tipo.id_tipo_movimiento));
  if (f.desde) p.set("fecha_desde", f.desde);
  if (f.hasta) p.set("fecha_hasta", f.hasta);
  if (f.cuenta) p.set("id_cuenta", f.cuenta);
  p.set("limit", String(MAX_FILAS));
  return p.toString();
}

export async function cargar() {
  const id = ++peticion;
  cargando = true;
  errorCarga = null;
  visibles = PAGINA;
  renderHistorico();
  try {
    const lista = await apiFetch("/transacciones?" + parametros());
    if (id !== peticion) return;
    truncado = lista.length >= MAX_FILAS;
    todas = lista;
  } catch (err) {
    if (id !== peticion) return;
    todas = [];
    truncado = false;
    errorCarga = err.message;
  }
  cargando = false;
  renderHistorico();
}

function filtradas() {
  const { tipo } = leerFiltros();
  if (tipo === "pago") return todas.filter(esPagoTarjeta);
  if (tipo === "transferencia") return todas.filter((t) => !esPagoTarjeta(t));
  return todas;
}

const COLUMNAS = 6;

function esqueletoHtml() {
  const fila = `<tr class="sk-fila" aria-hidden="true">${Array.from({ length: COLUMNAS }, () => '<td><span class="sk"></span></td>').join("")}</tr>`;
  return fila.repeat(5);
}

function vacioHtml() {
  const f = leerFiltros();
  const otros = f.tipo || f.cuenta;
  let cuerpo;
  if (!otros && rangoActivo && rangoActivo !== "todo") {
    const boton = rangoActivo === "30d" ? "" : '<button type="button" class="btn btn-sm btn-ghost" data-tr-rango="30d">Ver últimos 30 días</button>';
    cuerpo = `<p>No hay transferencias ni pagos ${RANGOS[rangoActivo]}.</p>
      <div class="mov-vacio-acciones">${boton}<button type="button" class="btn btn-sm btn-ghost" data-tr-rango="todo">Ver todo</button></div>`;
  } else if (otros || f.desde || f.hasta) {
    cuerpo = `<p>Ninguna transferencia ni pago coincide con los filtros.</p>
      <div class="mov-vacio-acciones"><button type="button" class="btn btn-sm btn-ghost" data-tr-limpiar>Limpiar filtros</button></div>`;
  } else {
    cuerpo = '<p>Todavía no hay transferencias ni pagos.</p><span class="small">Registra el primero desde los formularios de arriba.</span>';
  }
  return `<tr class="fila-estado"><td colspan="${COLUMNAS}"><div class="mov-vacio">${cuerpo}</div></td></tr>`;
}

function errorHtml() {
  return `<tr class="fila-estado"><td colspan="${COLUMNAS}"><div class="mov-vacio">
    <p>No se pudo cargar el histórico.</p><span class="small">${escaparHtml(errorCarga)}</span>
    <div class="mov-vacio-acciones"><button type="button" class="btn btn-sm btn-primary" data-tr-reintentar>Reintentar</button></div>
  </div></td></tr>`;
}

function filaHtml(t) {
  const detalles = t.detalles || [];
  const origen = detalles.find((d) => d.rol === "origen");
  const destino = detalles.find((d) => d.rol === "destino");
  const pago = esPagoTarjeta(t);
  const simbolo = origen ? simboloDeCuenta(origen.id_cuenta) : "";
  const cuentas = origen && destino
    ? `${escaparHtml(nombreCuenta(origen.id_cuenta))} <span class="tr-flecha" aria-hidden="true">→</span><span class="tr-sr"> hacia </span> ${escaparHtml(nombreCuenta(destino.id_cuenta))}`
    : "—";
  return `
    <tr data-id="${t.id_transaccion}">
      <td class="t-fecha">${escaparHtml(formatearFechaHora(t.fecha_movimiento || t.fecha_creacion))}</td>
      <td class="t-tipo"><span class="badge ${pago ? "badge-info" : "badge-primary"}">${pago ? "Pago de tarjeta" : "Transferencia"}</span></td>
      <td class="t-desc">${escaparHtml(t.descripcion || "—")}</td>
      <td class="t-cuentas">${cuentas}</td>
      <td class="t-monto">${escaparHtml(formatearMonto(t.monto_total, simbolo))}</td>
      <td class="t-acciones"><button type="button" class="btn btn-icon btn-ghost btn-sm" data-tr-editar="${t.id_transaccion}" aria-label="Editar" title="Editar"><i data-lucide="pencil" aria-hidden="true"></i></button></td>
    </tr>`;
}

function renderHistorico() {
  const tbody = $("#tabla-transferencias");
  tbody.setAttribute("aria-busy", String(cargando));
  $("#tabla-tr").classList.toggle("recargando", cargando && todas.length > 0);

  if (cargando && !todas.length) {
    tbody.innerHTML = esqueletoHtml();
    $("#tr-total").textContent = "Cargando…";
    $("#tr-pie").classList.add("hidden");
    return;
  }
  if (errorCarga) {
    tbody.innerHTML = errorHtml();
    $("#tr-total").textContent = "";
    $("#tr-pie").classList.add("hidden");
    return;
  }
  const lista = filtradas();
  if (!lista.length) {
    tbody.innerHTML = vacioHtml();
    $("#tr-total").textContent = "0 resultados";
    $("#tr-pie").classList.add("hidden");
    return;
  }
  tbody.innerHTML = lista.slice(0, visibles).map(filaHtml).join("");
  pintarIconos();
  const mas = lista.length > visibles;
  const total = truncado && !$("#trf-tipo").value ? `${MAX_FILAS}+` : String(lista.length);
  $("#tr-total").textContent = `${total} ${lista.length === 1 ? "resultado" : "resultados"}`;
  $("#tr-pie").classList.toggle("hidden", !mas);
}

/* Reemplaza una fila del histórico con la transacción editada y la resalta. */
function reemplazarFila(trx) {
  const i = todas.findIndex((t) => t.id_transaccion === trx.id_transaccion);
  if (i >= 0) todas[i] = trx;
  renderHistorico();
  resaltarFila($(`#tabla-transferencias tr[data-id="${trx.id_transaccion}"]`));
}

function editarFila(boton) {
  const id = Number(boton.dataset.trEditar);
  abrirEdicionTransferencia(id, {
    abridor: boton,
    alGuardar: reemplazarFila,
    alRecargar: cargar,
    alCerrar: () => {
      const nuevo = $(`#tabla-transferencias [data-tr-editar="${id}"]`);
      if (nuevo && !boton.isConnected) nuevo.focus();
    },
  });
}

function limpiarFiltros() {
  $("#trf-tipo").value = "";
  $("#trf-cuenta").value = "";
  aplicarRango("30d");
  cargar();
}

/* ============================ Ciclo de vida =============================== */
function refrescarFiltroCuentas() {
  const select = $("#trf-cuenta");
  const previo = select.value;
  select.innerHTML = `<option value="">Todas</option>` + state.cuentas
    .map((c) => `<option value="${c.id_cuenta}">${escaparHtml(c.nombre)} · ${escaparHtml(simboloDeCuenta(c.id_cuenta))}</option>`).join("");
  if (previo && select.querySelector(`option[value="${previo}"]`)) select.value = previo;
}

export function poblar() {
  refrescarSelectsTransferencia();
  refrescarSelectsPago();
  refrescarFiltroCuentas();
  if (!$("#tr-fecha").value) $("#tr-fecha").value = ahoraLocal();
  if (!$("#pt-fecha").value) $("#pt-fecha").value = ahoraLocal();
  renderAvisos();
  renderInfoTarjeta();
  actualizarTransferencia();
  actualizarPago();
}

/* Deja elegida una tarjeta en el formulario de pago (la usa Tarjetas -> "Pagar tarjeta"). */
export function preseleccionarTarjeta(idTarjeta) {
  const select = $("#pt-tarjeta");
  if (!select.querySelector(`option[value="${idTarjeta}"]`)) return;
  select.value = String(idTarjeta);
  limpiarError("pt-tarjeta");
  refrescarSelectsPago();
  renderInfoTarjeta();
  actualizarPago();
  select.closest(".card").scrollIntoView({ block: "nearest" });
  $("#pt-origen").focus();
}

/* Al entrar: rango de 30 días y fecha de los formularios en "ahora". */
export function entrar() {
  aplicarRango("30d");
  $("#tr-fecha").value = ahoraLocal();
  $("#pt-fecha").value = ahoraLocal();
}

export function bind() {
  aplicarRango("30d");
  const encabezado = $("#tabla-tr thead tr");
  if (encabezado && !encabezado.querySelector(".tr-sr-th")) {
    encabezado.insertAdjacentHTML("beforeend", '<th scope="col" class="tr-sr-th">Acciones</th>');
  }
  pintarIconos();

  /* Transferencia */
  $("#form-transferencia").addEventListener("submit", enviarTransferencia);
  $("#tr-origen").addEventListener("change", () => {
    limpiarError("tr-origen");
    refrescarSelectsTransferencia();
    revisarExcesoTransferencia();
    actualizarTransferencia();
  });
  $("#tr-destino").addEventListener("change", () => {
    limpiarError("tr-destino");
    refrescarSelectsTransferencia();
    actualizarTransferencia();
  });
  $("#tr-monto").addEventListener("input", () => { revisarExcesoTransferencia(); actualizarTransferencia(); });
  $("#tr-intercambiar").addEventListener("click", intercambiar);
  $$("[data-tr-pct]").forEach((b) => b.addEventListener("click", () => aplicarPorcentaje(Number(b.dataset.trPct))));

  /* Pago de tarjeta */
  $("#form-pago-tarjeta").addEventListener("submit", enviarPago);
  $("#pt-tarjeta").addEventListener("change", () => {
    limpiarError("pt-tarjeta");
    refrescarSelectsPago();
    renderInfoTarjeta();
    revisarExcesoPago();
    actualizarPago();
  });
  $("#pt-origen").addEventListener("change", () => { limpiarError("pt-origen"); revisarExcesoPago(); actualizarPago(); });
  $("#pt-monto").addEventListener("input", () => { revisarExcesoPago(); actualizarPago(); });
  $$("[data-pt-atajo]").forEach((b) => b.addEventListener("click", () => atajoPago(b.dataset.ptAtajo)));

  /* Filtros del histórico */
  const alCambiar = () => cargar();
  ["#trf-cuenta"].forEach((id) => $(id).addEventListener("change", alCambiar));
  $("#trf-tipo").addEventListener("change", () => { visibles = PAGINA; renderHistorico(); });
  ["#trf-desde", "#trf-hasta"].forEach((id) => $(id).addEventListener("change", () => {
    rangoActivo = null; // fechas a mano: ningún atajo queda activo
    marcarChipsRango();
    cargar();
  }));
  $("#btn-trf-limpiar").addEventListener("click", limpiarFiltros);
  $("#btn-tr-mas").addEventListener("click", () => { visibles += PAGINA; renderHistorico(); });
  $("#view-transferencias").addEventListener("click", (e) => {
    const rango = e.target.closest("[data-tr-rango]");
    if (rango) { aplicarRango(rango.dataset.trRango); return cargar(); }
    if (e.target.closest("[data-tr-limpiar]")) return limpiarFiltros();
    if (e.target.closest("[data-tr-reintentar]")) return cargar();
    const editar = e.target.closest("[data-tr-editar]");
    if (editar) return editarFila(editar);
  });
}
