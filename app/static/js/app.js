/* ==========================================================================
   app.js — Orquestador del panel.
   Registra las vistas, la navegación y la delegación de acciones.
   ========================================================================== */

import { apiFetch, getToken, getUsuario, setUsuario, cerrarSesion } from "./core/api.js";
import { $, $$, mostrarToast } from "./core/ui.js";
import { formatearConCursor } from "./core/money.js";
import { TITULOS } from "./core/constants.js";
import { state, cargarTodo, escuchar } from "./store.js";

import * as resumen from "./features/resumen.js";
import * as movimientos from "./features/movimientos.js";
import * as transferencias from "./features/transferencias.js";
import * as tarjetas from "./features/tarjetas.js";
import * as recurrentes from "./features/recurrentes.js";
import * as reportes from "./features/reportes.js";
import * as cuentas from "./features/cuentas.js";
import * as categorias from "./features/categorias.js";
import * as locales from "./features/locales.js";
import * as abonos from "./features/abonos.js";

const VISTAS = { resumen, movimientos, transferencias, tarjetas, recurrentes, reportes, cuentas, categorias, locales };

function pintarUsuario(usuario) {
  const nombre = usuario.nombre || usuario.correo;
  $("#user-name").textContent = nombre;
  $("#topbar-user").textContent = usuario.correo;
  $("#user-initial").textContent = nombre.charAt(0).toUpperCase();
}

function poblarTodo() {
  Object.values(VISTAS).forEach((v) => v.poblar && v.poblar());
}
function bindTodo() {
  Object.values(VISTAS).forEach((v) => v.bind && v.bind());
  abonos.bind();
}

function cerrarSidebar() {
  $("#sidebar").classList.remove("open");
  $("#backdrop").classList.remove("show");
}

async function cambiarVista(nombre) {
  state.vista = nombre;
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === nombre));
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${nombre}`));
  $("#view-title").textContent = TITULOS[nombre] || nombre;
  cerrarSidebar();
  const vista = VISTAS[nombre];
  if (vista && vista.entrar) vista.entrar();
  // Los parámetros de la URL (enlaces entre pantallas) ya se consumieron: solo Reportes los conserva.
  if (nombre !== "reportes" && window.location.search) window.history.replaceState(null, "", window.location.pathname);
  if (vista && vista.cargar) {
    try {
      await vista.cargar();
    } catch (err) {
      mostrarToast(err.message, "error");
    }
  }
}

function bindAcciones() {
  $("#btn-logout").addEventListener("click", () => { cerrarSesion(); window.location.href = "/"; });
  $("#menu-toggle").addEventListener("click", () => {
    $("#sidebar").classList.add("open");
    $("#backdrop").classList.add("show");
  });
  $("#backdrop").addEventListener("click", cerrarSidebar);
  $$(".nav-item").forEach((b) => b.addEventListener("click", () => cambiarVista(b.dataset.view)));

  // Formatea en vivo los campos de dinero (10.000). En fase de captura para
  // que los listeners de cada feature lean ya el valor formateado.
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el && el.classList && el.classList.contains("input-dinero")) formatearConCursor(el);
  }, true);

  // Delegación de acciones generadas dinámicamente en las tablas/tarjetas.
  document.addEventListener("click", (e) => {
    if (e.target.closest("#gr-ir-completo")) { e.preventDefault(); return cambiarVista("movimientos"); }
    const ir = e.target.closest("[data-ir-vista]");
    if (ir) {
      // data-ir-params: filtros para la pantalla de destino (p. ej. categoria=3&desde=2026-10-01).
      if (ir.dataset.irParams) window.history.replaceState(null, "", `${window.location.pathname}?vista=${ir.dataset.irVista}&${ir.dataset.irParams}`);
      return cambiarVista(ir.dataset.irVista);
    }
    const abonar = e.target.closest("[data-abonar]");
    if (abonar) return abonos.abrir(Number(abonar.dataset.abonar));
    const pagar = e.target.closest("[data-pagar]");
    if (pagar) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; // abrir en otra pestaña: usa el href con query param
      e.preventDefault();
      return irAPagarTarjeta(Number(pagar.dataset.pagar));
    }
    const editarCuenta = e.target.closest("[data-editar-cuenta]");
    if (editarCuenta) return cuentas.abrirEdicion(Number(editarCuenta.dataset.editarCuenta));
    const desactivarCuenta = e.target.closest("[data-desactivar-cuenta]");
    if (desactivarCuenta) return cuentas.desactivar(Number(desactivarCuenta.dataset.desactivarCuenta));
    const editarCategoria = e.target.closest("[data-editar-categoria]");
    if (editarCategoria) return categorias.abrirEdicion(Number(editarCategoria.dataset.editarCategoria));
  });
}

/* Lleva a Transferencias con la tarjeta ya elegida en el formulario de pago. */
async function irAPagarTarjeta(idTarjeta) {
  await cambiarVista("transferencias");
  transferencias.preseleccionarTarjeta(idTarjeta);
}

async function init() {
  if (window.lucide) window.lucide.createIcons();
  if (!getToken()) {
    window.location.href = "/";
    return;
  }
  const guardado = getUsuario();
  if (guardado) pintarUsuario(guardado);

  try {
    state.usuario = await apiFetch("/auth/me");
    setUsuario(state.usuario);
    pintarUsuario(state.usuario);
  } catch (err) {
    // 401: apiFetch ya cerró la sesión y redirige al login.
    if (err.status === undefined && err.message === "No autenticado") return;
    // Otro fallo (servidor o base de datos caídos): avisa en vez de dejar la pantalla muerta.
    mostrarToast(`No se pudo verificar la sesión: ${err.message}`, "error", 0);
    state.usuario = guardado;
  }

  // Si fallan los catálogos (p. ej. base sin migrar) la interfaz igual se activa:
  // cada botón mostrará su propio error en vez de quedar sin respuesta.
  try {
    await cargarTodo();
  } catch (err) {
    mostrarToast(`No se pudieron cargar los datos: ${err.message}`, "error", 0);
  }
  poblarTodo();
  bindTodo();
  escuchar("catalogos", poblarTodo);
  escuchar("refrescar", () => {
    const vista = VISTAS[state.vista];
    if (vista && vista.cargar) vista.cargar().catch((err) => mostrarToast(err.message, "error"));
  });
  bindAcciones();
  // Enlace directo: /dashboard?vista=transferencias&tarjeta=ID
  const params = new URLSearchParams(window.location.search);
  const vistaInicial = params.get("vista");
  if (vistaInicial && VISTAS[vistaInicial]) {
    await cambiarVista(vistaInicial);
    const idTarjeta = Number(params.get("tarjeta"));
    if (vistaInicial === "transferencias" && idTarjeta) transferencias.preseleccionarTarjeta(idTarjeta);
  } else {
    await cambiarVista("resumen");
  }
}

document.addEventListener("DOMContentLoaded", init);
