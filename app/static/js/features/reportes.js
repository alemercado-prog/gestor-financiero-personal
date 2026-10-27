/* Feature: Reportes. */

import { apiFetch } from "../core/api.js";
import { $ } from "../core/ui.js";
import { escaparHtml, formatearMonto, numero } from "../core/format.js";
import { kpi, barra } from "../core/components.js";
import { ETIQUETA_TIPO_CUENTA } from "../core/constants.js";

export function poblar() {}

function rango() {
  const p = new URLSearchParams();
  if ($("#rep-desde").value) p.set("fecha_desde", $("#rep-desde").value);
  if ($("#rep-hasta").value) p.set("fecha_hasta", $("#rep-hasta").value);
  return p;
}

export async function cargar() {
  const p = rango();
  const tipo = $("#rep-tipo").value;
  const [resumen, porCat, saldos, tarjetas] = await Promise.all([
    apiFetch("/reportes/resumen?" + p.toString()),
    apiFetch(`/reportes/por-categoria?tipo=${tipo}&` + p.toString()),
    apiFetch("/reportes/saldos"),
    apiFetch("/reportes/tarjetas?" + p.toString()),
  ]);

  $("#rep-resumen").innerHTML = resumen.monedas.length
    ? resumen.monedas.flatMap((m) => [
        kpi({ etiqueta: `Ingresos · ${m.simbolo}`, valorHtml: formatearMonto(m.ingresos, m.simbolo), tono: "pos" }),
        kpi({ etiqueta: `Gastos · ${m.simbolo}`, valorHtml: formatearMonto(m.gastos, m.simbolo), tono: "neg" }),
        kpi({ etiqueta: `Balance · ${m.simbolo}`, valorHtml: formatearMonto(m.balance, m.simbolo), tono: numero(m.balance) < 0 ? "neg" : "pos" }),
      ]).join("")
    : `<div class="empty">Sin movimientos en el período.</div>`;

  const esGasto = porCat.tipo === "gasto";
  $("#rep-categorias").innerHTML = porCat.categorias.length
    ? porCat.categorias.map((c) => barra({
        nombre: c.nombre,
        valorHtml: `<strong>${formatearMonto(c.total)}</strong> · ${c.porcentaje.toFixed(1)}%`,
        porcentaje: c.porcentaje,
        clase: esGasto ? "gasto" : "ingreso",
      })).join("")
    : `<p class="muted small">Sin datos de categorías.</p>`;

  $("#rep-tarjetas").innerHTML = tarjetas.tarjetas.length
    ? tarjetas.tarjetas.map((t) => {
        const pct = numero(t.limite_credito) > 0 ? Math.min(100, (numero(t.consumo_periodo) / numero(t.limite_credito)) * 100) : 0;
        return barra({
          nombre: t.nombre,
          valorHtml: `Consumo: <strong>${formatearMonto(t.consumo_periodo, t.simbolo)}</strong>`,
          porcentaje: Math.max(2, pct),
          clase: "gasto",
          nota: `Deuda ${formatearMonto(t.deuda, t.simbolo)} · Disponible ${formatearMonto(t.disponible, t.simbolo)} · Pagos ${formatearMonto(t.pagos_periodo, t.simbolo)}`,
        });
      }).join("")
    : `<p class="muted small">Sin tarjetas.</p>`;

  const tbody = $("#rep-saldos");
  tbody.innerHTML = saldos.cuentas.length
    ? saldos.cuentas.map((c) => `
      <tr>
        <td>${escaparHtml(c.nombre)}</td>
        <td><span class="badge badge-info">${ETIQUETA_TIPO_CUENTA[c.tipo_cuenta] || c.tipo_cuenta}</span></td>
        <td>${escaparHtml(c.simbolo)}</td>
        <td class="right mono">${formatearMonto(c.saldo_actual, c.simbolo)}</td>
        <td>${c.activa ? '<span class="badge badge-success">Activa</span>' : '<span class="badge badge-danger">Inactiva</span>'}</td>
      </tr>`).join("")
    : `<tr><td colspan="5"><div class="empty">Sin cuentas.</div></td></tr>`;
}

export function bind() {
  $("#btn-rep-aplicar").addEventListener("click", (e) => { e.preventDefault(); cargar().catch(() => {}); });
  $("#btn-rep-limpiar").addEventListener("click", (e) => {
    e.preventDefault();
    $("#rep-desde").value = "";
    $("#rep-hasta").value = "";
    cargar().catch(() => {});
  });
}
