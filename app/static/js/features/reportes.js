/* Feature: Reportes (herramienta de decisión). Filtros globales en la URL, bloques independientes y panel de categoría. */

import { apiFetch } from "../core/api.js";
import { $, $$, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearFechaHora } from "../core/format.js";
import { ETIQUETA_TIPO_CUENTA } from "../core/constants.js";
import { fmt, destruirTodos } from "../core/charts.js";
import { state } from "../store.js";
import {
  pintarKpis, pintarMensual, pintarAcumulado, pintarCategorias, pintarInsights, pintarTarjetas, pintarCuentas,
  pintarProveedores, mesesDelGrafico, rangoTexto,
} from "./reportes-bloques.js";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const RANGOS_VALIDOS = ["mes", "mes-pasado", "30d", "3m", "anio", "custom"];
const e = escaparHtml;

/* ------------------------------ Fechas ----------------------------------- */
const pad = (v) => String(v).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hoy = () => new Date();

function calcularRango(clave) {
  const h = hoy();
  const primero = (a, m) => new Date(a, m, 1);
  switch (clave) {
    case "mes-pasado": return [iso(primero(h.getFullYear(), h.getMonth() - 1)), iso(new Date(h.getFullYear(), h.getMonth(), 0))];
    case "30d": { const d = new Date(h); d.setDate(d.getDate() - 29); return [iso(d), iso(h)]; }
    case "3m": return [iso(primero(h.getFullYear(), h.getMonth() - 2)), iso(h)];
    case "anio": return [iso(primero(h.getFullYear(), 0)), iso(h)];
    default: return [iso(primero(h.getFullYear(), h.getMonth())), iso(h)]; // mes
  }
}

/* ------------------------------ Estado ----------------------------------- */
const estado = {
  rango: "mes", desde: "", hasta: "", moneda: null, comparar: true,
  tipo: "gasto", orden: "monto",
  drill: null, // { etiqueta, previo: { rango, desde, hasta } } cuando se aplicó un mes desde el gráfico
};
const expandidas = new Set();
let mostrarInactivas = false;
let inicializado = false;
const datos = {};

function asegurarRango() {
  if (estado.rango !== "custom" || !estado.desde || !estado.hasta) {
    [estado.desde, estado.hasta] = calcularRango(estado.rango === "custom" ? "mes" : estado.rango);
  }
}

const monedaActual = () => state.monedas.find((m) => m.id_moneda === estado.moneda) || {};
const simbolo = () => monedaActual().simbolo || "";
const hayFiltros = () => estado.rango !== "mes" || !!estado.drill || !estado.comparar;

/* --------------------------- URL (query string) -------------------------- */
function escribirUrl() {
  const p = new URLSearchParams({ vista: "reportes", rango: estado.rango, desde: estado.desde, hasta: estado.hasta, comparar: estado.comparar ? "1" : "0", tipo: estado.tipo, orden: estado.orden });
  if (estado.moneda) p.set("moneda", String(estado.moneda));
  if (estado.drill) p.set("mes", estado.drill.etiqueta);
  window.history.replaceState(null, "", `${window.location.pathname}?${p.toString()}`);
}

function leerUrl() {
  const p = new URLSearchParams(window.location.search);
  if (p.get("vista") !== "reportes") return false;
  const rango = p.get("rango");
  if (RANGOS_VALIDOS.includes(rango)) estado.rango = rango;
  if (estado.rango === "custom") {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    if (re.test(p.get("desde") || "") && re.test(p.get("hasta") || "") && p.get("desde") <= p.get("hasta")) {
      estado.desde = p.get("desde");
      estado.hasta = p.get("hasta");
    } else {
      estado.rango = "mes";
    }
  }
  if (p.has("comparar")) estado.comparar = p.get("comparar") !== "0";
  if (["gasto", "ingreso"].includes(p.get("tipo"))) estado.tipo = p.get("tipo");
  if (["monto", "aumento"].includes(p.get("orden"))) estado.orden = p.get("orden");
  const moneda = Number(p.get("moneda"));
  if (moneda && state.monedas.some((m) => m.id_moneda === moneda)) estado.moneda = moneda;
  if (p.get("mes") && estado.rango === "custom") estado.drill = { etiqueta: p.get("mes"), previo: { rango: "mes", desde: "", hasta: "" } };
  return true;
}

/* ------------------------------ Monedas ---------------------------------- */
function monedasDelUsuario() {
  const cuentas = state.cuentas.filter((c) => c.activa);
  const conteo = new Map();
  cuentas.forEach((c) => conteo.set(c.id_moneda, (conteo.get(c.id_moneda) || 0) + 1));
  const ids = [...conteo.keys()].sort((a, b) => conteo.get(b) - conteo.get(a) || a - b);
  return ids.map((id) => state.monedas.find((m) => m.id_moneda === id)).filter(Boolean);
}

export function poblar() {
  const lista = monedasDelUsuario();
  const select = $("#rp-moneda");
  select.innerHTML = lista.map((m) => `<option value="${m.id_moneda}">${e(m.simbolo)} · ${e(m.nombre)}</option>`).join("");
  if (!lista.some((m) => m.id_moneda === estado.moneda)) estado.moneda = lista.length ? lista[0].id_moneda : null;
  if (estado.moneda) select.value = String(estado.moneda);
}

/* ------------------------- Sincronizar controles ------------------------- */
function sincronizarUi() {
  $$("[data-rp-rango]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.rpRango === estado.rango)));
  $("#rp-custom").classList.toggle("hidden", estado.rango !== "custom");
  $("#rp-desde").value = estado.desde;
  $("#rp-hasta").value = estado.hasta;
  if (estado.moneda) $("#rp-moneda").value = String(estado.moneda);
  $("#rp-comparar").checked = estado.comparar;
  $$("[data-rp-tipo]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.rpTipo === estado.tipo)));
  $("#rp-orden").value = estado.orden;
  $("#rp-orden-campo").classList.toggle("hidden", !estado.comparar);
  const activo = $("#rp-activo");
  activo.classList.toggle("hidden", !estado.drill);
  activo.innerHTML = estado.drill
    ? `<button type="button" class="filtro-chip" data-rp-quitar-mes aria-label="Quitar el filtro de mes ${e(estado.drill.etiqueta)}">Mes: ${e(estado.drill.etiqueta)}<i data-lucide="x" aria-hidden="true"></i></button>` : "";
  $("#rp-rango-texto").textContent = estado.desde ? rangoTexto(estado.desde, estado.hasta) : "";
  if (window.lucide) window.lucide.createIcons();
}

/* ============================== Bloques =================================== */
const NOMBRES = ["kpis", "mensual", "acumulado", "categorias", "insights", "tarjetas", "cuentas", "proveedores"];
const marcas = {};

const base = () => `fecha_desde=${estado.desde}&fecha_hasta=${estado.hasta}&id_moneda=${estado.moneda}`;
const comp = () => `&comparar=${estado.comparar}`;

const PEDIR = {
  kpis: () => apiFetch(`/reportes/kpis?${base()}${comp()}`),
  mensual: () => {
    const [y, m] = estado.hasta.split("-").map(Number);
    const desde = iso(new Date(y, m - 1 - 5, 1));
    return apiFetch(`/reportes/mensual?fecha_desde=${desde}&fecha_hasta=${estado.hasta}&id_moneda=${estado.moneda}`);
  },
  acumulado: () => apiFetch(`/reportes/acumulado?${base()}${comp()}`),
  categorias: () => apiFetch(`/reportes/categorias?${base()}${comp()}&tipo=${estado.tipo}`),
  insights: () => apiFetch(`/reportes/insights?${base()}`),
  tarjetas: async () => {
    const r = await apiFetch(`/reportes/tarjetas?fecha_desde=${estado.desde}&fecha_hasta=${estado.hasta}`);
    return r.tarjetas.filter((t) => t.simbolo === simbolo());
  },
  cuentas: async () => {
    const r = await apiFetch("/reportes/saldos");
    return r.cuentas.filter((c) => c.id_moneda === estado.moneda);
  },
  proveedores: () => apiFetch(`/reportes/por-local?fecha_desde=${estado.desde}&fecha_hasta=${estado.hasta}`),
};

const ctx = () => ({
  estado, simbolo: simbolo(), hasta: estado.hasta, expandidas, mostrarInactivas,
  aplicarMes, expandir: alternarExpansion,
});

/* ¿El bloque no tiene nada que mostrar? (los de tarjetas, cuentas e insights se explican solos) */
function vacio(nombre, d) {
  switch (nombre) {
    case "kpis": return Number(d.actual.ingresos) === 0 && Number(d.actual.gastos) === 0 && !(d.anterior && (Number(d.anterior.ingresos) || Number(d.anterior.gastos)));
    case "mensual": return !d.meses.length;
    case "acumulado": return !d.actual.some((p) => Number(p.acumulado) > 0) && !(d.anterior || []).some((p) => Number(p.acumulado) > 0);
    case "categorias": return !d.categorias.length;
    default: return false;
  }
}

function vacioHtml() {
  return hayFiltros()
    ? '<div class="rp-vacio"><p>No hay movimientos con estos filtros.</p><button type="button" class="btn btn-sm btn-ghost" data-rp-limpiar>Limpiar filtros</button></div>'
    : '<div class="rp-vacio"><p>Todavía no hay movimientos este mes en esta moneda.</p><button type="button" class="btn btn-sm btn-ghost" data-ir-vista="movimientos">Registrar un movimiento</button></div>';
}

const PINTAR = {
  kpis: pintarKpis, mensual: pintarMensual, acumulado: pintarAcumulado,
  categorias: pintarCategorias, insights: pintarInsights, tarjetas: pintarTarjetas, cuentas: pintarCuentas,
  proveedores: pintarProveedores,
};

function esqueleto(nombre) {
  const caja = (alto) => `<span class="sk" style="height:${alto}px"></span>`;
  if (nombre === "kpis") return `<div class="rp-kpis" aria-hidden="true">${Array.from({ length: 6 }, () => '<div class="rp-kpi"><span class="sk" style="width:50%"></span><span class="sk rp-sk-grande"></span><span class="sk" style="width:70%"></span></div>').join("")}</div>`;
  if (nombre === "insights") return `<div aria-hidden="true" class="rp-sk-pila">${caja(70)}${caja(70)}${caja(70)}</div>`;
  return `<div aria-hidden="true" class="rp-sk-pila">${caja(24)}${caja(nombre === "tarjetas" || nombre === "cuentas" ? 140 : 220)}</div>`;
}

function errorHtml(nombre, mensaje) {
  return `<div class="rp-vacio rp-error"><p>No se pudo cargar este bloque.</p><span class="small">${e(mensaje)}</span>
    <button type="button" class="btn btn-sm btn-primary" data-rp-reintentar="${nombre}">Reintentar</button></div>`;
}

function dibujarBloque(nombre) {
  const cuerpo = $(`#rp-b-${nombre} .rp-cuerpo`);
  const d = datos[nombre];
  if (d === undefined) return;
  if (vacio(nombre, d)) { cuerpo.innerHTML = vacioHtml(); return; }
  PINTAR[nombre](cuerpo, d, ctx());
  if (window.lucide) window.lucide.createIcons();
}

async function cargarBloque(nombre) {
  const marca = (marcas[nombre] = (marcas[nombre] || 0) + 1);
  const seccion = $(`#rp-b-${nombre}`);
  const cuerpo = $(".rp-cuerpo", seccion);
  seccion.setAttribute("aria-busy", "true");
  cuerpo.innerHTML = esqueleto(nombre);
  try {
    const d = await PEDIR[nombre]();
    if (marca !== marcas[nombre]) return; // llegó una respuesta vieja: la ignora
    datos[nombre] = d;
    dibujarBloque(nombre);
  } catch (err) {
    if (marca !== marcas[nombre]) return;
    datos[nombre] = undefined;
    cuerpo.innerHTML = errorHtml(nombre, err.message);
  } finally {
    if (marca === marcas[nombre]) seccion.setAttribute("aria-busy", "false");
  }
}

export function cargar() {
  if (!estado.moneda) {
    NOMBRES.forEach((n) => { $(`#rp-b-${n} .rp-cuerpo`).innerHTML = '<div class="rp-vacio"><p>Necesitas al menos una cuenta activa para ver reportes.</p><button type="button" class="btn btn-sm btn-ghost" data-ir-vista="cuentas">Ir a Cuentas</button></div>'; });
    return Promise.resolve();
  }
  asegurarRango();
  sincronizarUi();
  escribirUrl();
  destruirTodos();
  // Cada bloque carga y falla por su cuenta.
  return Promise.all(NOMBRES.map(cargarBloque)).then(() => {});
}

/* ============================== Acciones ================================== */
function cambiarRango(clave) {
  estado.rango = clave;
  estado.drill = null;
  if (clave !== "custom") [estado.desde, estado.hasta] = calcularRango(clave);
  cargar();
}

function aplicarMes(m) {
  const ultimo = new Date(m.anio, m.mes + 1, 0);
  const limite = ultimo > hoy() ? hoy() : ultimo;
  if (!estado.drill) estado.drill = { etiqueta: "", previo: { rango: estado.rango, desde: estado.desde, hasta: estado.hasta } };
  estado.drill.etiqueta = `${MESES[m.mes]} ${m.anio}`;
  estado.rango = "custom";
  estado.desde = iso(new Date(m.anio, m.mes, 1));
  estado.hasta = iso(limite);
  cargar();
}

function quitarMes() {
  const previo = estado.drill && estado.drill.previo;
  estado.drill = null;
  estado.rango = previo && previo.rango !== "custom" ? previo.rango : previo && previo.desde ? "custom" : "mes";
  if (estado.rango === "custom") { estado.desde = previo.desde; estado.hasta = previo.hasta; }
  else [estado.desde, estado.hasta] = calcularRango(estado.rango);
  cargar();
}

function limpiarFiltros() {
  estado.rango = "mes";
  estado.comparar = true;
  estado.drill = null;
  [estado.desde, estado.hasta] = calcularRango("mes");
  cargar();
}

function alternarExpansion(id) {
  if (expandidas.has(id)) expandidas.delete(id); else expandidas.add(id);
  dibujarBloque("categorias");
  const fila = document.querySelector(`[data-rp-toggle="${id}"]`);
  if (fila) fila.focus();
}

/* ============================ Panel de categoría ========================== */
let panel = null; // { id, nombre, directo, origen }
let peticionPanel = 0;

function parametrosMov(id, directo) {
  const p = new URLSearchParams({ fecha_desde: estado.desde, fecha_hasta: estado.hasta, id_moneda: String(estado.moneda), tipo: estado.tipo });
  if (directo) p.set("incluir_subcategorias", "false");
  return p.toString();
}

async function cargarPanel() {
  const marca = ++peticionPanel;
  const cuerpo = $("#rp-panel-cuerpo");
  const total = $("#rp-panel-total");
  total.textContent = "Cargando…";
  cuerpo.setAttribute("aria-busy", "true");
  cuerpo.innerHTML = `<div aria-hidden="true">${'<div class="tj-mov"><span class="sk"></span><span class="sk" style="width:60%"></span></div>'.repeat(4)}</div>`;
  try {
    const r = await apiFetch(`/reportes/categorias/${panel.id}/movimientos?${parametrosMov(panel.id, panel.directo)}`);
    if (marca !== peticionPanel) return;
    total.innerHTML = `${r.movimientos.length}${r.truncado ? "+" : ""} ${r.movimientos.length === 1 ? "movimiento" : "movimientos"} · Total <strong>${e(fmt(r.total, r.simbolo))}</strong>`;
    cuerpo.innerHTML = r.movimientos.length
      ? `<table class="table rp-panel-tabla"><caption class="rp-cap">Movimientos de ${e(r.nombre)}</caption>
          <thead><tr><th scope="col">Fecha</th><th scope="col">Descripción</th><th scope="col">Cuenta</th><th scope="col" class="right">Monto</th></tr></thead>
          <tbody>${r.movimientos.map((m) => `<tr><td class="small nowrap">${e(formatearFechaHora(m.fecha))}</td><td>${e(m.descripcion || "—")}</td><td class="small">${e(m.cuenta)}</td><td class="right mono">${e(fmt(m.monto, r.simbolo))}</td></tr>`).join("")}</tbody></table>`
        + (r.truncado ? '<p class="small muted">Se muestran los 500 más recientes.</p>' : "")
      : '<div class="rp-vacio"><p>No hay movimientos de esta categoría en el rango.</p></div>';
    const link = $("#rp-panel-link");
    link.classList.toggle("hidden", panel.id === 0);
    const q = new URLSearchParams({ categoria: String(panel.id), desde: estado.desde, hasta: estado.hasta });
    if (!panel.directo) q.set("sub", "1");
    link.dataset.irParams = q.toString();
  } catch (err) {
    if (marca !== peticionPanel) return;
    total.textContent = "";
    cuerpo.innerHTML = errorHtml("panel", err.message);
  }
  if (marca === peticionPanel) cuerpo.setAttribute("aria-busy", "false");
}

function abrirPanel(id, nombre, directo, origen) {
  panel = { id, nombre, directo, origen };
  $("#rp-panel-titulo").textContent = nombre;
  $("#rp-panel-sub").textContent = `${rangoTexto(estado.desde, estado.hasta)} · ${simbolo()}`;
  $("#rp-fondo").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  $("#rp-panel-cerrar").focus();
  cargarPanel();
}

function cerrarPanel() {
  const origen = panel && panel.origen;
  panel = null;
  $("#rp-fondo").classList.add("hidden");
  document.body.style.overflow = "";
  if (origen && document.contains(origen)) origen.focus();
}

function atraparFoco(ev) {
  if (ev.key === "Escape") { ev.stopPropagation(); return cerrarPanel(); }
  if (ev.key !== "Tab") return;
  const foco = $$("button:not([disabled]):not(.hidden), [href]", $("#rp-panel")).filter((el) => el.offsetParent !== null);
  if (!foco.length) return;
  const [primero, ultimo] = [foco[0], foco[foco.length - 1]];
  if (ev.shiftKey && document.activeElement === primero) { ev.preventDefault(); ultimo.focus(); }
  else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primero.focus(); }
}

/* ============================== Exportar CSV ============================== */
const celda = (v) => {
  const t = v == null ? "" : String(v);
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

function exportarCsv() {
  if (!datos.kpis) return mostrarToast("Espera a que termine de cargar el reporte.", "warning");
  const s = simbolo();
  const filas = [
    ["Reporte", "Gestor de Finanzas Personales"],
    ["Rango", `${estado.desde} a ${estado.hasta}`],
    ["Moneda", s],
    [],
  ];
  const k = datos.kpis;
  filas.push(["Resumen", "Período actual", "Período anterior", "Diferencia", "Variación %"]);
  const fila = (nombre, a, b, v) => [nombre, a, b ?? "", v ? v.diferencia : "", v && v.porcentaje != null ? v.porcentaje.toFixed(1) : ""];
  filas.push(fila("Ingresos", k.actual.ingresos, k.anterior && k.anterior.ingresos, k.variaciones && k.variaciones.ingresos));
  filas.push(fila("Gastos", k.actual.gastos, k.anterior && k.anterior.gastos, k.variaciones && k.variaciones.gastos));
  filas.push(fila("Balance", k.actual.balance, k.anterior && k.anterior.balance, k.variaciones && k.variaciones.balance));
  filas.push(["Tasa de ahorro %", k.actual.tasa_ahorro == null ? "" : (k.actual.tasa_ahorro * 100).toFixed(1), k.anterior && k.anterior.tasa_ahorro != null ? (k.anterior.tasa_ahorro * 100).toFixed(1) : ""]);
  filas.push(["Gasto promedio diario", k.actual.gasto_promedio_diario, k.anterior ? k.anterior.gasto_promedio_diario : ""]);
  if (k.proyeccion) filas.push(["Proyección de gasto a fin de mes", k.proyeccion.proyeccion]);
  if (datos.mensual) {
    filas.push([], ["Mes", "Ingresos", "Gastos", "Balance"]);
    mesesDelGrafico(estado.hasta).forEach((m) => {
      const f = datos.mensual.meses.find((x) => x.mes === m.clave);
      filas.push([m.clave, f ? f.ingresos : 0, f ? f.gastos : 0, f ? f.balance : 0]);
    });
  }
  if (datos.categorias) {
    filas.push([], [`Categorías (${datos.categorias.tipo})`, "Subcategoría", "Total", "Porcentaje %", "Período anterior", "Variación %"]);
    datos.categorias.categorias.forEach((c) => {
      filas.push([c.nombre, "", c.total, c.porcentaje.toFixed(1), c.anterior ?? "", c.variacion && c.variacion.porcentaje != null ? c.variacion.porcentaje.toFixed(1) : ""]);
      c.hijas.forEach((h) => filas.push([c.nombre, h.nombre, h.total, h.porcentaje.toFixed(1), h.anterior ?? "", h.variacion && h.variacion.porcentaje != null ? h.variacion.porcentaje.toFixed(1) : ""]));
    });
  }
  if (datos.insights && datos.insights.insights.length) {
    filas.push([], ["Qué podés mejorar", "Detalle"]);
    datos.insights.insights.forEach((i) => filas.push([i.titulo, i.texto]));
  }
  if (datos.cuentas) {
    filas.push([], ["Cuenta", "Tipo", "Activa", "Saldo"]);
    datos.cuentas.forEach((c) => filas.push([c.nombre, c.tipo_cuenta, c.activa ? "sí" : "no", c.saldo_actual]));
  }
  if (datos.proveedores && datos.proveedores.locales.length) {
    filas.push([], [`Gasto por local/proveedor (${estado.desde} a ${estado.hasta})`, "Total gastado", "Límite", "% del límite"]);
    datos.proveedores.locales.forEach((l) => filas.push([
      l.nombre, l.total, l.limite_gasto ?? "",
      l.limite_gasto ? ((Number(l.total) / Number(l.limite_gasto)) * 100).toFixed(1) : "",
    ]));
  }
  const blob = new Blob(["﻿" + filas.map((f) => f.map(celda).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const enlace = document.createElement("a");
  enlace.href = URL.createObjectURL(blob);
  enlace.download = `reporte_${estado.desde}_${estado.hasta}_${s.replace(/[^\w$]/g, "") || "moneda"}.csv`;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
}

/* ============================== Exportar PDF =============================== */
const n = (v) => Number(v || 0);
const pct1Pdf = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 1 });
const variacionTexto = (v) => (!v ? "" : `${n(v.diferencia) >= 0 ? "+" : ""}${fmt(v.diferencia, "")} (${v.porcentaje == null ? "nuevo" : pct1Pdf.format(v.porcentaje) + "%"})`);

// La fuente por defecto de jsPDF (Helvetica/WinAnsi) no tiene el glyph ₲: se reemplaza por "Gs." solo en el PDF.
const pdfSimbolo = (sym) => (sym === "₲" ? "Gs." : sym);
const fmtPdf = (valor, sym) => fmt(valor, pdfSimbolo(sym));
const pdfTxt = (txt) => String(txt ?? "").replaceAll("₲", "Gs.");

function exportarPdf() {
  if (!datos.kpis || !window.jspdf) return mostrarToast("Espera a que termine de cargar el reporte.", "warning");
  const s = pdfSimbolo(simbolo());
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const ancho = doc.internal.pageSize.getWidth();
  let y = 16;

  doc.setFontSize(14);
  doc.text("Gestor de Finanzas Personales — Reporte", 14, y);
  y += 7;
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`Período: ${rangoTexto(estado.desde, estado.hasta)} · Moneda: ${s}`, 14, y);
  doc.setTextColor(0);
  y += 6;

  const seccion = (titulo) => {
    if (y > 270) { doc.addPage(); y = 16; }
    doc.setFontSize(12);
    doc.text(titulo, 14, y);
    y += 2;
  };
  const tabla = (head, body) => {
    doc.autoTable({ startY: y + 4, head: [head], body, margin: { left: 14, right: 14 }, styles: { fontSize: 9 }, headStyles: { fillColor: [79, 70, 229] } });
    y = doc.lastAutoTable.finalY + 10;
  };

  const k = datos.kpis;
  seccion("Resumen del período");
  tabla(
    ["Métrica", "Período actual", "Período anterior", "Variación"],
    [
      ["Ingresos", fmt(k.actual.ingresos, s), k.anterior ? fmt(k.anterior.ingresos, s) : "—", variacionTexto(k.variaciones && k.variaciones.ingresos)],
      ["Gastos", fmt(k.actual.gastos, s), k.anterior ? fmt(k.anterior.gastos, s) : "—", variacionTexto(k.variaciones && k.variaciones.gastos)],
      ["Balance", fmt(k.actual.balance, s), k.anterior ? fmt(k.anterior.balance, s) : "—", variacionTexto(k.variaciones && k.variaciones.balance)],
      ["Tasa de ahorro", k.actual.tasa_ahorro == null ? "—" : `${pct1Pdf.format(k.actual.tasa_ahorro * 100)}%`, k.anterior && k.anterior.tasa_ahorro != null ? `${pct1Pdf.format(k.anterior.tasa_ahorro * 100)}%` : "—", ""],
      ["Gasto promedio diario", fmt(k.actual.gasto_promedio_diario, s), k.anterior ? fmt(k.anterior.gasto_promedio_diario, s) : "—", ""],
    ],
  );

  if (datos.mensual && datos.mensual.meses.length) {
    seccion("Ingresos vs gastos por mes");
    tabla(
      ["Mes", "Ingresos", "Gastos", "Balance"],
      mesesDelGrafico(estado.hasta).map((m) => {
        const f = datos.mensual.meses.find((x) => x.mes === m.clave);
        return [m.clave, fmt(f ? f.ingresos : 0, s), fmt(f ? f.gastos : 0, s), fmt(f ? f.balance : 0, s)];
      }),
    );
  }

  if (datos.categorias && datos.categorias.categorias.length) {
    seccion(`Desglose por categoría (${datos.categorias.tipo})`);
    const filas = [];
    datos.categorias.categorias.forEach((c) => {
      filas.push([c.nombre, fmt(c.total, s), `${pct1Pdf.format(c.porcentaje)}%`, variacionTexto(c.variacion)]);
      c.hijas.forEach((h) => filas.push([`  ${h.nombre}`, fmt(h.total, s), `${pct1Pdf.format(h.porcentaje)}%`, variacionTexto(h.variacion)]));
    });
    tabla(["Categoría", "Total", "% del total", "Variación"], filas);
  }

  if (datos.insights && datos.insights.insights.length) {
    seccion("Qué podés mejorar");
    tabla(["Título", "Detalle"], datos.insights.insights.map((i) => [pdfTxt(i.titulo), pdfTxt(i.texto)]));
  }

  if (datos.proveedores && datos.proveedores.locales.length) {
    seccion(`Gasto por local/proveedor (${estado.desde} a ${estado.hasta})`);
    tabla(
      ["Local/Proveedor", "Total gastado", "Límite", "% del límite"],
      datos.proveedores.locales.map((l) => [
        l.nombre, fmtPdf(l.total, l.simbolo),
        l.limite_gasto != null ? fmtPdf(l.limite_gasto, l.simbolo) : "—",
        l.limite_gasto ? `${pct1Pdf.format((n(l.total) / n(l.limite_gasto)) * 100)}%` : "—",
      ]),
    );
  }

  if (datos.cuentas && datos.cuentas.length) {
    seccion("Cuentas y tarjetas");
    tabla(
      ["Cuenta", "Tipo", "Activa", "Saldo"],
      datos.cuentas.map((c) => [c.nombre, ETIQUETA_TIPO_CUENTA[c.tipo_cuenta] || c.tipo_cuenta, c.activa ? "Sí" : "No", fmt(c.saldo_actual, s)]),
    );
  }
  if (datos.tarjetas && datos.tarjetas.length) {
    seccion("Tarjetas de crédito");
    tabla(
      ["Tarjeta", "Límite", "Deuda", "Disponible"],
      datos.tarjetas.map((t) => [t.nombre, fmtPdf(t.limite_credito, t.simbolo), fmtPdf(t.deuda, t.simbolo), fmtPdf(t.disponible, t.simbolo)]),
    );
  }

  const paginas = doc.internal.getNumberOfPages();
  for (let p = 1; p <= paginas; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text(`Página ${p} de ${paginas}`, ancho - 30, 290);
  }

  doc.save(`reporte_${estado.desde}_${estado.hasta}_${s.replace(/[^\w$]/g, "") || "moneda"}.pdf`);
}

/* ============================ Ciclo de vida =============================== */
export function entrar() {
  if (!inicializado) {
    inicializado = true;
    leerUrl();
  } else if (new URLSearchParams(window.location.search).get("vista") === "reportes") {
    leerUrl();
  }
  poblar();
  asegurarRango();
  sincronizarUi();
}

export function bind() {
  const vista = $("#view-reportes");

  vista.addEventListener("click", (ev) => {
    const t = ev.target;
    if (t.closest("[data-ir-vista]")) cerrarPanel(); // la navegación la resuelve app.js
    const rango = t.closest("[data-rp-rango]");
    if (rango) return cambiarRango(rango.dataset.rpRango);
    const tipo = t.closest("[data-rp-tipo]");
    if (tipo) { estado.tipo = tipo.dataset.rpTipo; expandidas.clear(); sincronizarUi(); escribirUrl(); return cargarBloque("categorias"); }
    if (t.closest("[data-rp-quitar-mes]")) return quitarMes();
    if (t.closest("[data-rp-limpiar]")) return limpiarFiltros();
    const reintentar = t.closest("[data-rp-reintentar]");
    if (reintentar) {
      if (reintentar.dataset.rpReintentar === "panel") return cargarPanel();
      return cargarBloque(reintentar.dataset.rpReintentar);
    }
    const tabla = t.closest("[data-rp-tabla]");
    if (tabla) {
      const id = tabla.dataset.rpTabla;
      const verTabla = tabla.getAttribute("aria-pressed") !== "true";
      tabla.setAttribute("aria-pressed", String(verTabla));
      tabla.textContent = verTabla ? "Ver como gráfico" : "Ver como tabla";
      $(`#${id}-lienzo`).classList.toggle("hidden", verTabla);
      $(`#${id}-tabla`).classList.toggle("hidden", !verTabla);
      return;
    }
    const mes = t.closest("[data-rp-mes]");
    if (mes) { const m = mesesDelGrafico(estado.hasta).find((x) => x.clave === mes.dataset.rpMes); if (m) aplicarMes(m); return; }
    const alternar = t.closest("[data-rp-toggle]");
    if (alternar) return alternarExpansion(Number(alternar.dataset.rpToggle));
    const cat = t.closest("[data-rp-cat]");
    if (cat) return abrirPanel(Number(cat.dataset.rpCat), cat.dataset.rpNombre, cat.dataset.rpDirecto === "1", cat);
    if (t.id === "rp-inactivas") { mostrarInactivas = t.checked; return dibujarBloque("cuentas"); }
    if (t.id === "rp-fondo") return cerrarPanel();
  });

  $("#rp-desde").addEventListener("change", () => alCambiarFechas());
  $("#rp-hasta").addEventListener("change", () => alCambiarFechas());
  function alCambiarFechas() {
    const d = $("#rp-desde").value;
    const h = $("#rp-hasta").value;
    if (!d || !h) return;
    if (d > h) return mostrarToast("La fecha inicial no puede ser posterior a la final.", "warning");
    estado.rango = "custom";
    estado.drill = null;
    estado.desde = d;
    estado.hasta = h;
    cargar();
  }

  $("#rp-moneda").addEventListener("change", (ev) => { estado.moneda = Number(ev.target.value); cargar(); });
  $("#rp-comparar").addEventListener("change", (ev) => { estado.comparar = ev.target.checked; cargar(); });
  $("#rp-orden").addEventListener("change", (ev) => { estado.orden = ev.target.value; escribirUrl(); dibujarBloque("categorias"); });
  $("#rp-exportar").addEventListener("click", exportarCsv);
  $("#rp-exportar-pdf").addEventListener("click", exportarPdf);
  $("#rp-panel-cerrar").addEventListener("click", cerrarPanel);
  $("#rp-fondo").addEventListener("keydown", atraparFoco);
}
