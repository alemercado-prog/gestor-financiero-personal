/* Estado global, carga de catálogos y funciones derivadas. */

import { apiFetch } from "./core/api.js";
import { escaparHtml } from "./core/format.js";

export const state = {
  usuario: null,
  monedas: [],
  cuentas: [],
  categorias: [],
  locales: [],
  tipos: [],
  frecuencias: [],
  transacciones: [],
  recurrentes: [],
  tarjetas: [],
  vista: "resumen",
  idTransaccionAbono: null,
};

const listeners = {};
export function escuchar(evento, fn) {
  (listeners[evento] = listeners[evento] || []).push(fn);
}
export function emitir(evento, payload) {
  (listeners[evento] || []).forEach((fn) => fn(payload));
}

export async function cargarMonedas() { state.monedas = await apiFetch("/monedas"); }
export async function cargarCuentas() { state.cuentas = await apiFetch("/cuentas?incluir_inactivas=true"); }
export async function cargarCategorias() { state.categorias = await apiFetch("/categorias"); }
export async function cargarLocales() { state.locales = await apiFetch("/locales?incluir_inactivos=true"); }
export async function cargarTipos() { state.tipos = await apiFetch("/tipos-movimiento"); }
export async function cargarFrecuencias() { state.frecuencias = await apiFetch("/frecuencias"); }

export async function cargarTodo() {
  await Promise.all([
    cargarMonedas(), cargarCuentas(), cargarCategorias(), cargarLocales(), cargarTipos(), cargarFrecuencias(),
  ]);
}

export async function recargarCatalogos() {
  await cargarTodo();
  emitir("catalogos");
}

/* Aplica a state.cuentas los saldos devueltos por una edición ([{id_cuenta, saldo_actual}]). */
export function aplicarSaldos(saldos) {
  for (const s of saldos || []) {
    const cuenta = state.cuentas.find((c) => c.id_cuenta === s.id_cuenta);
    if (cuenta) cuenta.saldo_actual = s.saldo_actual;
  }
}

/* ------------------------------ Derivados -------------------------------- */
export function monedaDeCuenta(idCuenta) {
  const cuenta = state.cuentas.find((c) => c.id_cuenta === idCuenta);
  if (!cuenta) return {};
  return cuenta.moneda || state.monedas.find((m) => m.id_moneda === cuenta.id_moneda) || {};
}
export function simboloDeCuenta(idCuenta) { return monedaDeCuenta(idCuenta).simbolo || ""; }
export function nombreCuenta(idCuenta) {
  const c = state.cuentas.find((x) => x.id_cuenta === idCuenta);
  return c ? c.nombre : `Cuenta ${idCuenta}`;
}
export function tarjetasCredito() {
  return state.cuentas.filter((c) => c.tipo_cuenta === "credito" && c.activa);
}
export function flattenCategorias(nodos, depth = 0, out = []) {
  for (const nodo of nodos) {
    out.push({ id: nodo.id_categoria, nombre: nodo.nombre, tipo: nodo.tipo, depth });
    if (nodo.subcategorias && nodo.subcategorias.length) {
      flattenCategorias(nodo.subcategorias, depth + 1, out);
    }
  }
  return out;
}
export function buscarCategoria(nodos, id) {
  for (const n of nodos) {
    if (n.id_categoria === id) return n;
    const found = buscarCategoria(n.subcategorias || [], id);
    if (found) return found;
  }
  return null;
}

/* --------------------------- Opciones de <select> ------------------------ */
export function opcionesCuentas(seleccionada = "") {
  return state.cuentas
    .filter((c) => c.activa)
    .map((c) => {
      const mon = c.moneda || {};
      const sel = String(seleccionada) === String(c.id_cuenta) ? " selected" : "";
      return `<option value="${c.id_cuenta}"${sel}>${escaparHtml(c.nombre)} · ${escaparHtml(mon.simbolo || "")}</option>`;
    })
    .join("");
}
export function opcionesTarjetas(seleccionada = "") {
  return tarjetasCredito()
    .map((c) => {
      const mon = c.moneda || {};
      const sel = String(seleccionada) === String(c.id_cuenta) ? " selected" : "";
      return `<option value="${c.id_cuenta}"${sel}>${escaparHtml(c.nombre)} · ${escaparHtml(mon.simbolo || "")}</option>`;
    })
    .join("");
}
export function opcionesMonedas() {
  return state.monedas
    .map((m) => `<option value="${m.id_moneda}">${escaparHtml(m.nombre)} (${escaparHtml(m.simbolo)})</option>`)
    .join("");
}
export function opcionesTipos() {
  return state.tipos
    .map((t) => `<option value="${t.id_tipo_movimiento}">${escaparHtml(t.nombre)}</option>`)
    .join("");
}
export function opcionesFrecuencias() {
  return state.frecuencias
    .map((f) => `<option value="${f.id_frecuencia}">${escaparHtml(f.nombre)} (${f.dias_intervalo} días)</option>`)
    .join("");
}
export function opcionesCategorias(tipo = "", vacio = "Selecciona…") {
  const planas = flattenCategorias(state.categorias).filter((c) => !tipo || c.tipo === tipo);
  return `<option value="">${escaparHtml(vacio)}</option>` +
    planas.map((c) => `<option value="${c.id}">${"&nbsp;&nbsp;&nbsp;".repeat(c.depth)}${escaparHtml(c.nombre)}</option>`).join("");
}
export function opcionesLocales(vacio = "Sin local/proveedor") {
  return `<option value="">${escaparHtml(vacio)}</option>` +
    state.locales
      .filter((l) => l.activo)
      .map((l) => `<option value="${l.id_local}">${escaparHtml(l.nombre)}</option>`)
      .join("");
}
export function nombreLocal(idLocal) {
  const l = state.locales.find((x) => x.id_local === idLocal);
  return l ? l.nombre : "";
}
