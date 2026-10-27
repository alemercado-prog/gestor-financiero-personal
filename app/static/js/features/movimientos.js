/* Feature: Movimientos (registro con pagos divididos/recurrentes + histórico). */

import { apiFetch } from "../core/api.js";
import { $, $$, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFecha, numero } from "../core/format.js";
import { CLASE_ESTADO } from "../core/constants.js";
import { valorMonto } from "../core/money.js";
import {
  state, opcionesCuentas, opcionesCategorias, opcionesFrecuencias, opcionesTipos,
  nombreCuenta, simboloDeCuenta, recargarCatalogos, emitir,
} from "../store.js";

/* ------------------------------- Selects --------------------------------- */
export function poblar() {
  $("#mov-tipo").innerHTML = `<option value="">Selecciona…</option>${opcionesTipos()}`;
  $("#filtro-tipo").innerHTML = `<option value="">Todos</option>${opcionesTipos()}`;
  $("#mov-frecuencia").innerHTML = opcionesFrecuencias();
  $("#filtro-categoria").innerHTML = opcionesCategorias("", "Todas");
  const fc = $("#filtro-cuenta");
  const prev = fc.value;
  fc.innerHTML = `<option value="">Todas</option>${opcionesCuentas()}`;
  fc.value = prev;
  renderCategorias();
  refrescarFilas();
  if (!$("#detalles-container").children.length) crearFilasIniciales();
}

function renderCategorias() {
  const tipo = state.tipos.find((t) => t.id_tipo_movimiento === Number($("#mov-tipo").value));
  $("#mov-categoria").innerHTML = opcionesCategorias(tipo ? tipo.nombre : "");
}

/* ---------------------------- Filas de pago ------------------------------ */
function crearFilaDetalle(cuentaId = "") {
  const row = document.createElement("div");
  row.className = "split-row";
  row.innerHTML = `
    <select class="detalle-cuenta">${opcionesCuentas(cuentaId)}</select>
    <input class="detalle-monto input-dinero" type="text" inputmode="decimal" placeholder="0" autocomplete="off">
    <button type="button" class="btn btn-icon btn-danger detalle-quitar" title="Quitar" aria-label="Quitar cuenta"><i data-lucide="x"></i></button>`;
  row.querySelector(".detalle-quitar").addEventListener("click", () => {
    if ($$("#detalles-container .split-row").length > 1) { row.remove(); actualizarSuma(); }
  });
  row.querySelector(".detalle-monto").addEventListener("input", actualizarSuma);
  return row;
}
/* Convierte los <i data-lucide> recién insertados en SVG (si la librería cargó). */
function pintarIconos() {
  if (window.lucide) window.lucide.createIcons();
}
function refrescarFilas() {
  $$("#detalles-container .detalle-cuenta").forEach((sel) => {
    const prev = sel.value;
    sel.innerHTML = opcionesCuentas(prev);
    if (prev) sel.value = prev;
  });
}
function crearFilasIniciales() {
  $("#detalles-container").innerHTML = "";
  $("#detalles-container").appendChild(crearFilaDetalle());
  pintarIconos();
  sincronizarMontoUnico();
  actualizarSuma();
}
function sincronizarMontoUnico() {
  if ($("#mov-dividir").checked) return;
  const fila = $("#detalles-container .split-row");
  if (!fila) return;
  const input = fila.querySelector(".detalle-monto");
  input.readOnly = true;
  input.value = $("#mov-monto").value || "";
}
function actualizarSuma() {
  const total = valorMonto($("#mov-monto"));
  const asignado = $$("#detalles-container .split-row").reduce((a, r) => a + valorMonto(r.querySelector(".detalle-monto")), 0);
  const el = $("#detalles-suma");
  el.textContent = `Asignado: ${formatearMonto(asignado)} / ${formatearMonto(total)}`;
  el.className = asignado === total && total > 0 ? "ok" : asignado > total ? "bad" : "";
}
function aplicarModoDivision() {
  const dividir = $("#mov-dividir").checked;
  $("#btn-add-detalle").classList.toggle("hidden", !dividir);
  const filas = $$("#detalles-container .split-row");
  if (!dividir) {
    filas.slice(1).forEach((r) => r.remove());
    if (filas[0]) filas[0].querySelector(".detalle-monto").readOnly = true;
    sincronizarMontoUnico();
  } else if (filas[0]) {
    filas[0].querySelector(".detalle-monto").readOnly = false;
  }
  actualizarSuma();
}
function toggleFrecuencia() {
  const activo = $("#mov-recurrente").checked;
  $("#mov-frecuencia-field").classList.toggle("hidden", !activo);
  $("#mov-frecuencia").required = activo;
}

/* ------------------------------- Enviar ---------------------------------- */
async function enviar(evento) {
  evento.preventDefault();
  const boton = $("#btn-guardar-mov");
  const total = valorMonto($("#mov-monto"));
  const idCategoria = Number($("#mov-categoria").value);
  const idTipo = Number($("#mov-tipo").value);
  if (total <= 0) return mostrarToast("Ingresa un monto total válido.", "error");
  if (!idTipo) return mostrarToast("Selecciona el tipo de movimiento.", "error");
  if (!idCategoria) return mostrarToast("Selecciona una categoría.", "error");

  const detalles = $$("#detalles-container .split-row")
    .map((r) => ({ id_cuenta: Number(r.querySelector(".detalle-cuenta").value), monto_parcial: valorMonto(r.querySelector(".detalle-monto")) }))
    .filter((d) => d.id_cuenta && d.monto_parcial > 0);
  if (!detalles.length) return mostrarToast("Asigna el pago a al menos una cuenta.", "error");
  const suma = detalles.reduce((a, d) => a + d.monto_parcial, 0);
  if (suma > total) return mostrarToast("La suma de los pagos supera el monto total.", "error");

  const cuerpo = { id_categoria: idCategoria, id_tipo_movimiento: idTipo, monto_total: total, detalles };
  const descripcion = $("#mov-descripcion").value.trim();
  if (descripcion) cuerpo.descripcion = descripcion;
  if ($("#mov-fecha").value) cuerpo.fecha_movimiento = $("#mov-fecha").value;
  if ($("#mov-vencimiento").value) cuerpo.fecha_vencimiento = $("#mov-vencimiento").value;
  if ($("#mov-recurrente").checked) {
    cuerpo.es_recurrente = true;
    cuerpo.id_frecuencia = Number($("#mov-frecuencia").value);
  }

  boton.disabled = true;
  boton.textContent = "Guardando…";
  try {
    const tx = await apiFetch("/transacciones", { method: "POST", body: cuerpo });
    mostrarToast(`Transacción registrada: ${tx.estado}.`, "success");
    $("#form-movimiento").reset();
    toggleFrecuencia();
    crearFilasIniciales();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  } finally {
    boton.disabled = false;
    boton.textContent = "Registrar movimiento";
  }
}

/* ------------------------------ Histórico -------------------------------- */
export async function cargar() {
  const p = new URLSearchParams();
  for (const [k, id] of [
    ["fecha_desde", "#filtro-desde"], ["fecha_hasta", "#filtro-hasta"],
    ["id_categoria", "#filtro-categoria"], ["id_cuenta", "#filtro-cuenta"],
    ["id_tipo_movimiento", "#filtro-tipo"], ["es_recurrente", "#filtro-recurrente"],
  ]) {
    const v = $(id).value;
    if (v) p.set(k, v);
  }
  p.set("limit", "200");
  state.transacciones = await apiFetch("/transacciones?" + p.toString());

  const tbody = $("#tabla-transacciones");
  if (!state.transacciones.length) {
    tbody.innerHTML = `<tr><td colspan="9"><div class="empty">No hay transacciones para los filtros.</div></td></tr>`;
    return;
  }
  tbody.innerHTML = state.transacciones.map((t) => {
    const pagado = (t.detalles || []).reduce((a, d) => a + numero(d.monto_parcial), 0);
    const pendiente = numero(t.monto_total) - pagado;
    const chips = (t.detalles || []).map((d) => {
      const rol = d.rol ? ` (${d.rol})` : "";
      return `<span class="chip">${escaparHtml(nombreCuenta(d.id_cuenta))}${rol}: ${formatearMonto(d.monto_parcial, simboloDeCuenta(d.id_cuenta))}</span>`;
    }).join("") || '<span class="muted small">Sin pagos</span>';
    const puedeAbonar = (t.estado === "pendiente" || t.estado === "pago_parcial")
      && t.tipo_movimiento && t.tipo_movimiento.nombre !== "transferencia";
    return `
      <tr>
        <td class="small">${escaparHtml(formatearFecha(t.fecha_movimiento || t.fecha_creacion))}</td>
        <td>${escaparHtml(t.descripcion || "—")}${t.es_recurrente ? ' <span class="badge badge-primary">recurrente</span>' : ""}</td>
        <td>${escaparHtml(t.categoria ? t.categoria.nombre : "—")}</td>
        <td><span class="badge badge-primary">${escaparHtml(t.tipo_movimiento ? t.tipo_movimiento.nombre : "—")}</span></td>
        <td class="right mono">${formatearMonto(t.monto_total)}</td>
        <td class="right mono">${numero(t.monto_interes) > 0 ? formatearMonto(t.monto_interes) : "—"}</td>
        <td><span class="badge ${CLASE_ESTADO[t.estado] || ""}">${escaparHtml(t.estado || "—")}</span>
            ${t.estado === "pago_parcial" ? `<div class="small muted">Pendiente: ${formatearMonto(pendiente)}</div>` : ""}</td>
        <td><div class="chips">${chips}</div></td>
        <td class="right">${puedeAbonar ? `<button class="btn btn-sm btn-ghost" data-abonar="${t.id_transaccion}">Abonar</button>` : ""}</td>
      </tr>`;
  }).join("");
}

/* ------------------------------- Eventos --------------------------------- */
export function bind() {
  $("#form-movimiento").addEventListener("submit", enviar);
  $("#mov-tipo").addEventListener("change", renderCategorias);
  $("#mov-recurrente").addEventListener("change", toggleFrecuencia);
  $("#mov-monto").addEventListener("input", () => { sincronizarMontoUnico(); actualizarSuma(); });
  $("#mov-dividir").addEventListener("change", aplicarModoDivision);
  $("#btn-add-detalle").addEventListener("click", () => {
    $("#detalles-container").appendChild(crearFilaDetalle());
    pintarIconos();
    actualizarSuma();
  });
  $("#btn-filtrar").addEventListener("click", (e) => {
    e.preventDefault();
    cargar().catch((err) => mostrarToast(err.message, "error"));
  });
  $("#btn-limpiar-filtros").addEventListener("click", (e) => {
    e.preventDefault();
    ["#filtro-desde", "#filtro-hasta", "#filtro-categoria", "#filtro-cuenta", "#filtro-tipo", "#filtro-recurrente"].forEach((id) => ($(id).value = ""));
    cargar().catch((err) => mostrarToast(err.message, "error"));
  });
}

// Reexport para que el bus de app actualice la vista tras un abono.
export const refrescar = cargar;
