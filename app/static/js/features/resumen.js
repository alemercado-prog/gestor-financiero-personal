/* Feature: Resumen general. */

import { apiFetch } from "../core/api.js";
import { $ } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFecha, numero } from "../core/format.js";
import { kpi, barra, accountCard } from "../core/components.js";
import { CLASE_ESTADO } from "../core/constants.js";
import { state } from "../store.js";

export function poblar() {}

export async function cargar() {
  const [saldos, ultimas] = await Promise.all([
    apiFetch("/reportes/saldos"),
    apiFetch("/transacciones?limit=6"),
  ]);
  const totales = saldos.totales_por_moneda;

  $("#resumen-kpis").innerHTML = totales.length
    ? totales.map((t) => kpi({
        etiqueta: `Saldo total · ${t.nombre}`,
        valorHtml: formatearMonto(t.total, t.simbolo),
        tono: numero(t.total) < 0 ? "neg" : "pos",
      })).join("")
    : `<div class="empty">Sin cuentas activas. Crea una en “Cuentas”.</div>`;

  $("#resumen-monedas").innerHTML = totales.length
    ? totales.map((t, i) => barra({
        nombre: `${t.nombre} (${t.simbolo})`,
        valorHtml: `<strong>${formatearMonto(t.total, t.simbolo)}</strong>`,
        porcentaje: i % 2 ? 62 : 84,
      })).join("")
    : `<p class="muted small">Aún no hay saldos.</p>`;

  const activas = state.cuentas.filter((c) => c.activa);
  $("#resumen-cuentas").innerHTML = activas.length
    ? activas.map((c) => accountCard(c)).join("")
    : `<div class="empty">No hay cuentas.</div>`;

  $("#resumen-ultimos").innerHTML = ultimas.length
    ? ultimas.map((t) => `
      <tr>
        <td class="small">${escaparHtml(formatearFecha(t.fecha_movimiento || t.fecha_creacion))}</td>
        <td>${escaparHtml(t.descripcion || "—")}</td>
        <td><span class="badge badge-primary">${escaparHtml(t.tipo_movimiento ? t.tipo_movimiento.nombre : "—")}</span></td>
        <td class="right mono">${formatearMonto(t.monto_total)}</td>
        <td><span class="badge ${CLASE_ESTADO[t.estado] || ""}">${escaparHtml(t.estado || "—")}</span></td>
      </tr>`).join("")
    : `<tr><td colspan="5"><div class="empty">Sin movimientos todavía.</div></td></tr>`;
}

export function bind() {}
