/* Feature: Reportes (gráficos de categorías, mensual, saldos y tarjetas). */

import { apiFetch } from "../core/api.js";
import { $ } from "../core/ui.js";
import { escaparHtml, formatearMonto, numero } from "../core/format.js";
import { icono, barrasH, dona, barrasMensual, barraTarjeta } from "../core/charts.js";

const MAX_SECTORES = 6;

export function poblar() {
  const titulos = {
    "#rep-t-mensual": ["chart-bar", "Ingresos vs gastos por mes"],
    "#rep-t-saldos": ["building-library", "Saldo por cuenta y moneda"],
    "#rep-t-tarjetas": ["credit-card", "Deuda de tarjetas"],
  };
  for (const [sel, [ico, texto]] of Object.entries(titulos)) $(sel).innerHTML = `${icono(ico)}${texto}`;
}

function rango() {
  const p = new URLSearchParams();
  if ($("#rep-desde").value) p.set("fecha_desde", $("#rep-desde").value);
  if ($("#rep-hasta").value) p.set("fecha_hasta", $("#rep-hasta").value);
  return p;
}

const vacio = (texto) => `<div class="empty">${texto}</div>`;

function pintarMensual(meses) {
  if (!meses.length) return vacio("Sin movimientos en el período.");
  const porMoneda = new Map();
  for (const m of meses) {
    if (!porMoneda.has(m.id_moneda)) porMoneda.set(m.id_moneda, { simbolo: m.simbolo, meses: [] });
    porMoneda.get(m.id_moneda).meses.push(m);
  }
  return [...porMoneda.values()]
    .map((g) => `<div class="rp-sub">${escaparHtml(g.simbolo)}</div>${barrasMensual(g.meses, g.simbolo)}`)
    .join("");
}

function pintarCategorias(porCat) {
  const esGasto = porCat.tipo === "gasto";
  $("#rep-t-categorias").innerHTML = `${icono("chart-pie")}${esGasto ? "Gastos" : "Ingresos"} por categoría`;
  if (!porCat.categorias.length) return vacio("Sin datos de categorías.");
  const orden = [...porCat.categorias].sort((a, b) => numero(b.total) - numero(a.total));
  const top = orden.slice(0, MAX_SECTORES);
  const resto = orden.slice(MAX_SECTORES).reduce((a, c) => a + numero(c.total), 0);
  const items = top.map((c) => ({
    nombre: c.nombre,
    valor: numero(c.total),
    etiqueta: `${formatearMonto(c.total)} · ${c.porcentaje.toFixed(1)}%`,
  }));
  if (resto > 0) {
    const pct = numero(porCat.total) > 0 ? (resto / numero(porCat.total)) * 100 : 0;
    items.push({ nombre: "Otras", valor: resto, etiqueta: `${formatearMonto(resto)} · ${pct.toFixed(1)}%` });
  }
  return dona(items, { total: numero(porCat.total), etiquetaTotal: esGasto ? "Gastado" : "Ingresado" });
}

function pintarSaldos(cuentas) {
  if (!cuentas.length) return vacio("Sin cuentas.");
  const porMoneda = new Map();
  for (const c of cuentas.filter((x) => x.activa)) {
    if (!porMoneda.has(c.id_moneda)) porMoneda.set(c.id_moneda, { simbolo: c.simbolo, cuentas: [] });
    porMoneda.get(c.id_moneda).cuentas.push(c);
  }
  if (!porMoneda.size) return vacio("No hay cuentas activas.");
  return [...porMoneda.values()].map((g) => {
    const total = g.cuentas.reduce((a, c) => a + numero(c.saldo_actual), 0);
    const items = g.cuentas
      .sort((a, b) => numero(b.saldo_actual) - numero(a.saldo_actual))
      .map((c) => ({ nombre: c.nombre, valor: numero(c.saldo_actual), etiqueta: formatearMonto(c.saldo_actual, g.simbolo) }));
    return `<div class="rp-sub">${escaparHtml(g.simbolo)} · Total ${formatearMonto(total, g.simbolo)}</div>${barrasH(items)}`;
  }).join("");
}

export async function cargar() {
  const p = rango();
  const tipo = $("#rep-tipo").value;
  const [mensual, porCat, saldos, tarjetas] = await Promise.all([
    apiFetch("/reportes/mensual?" + p.toString()),
    apiFetch(`/reportes/por-categoria?tipo=${tipo}&` + p.toString()),
    apiFetch("/reportes/saldos"),
    apiFetch("/reportes/tarjetas?" + p.toString()),
  ]);

  $("#rep-mensual").innerHTML = pintarMensual(mensual.meses);
  $("#rep-categorias").innerHTML = pintarCategorias(porCat);
  $("#rep-tarjetas").innerHTML = tarjetas.tarjetas.length
    ? `<div class="rp-bars">${tarjetas.tarjetas.map(barraTarjeta).join("")}</div>`
    : vacio("Sin tarjetas.");
  $("#rep-saldos").innerHTML = pintarSaldos(saldos.cuentas);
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
