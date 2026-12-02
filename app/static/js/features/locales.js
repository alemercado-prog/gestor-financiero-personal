/* Feature: Locales/proveedores frecuentes (tiendas), con límite de gasto mensual. */

import { apiFetch } from "../core/api.js";
import { $, abrirModal, cerrarModal, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto } from "../core/format.js";
import { valorMonto, establecerMonto } from "../core/money.js";
import { barra } from "../core/components.js";
import { state, recargarCatalogos } from "../store.js";

let consulta = "";

function limpiarError(id) {
  const msg = $(`#err-${id}`);
  if (msg) msg.textContent = "";
}
function mostrarError(id, mensaje) {
  const msg = $(`#err-${id}`);
  if (msg) msg.textContent = mensaje;
}

function norm(s) {
  return String(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// Un local no está atado a una moneda: se muestra con la moneda principal del usuario.
function simboloPrincipal() {
  return state.monedas.length ? state.monedas[0].simbolo : "";
}

function filaHtml(l) {
  const s = simboloPrincipal();
  const limite = l.limite_gasto != null ? Number(l.limite_gasto) : null;
  const gastado = Number(l.gastado_mes_actual || 0);
  const porcentaje = limite ? (gastado / limite) * 100 : 0;
  const clase = porcentaje >= 100 ? "bar-danger" : porcentaje >= 90 ? "bar-warning" : "bar-ok";
  const progreso = limite
    ? barra({
        nombre: "Gastado este mes",
        valorHtml: `${formatearMonto(gastado, s)} / ${formatearMonto(limite, s)}`,
        porcentaje,
        clase,
        nota: porcentaje >= 90 ? "Cerca del límite o superado." : "",
      })
    : `<p class="small muted">Sin límite de gasto. Gastado este mes: ${escaparHtml(formatearMonto(gastado, s))}</p>`;

  return `
    <div class="card" style="padding:12px 14px">
      <div class="inline" style="justify-content:space-between;align-items:center">
        <strong>${escaparHtml(l.nombre)}</strong>
        ${l.activo ? "" : '<span class="badge badge-danger">Inactivo</span>'}
      </div>
      <div style="margin-top:8px">${progreso}</div>
      <div class="inline" style="margin-top:8px;gap:6px">
        <button type="button" class="btn btn-sm btn-ghost" data-editar-local="${l.id_local}">Editar</button>
        ${l.activo
          ? `<button type="button" class="btn btn-sm btn-danger" data-desactivar-local="${l.id_local}">Desactivar</button>`
          : `<button type="button" class="btn btn-sm btn-ghost" data-reactivar-local="${l.id_local}">Reactivar</button>`}
      </div>
    </div>`;
}

export function poblar() { /* nada que poblar en catálogos de otras vistas */ }

export function cargar() {
  const q = norm(consulta.trim());
  const locales = state.locales.filter((l) => !q || norm(l.nombre).includes(q));
  $("#locales-lista").innerHTML = locales.length
    ? locales.map(filaHtml).join("")
    : `<div class="empty">${state.locales.length ? "Sin resultados." : "No hay locales/proveedores. Crea el primero."}</div>`;
  return Promise.resolve();
}

async function crear(evento) {
  evento.preventDefault();
  limpiarError("local-nombre");
  const nombre = $("#local-nombre").value.trim();
  if (!nombre) {
    mostrarError("local-nombre", "Escribe un nombre.");
    $("#local-nombre").focus();
    return;
  }
  const cuerpo = { nombre };
  const limite = valorMonto($("#local-limite"));
  if (limite > 0) cuerpo.limite_gasto = limite;
  try {
    await apiFetch("/locales", { method: "POST", body: cuerpo });
    mostrarToast("Local/proveedor creado.", "success");
    $("#form-local").reset();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

function abrirEdicion(id) {
  const l = state.locales.find((x) => x.id_local === id);
  if (!l) return;
  $("#edit-local-id").value = id;
  $("#edit-local-nombre").value = l.nombre;
  establecerMonto($("#edit-local-limite"), l.limite_gasto);
  limpiarError("edit-local-nombre");
  abrirModal("modal-local");
  $("#edit-local-nombre").focus();
}

function cerrarEdicion() { cerrarModal("modal-local"); }

async function guardar(evento) {
  evento.preventDefault();
  limpiarError("edit-local-nombre");
  const id = Number($("#edit-local-id").value);
  const nombre = $("#edit-local-nombre").value.trim();
  if (!nombre) {
    mostrarError("edit-local-nombre", "Escribe un nombre.");
    $("#edit-local-nombre").focus();
    return;
  }
  const cuerpo = { nombre };
  const limite = valorMonto($("#edit-local-limite"));
  if (limite > 0) cuerpo.limite_gasto = limite;
  else cuerpo.quitar_limite = true;
  try {
    await apiFetch(`/locales/${id}`, { method: "PATCH", body: cuerpo });
    mostrarToast("Local/proveedor actualizado.", "success");
    cerrarEdicion();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export async function desactivar(id) {
  if (!window.confirm("¿Desactivar este local/proveedor? El histórico se conserva.")) return;
  try {
    await apiFetch(`/locales/${id}`, { method: "DELETE" });
    mostrarToast("Local/proveedor desactivado.", "success");
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export async function reactivar(id) {
  try {
    await apiFetch(`/locales/${id}/reactivar`, { method: "POST" });
    mostrarToast("Local/proveedor reactivado.", "success");
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function bind() {
  $("#form-local").addEventListener("submit", crear);
  $("#form-edit-local").addEventListener("submit", guardar);
  $("#btn-cerrar-local").addEventListener("click", cerrarEdicion);
  $("#modal-local").addEventListener("click", (e) => { if (e.target.id === "modal-local") cerrarEdicion(); });
  $("#local-buscar").addEventListener("input", (e) => { consulta = e.target.value; cargar(); });
  $("#locales-lista").addEventListener("click", (e) => {
    const editar = e.target.closest("[data-editar-local]");
    if (editar) return abrirEdicion(Number(editar.dataset.editarLocal));
    const desact = e.target.closest("[data-desactivar-local]");
    if (desact) return desactivar(Number(desact.dataset.desactivarLocal));
    const react = e.target.closest("[data-reactivar-local]");
    if (react) return reactivar(Number(react.dataset.reactivarLocal));
  });
}
