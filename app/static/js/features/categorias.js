/* Feature: Categorías jerárquicas. */

import { apiFetch } from "../core/api.js";
import { $, abrirModal, cerrarModal, mostrarToast } from "../core/ui.js";
import { escaparHtml } from "../core/format.js";
import { state, flattenCategorias, buscarCategoria, recargarCatalogos } from "../store.js";

export function poblar() {
  renderPadre("#cat-tipo", "#cat-padre");
}

function renderPadre(selTipo, selPadre, excluir = null) {
  const tipo = $(selTipo).value;
  const planas = flattenCategorias(state.categorias).filter((c) => c.tipo === tipo && c.id !== excluir);
  $(selPadre).innerHTML = '<option value="">(Sin padre / principal)</option>' +
    planas.map((c) => `<option value="${c.id}">${"&nbsp;&nbsp;&nbsp;".repeat(c.depth)}${escaparHtml(c.nombre)}</option>`).join("");
}

export async function cargar() {
  const planas = flattenCategorias(state.categorias);
  $("#categorias-arbol").innerHTML = planas.length
    ? planas.map((c) => `
      <div class="account-card" style="padding:10px 12px;margin-left:${c.depth * 18}px">
        <div class="account-top">
          <div class="inline">
            <span class="badge ${c.tipo === "ingreso" ? "badge-success" : "badge-danger"}">${escaparHtml(c.tipo)}</span>
            <strong>${escaparHtml(c.nombre)}</strong>
          </div>
          <button class="btn btn-sm btn-ghost" data-editar-categoria="${c.id}">Editar</button>
        </div>
      </div>`).join("")
    : `<div class="empty">Sin categorías. Crea la primera.</div>`;
}

async function crear(evento) {
  evento.preventDefault();
  const cuerpo = { nombre: $("#cat-nombre").value.trim(), tipo: $("#cat-tipo").value };
  if ($("#cat-padre").value) cuerpo.id_categoria_padre = Number($("#cat-padre").value);
  try {
    await apiFetch("/categorias", { method: "POST", body: cuerpo });
    mostrarToast("Categoría creada.", "success");
    $("#cat-nombre").value = "";
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function abrirEdicion(id) {
  const plano = flattenCategorias(state.categorias).find((x) => x.id === id);
  if (!plano) return;
  $("#edit-cat-id").value = id;
  $("#edit-cat-nombre").value = plano.nombre;
  $("#edit-cat-tipo").value = plano.tipo;
  renderPadre("#edit-cat-tipo", "#edit-cat-padre", id);
  const nodo = buscarCategoria(state.categorias, id);
  if (nodo && nodo.id_categoria_padre) $("#edit-cat-padre").value = nodo.id_categoria_padre;
  abrirModal("modal-categoria");
}

function cerrarEdicion() { cerrarModal("modal-categoria"); }

async function guardar(evento) {
  evento.preventDefault();
  const id = Number($("#edit-cat-id").value);
  const cuerpo = { nombre: $("#edit-cat-nombre").value.trim(), tipo: $("#edit-cat-tipo").value };
  const padre = $("#edit-cat-padre").value;
  if (padre) cuerpo.id_categoria_padre = Number(padre);
  else cuerpo.quitar_padre = true;
  try {
    await apiFetch(`/categorias/${id}`, { method: "PATCH", body: cuerpo });
    mostrarToast("Categoría actualizada.", "success");
    cerrarEdicion();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function bind() {
  $("#form-categoria").addEventListener("submit", crear);
  $("#cat-tipo").addEventListener("change", () => renderPadre("#cat-tipo", "#cat-padre"));
  $("#edit-cat-tipo").addEventListener("change", () => renderPadre("#edit-cat-tipo", "#edit-cat-padre", Number($("#edit-cat-id").value)));
  $("#form-edit-categoria").addEventListener("submit", guardar);
  $("#btn-cerrar-categoria").addEventListener("click", cerrarEdicion);
  $("#modal-categoria").addEventListener("click", (e) => { if (e.target.id === "modal-categoria") cerrarEdicion(); });
}
