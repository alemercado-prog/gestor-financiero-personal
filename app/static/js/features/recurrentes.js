/* Feature: Pagos recurrentes (suscripciones). */

import { apiFetch } from "../core/api.js";
import { $, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto } from "../core/format.js";
import { valorMonto } from "../core/money.js";
import {
  state, opcionesCategorias, opcionesFrecuencias, opcionesTipos,
  recargarCatalogos,
} from "../store.js";

export function poblar() {
  $("#rec-tipo").innerHTML = `<option value="">Selecciona…</option>${opcionesTipos()}`;
  $("#rec-frecuencia").innerHTML = opcionesFrecuencias();
  renderCategorias();
}

function renderCategorias() {
  const tipo = state.tipos.find((t) => t.id_tipo_movimiento === Number($("#rec-tipo").value));
  $("#rec-categoria").innerHTML = opcionesCategorias(tipo ? tipo.nombre : "");
}

export async function cargar() {
  state.recurrentes = await apiFetch("/transacciones?es_recurrente=true&limit=100");
  const tbody = $("#tabla-recurrentes");
  if (!state.recurrentes.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty">No hay recurrencias.</div></td></tr>`;
    return;
  }
  tbody.innerHTML = state.recurrentes.map((t) => {
    const frec = state.frecuencias.find((f) => f.id_frecuencia === t.id_frecuencia);
    return `
      <tr>
        <td>${escaparHtml(t.descripcion || "—")}</td>
        <td>${escaparHtml(t.categoria ? t.categoria.nombre : "—")}</td>
        <td class="right mono">${formatearMonto(t.monto_total)}</td>
        <td>${frec ? `${escaparHtml(frec.nombre)} (${frec.dias_intervalo}d)` : "—"}</td>
        <td class="small">${escaparHtml(t.fecha_vencimiento || "—")}</td>
        <td class="right"><button class="btn btn-sm btn-ghost" data-abonar="${t.id_transaccion}">Abonar</button></td>
      </tr>`;
  }).join("");
}

async function crear(evento) {
  evento.preventDefault();
  const idCategoria = Number($("#rec-categoria").value);
  const idTipo = Number($("#rec-tipo").value);
  if (!idTipo || !idCategoria) return mostrarToast("Selecciona tipo y categoría.", "error");
  const cuerpo = {
    id_categoria: idCategoria,
    id_tipo_movimiento: idTipo,
    monto_total: valorMonto($("#rec-monto")),
    es_recurrente: true,
    id_frecuencia: Number($("#rec-frecuencia").value),
    fecha_vencimiento: $("#rec-vencimiento").value,
  };
  if ($("#rec-descripcion").value.trim()) cuerpo.descripcion = $("#rec-descripcion").value.trim();
  try {
    await apiFetch("/transacciones", { method: "POST", body: cuerpo });
    mostrarToast("Recurrencia programada.", "success");
    $("#form-recurrente").reset();
    renderCategorias();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function bind() {
  $("#form-recurrente").addEventListener("submit", crear);
  $("#rec-tipo").addEventListener("change", renderCategorias);
}
