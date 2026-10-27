/* Feature: Categorías jerárquicas (árbol compacto) y categorías sugeridas. */

import { apiFetch } from "../core/api.js";
import { $, abrirModal, cerrarModal, mostrarToast } from "../core/ui.js";
import { escaparHtml } from "../core/format.js";
import { conCarga, crearCategoria, crearSugeridas, listarSugeridas } from "../core/categorias-api.js";
import { state, flattenCategorias, buscarCategoria, recargarCatalogos } from "../store.js";

/* ------------------------- Estado de la pantalla ------------------------- */
// El estado abierto/cerrado y la pestaña se recuerdan durante la sesión del navegador.
const SS_CERRADOS = "arb-cerrados";
const SS_TIPO = "arb-tipo";

function leerSesion(clave, defecto) {
  try {
    const v = sessionStorage.getItem(clave);
    return v === null ? defecto : JSON.parse(v);
  } catch (_) { return defecto; }
}
function guardarSesion(clave, valor) {
  try { sessionStorage.setItem(clave, JSON.stringify(valor)); } catch (_) { /* noop */ }
}

const cerrados = new Set(leerSesion(SS_CERRADOS, []));
let tipoActivo = leerSesion(SS_TIPO, "gasto") === "ingreso" ? "ingreso" : "gasto";
let consulta = "";
let agregandoEn = null; // id del padre que tiene el input inline abierto
let valorAgregar = "";
let errorAgregar = "";

let sugeridas = null; // set por defecto (se pide una vez a la API)
let errorSugeridas = null;

const TIPOS = { gasto: "gastos", ingreso: "ingresos" };

export function poblar() {
  renderPadre("#cat-tipo", "#cat-padre");
  // Las categorías pudieron cambiar por cualquier camino: se recalculan las sugeridas.
  if (sugeridas) renderSugeridas();
}

/* Tipo elegido: el modal de categoría usa un grupo de radios; el formulario lateral, un select. */
function valorTipo(selector) {
  const elemento = $(selector);
  const marcado = elemento.querySelector('input[type="radio"]:checked');
  return marcado ? marcado.value : elemento.value;
}

function fijarTipo(tipo) {
  $(`#edit-cat-tipo input[value="${tipo}"]`).checked = true;
}

function renderPadre(selTipo, selPadre, excluir = null) {
  const tipo = valorTipo(selTipo);
  const planas = flattenCategorias(state.categorias).filter((c) => c.tipo === tipo && c.id !== excluir);
  $(selPadre).innerHTML = '<option value="">(Sin padre / principal)</option>' +
    planas.map((c) => `<option value="${c.id}">${"&nbsp;&nbsp;&nbsp;".repeat(c.depth)}${escaparHtml(c.nombre)}</option>`).join("");
}

/* --------------------------- Utilidades de texto -------------------------- */
// Búsqueda sin distinguir mayúsculas ni tildes ("alimentacion" encuentra "Alimentación").
const norm = (s) => String(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const ordenar = (nodos) => [...nodos].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

function resaltar(texto, q) {
  if (!q) return escaparHtml(texto);
  const base = norm(texto);
  const i = base.indexOf(q);
  if (i < 0 || base.length !== texto.length) return escaparHtml(texto);
  return escaparHtml(texto.slice(0, i))
    + `<mark class="arb-hit">${escaparHtml(texto.slice(i, i + q.length))}</mark>`
    + escaparHtml(texto.slice(i + q.length));
}

function icono(nombre) {
  return `<i data-lucide="${nombre}" aria-hidden="true"></i>`;
}
function pintarIconos() {
  if (window.lucide) window.lucide.createIcons();
}

/* ------------------------------- Árbol ------------------------------------ */
/* Vista filtrada de un nodo. Sin búsqueda se ve todo; con búsqueda se ve lo que coincide,
   sus ancestros (para mantener la ruta) y lo que cuelga de un nodo que coincide. */
function vista(nodo, q, bajoCoincidencia = false) {
  const coincide = !q || norm(nodo.nombre).includes(q);
  const hijos = ordenar(nodo.subcategorias).map((h) => vista(h, q, bajoCoincidencia || (!!q && coincide))).filter(Boolean);
  if (q && !coincide && !bajoCoincidencia && !hijos.length) return null;
  return { nodo, coincide, hijos };
}

function contarCoincidencias(vistas) {
  return vistas.reduce((n, v) => n + (v.coincide ? 1 : 0) + contarCoincidencias(v.hijos), 0);
}

function formularioInline(padre) {
  return `
    <li class="arb-nuevo">
      <form class="arb-nuevo-form" data-padre="${padre.id_categoria}" autocomplete="off">
        <label class="visually-hidden" for="arb-nuevo-nombre">Nombre de la subcategoría de ${escaparHtml(padre.nombre)}</label>
        <input id="arb-nuevo-nombre" maxlength="50" placeholder="Nombre de la subcategoría" value="${escaparHtml(valorAgregar)}" required>
        <button type="submit" class="btn btn-sm btn-primary">Agregar</button>
        <button type="button" class="btn btn-sm btn-ghost" data-arb-cancelar>Cancelar</button>
        <span class="arb-error" role="alert">${escaparHtml(errorAgregar)}</span>
      </form>
    </li>`;
}

function nodoHtml(v, q, esRaiz) {
  const n = v.nodo;
  const id = n.id_categoria;
  const cantidad = n.subcategorias.length;
  const abierto = q ? true : !cerrados.has(id);
  const agregando = agregandoEn === id;
  const nombre = escaparHtml(n.nombre);

  const chevron = cantidad
    ? `<button type="button" class="arb-chev" data-arb-toggle="${id}" aria-expanded="${abierto}"
         aria-controls="arb-h-${id}" aria-label="${abierto ? "Colapsar" : "Expandir"} ${nombre}">${icono("chevron-right")}</button>`
    : `<span class="arb-chev-vacio" aria-hidden="true"></span>`;
  const contador = cantidad
    ? `<span class="arb-cuenta" title="${cantidad} ${cantidad === 1 ? "subcategoría" : "subcategorías"}">${cantidad}<span class="visually-hidden"> ${cantidad === 1 ? "subcategoría" : "subcategorías"}</span></span>`
    : "";
  const hijos = (cantidad || agregando)
    ? `<ul class="arb-hijos" id="arb-h-${id}" ${abierto || agregando ? "" : "hidden"}>
         ${agregando ? formularioInline(n) : ""}${v.hijos.map((h) => nodoHtml(h, q, false)).join("")}
       </ul>`
    : "";

  return `
    <li class="${esRaiz ? "arb-raiz" : "arb-sub"}">
      <div class="arb-fila">
        ${chevron}
        <span class="arb-nombre">${resaltar(n.nombre, q)}</span>
        ${contador}
        <span class="arb-acciones">
          <button type="button" class="arb-accion" data-arb-agregar="${id}" aria-label="Agregar subcategoría a ${nombre}" title="Agregar subcategoría">${icono("plus")}</button>
          <button type="button" class="arb-accion" data-editar-categoria="${id}" aria-label="Editar ${nombre}" title="Editar">${icono("pencil")}</button>
        </span>
      </div>
      ${hijos}
    </li>`;
}

function mensajeVacio(total, q, vistasActivas, vistasOtro) {
  if (!total) return `<div class="empty">Sin categorías. Crea la primera o agrega las sugeridas.</div>`;
  if (q) {
    const otras = contarCoincidencias(vistasOtro);
    const pista = otras ? ` Hay ${otras} en ${TIPOS[tipoActivo === "gasto" ? "ingreso" : "gasto"]}.` : "";
    return `<div class="empty">Sin resultados para «${escaparHtml(consulta.trim())}» en ${TIPOS[tipoActivo]}.${pista}</div>`;
  }
  return vistasActivas.length
    ? ""
    : `<div class="empty">Sin categorías de ${tipoActivo}. Agrega una o usa las sugeridas.</div>`;
}

function renderArbol() {
  const q = norm(consulta.trim());
  const raices = (tipo) => ordenar(state.categorias.filter((c) => c.tipo === tipo));
  const vistas = {
    gasto: raices("gasto").map((n) => vista(n, q)).filter(Boolean),
    ingreso: raices("ingreso").map((n) => vista(n, q)).filter(Boolean),
  };
  const total = flattenCategorias(state.categorias).length;

  for (const tipo of Object.keys(vistas)) {
    $(`#n-${tipo}`).textContent = contarCoincidencias(vistas[tipo]);
    const tab = $(`#tab-${tipo}`);
    tab.setAttribute("aria-selected", String(tipo === tipoActivo));
    tab.tabIndex = tipo === tipoActivo ? 0 : -1;
  }
  $("#categorias-arbol").setAttribute("aria-labelledby", `tab-${tipoActivo}`);

  const activas = vistas[tipoActivo];
  const otro = vistas[tipoActivo === "gasto" ? "ingreso" : "gasto"];
  $("#categorias-arbol").innerHTML = activas.length
    ? `<ul class="arb-lista">${activas.map((v) => nodoHtml(v, q, true)).join("")}</ul>`
    : mensajeVacio(total, q, activas, otro);

  // Si algún nodo tiene hijos, su raíz también (por eso alcanza con mirar las raíces).
  const hayPadres = state.categorias.some((c) => c.subcategorias.length);
  $("#btn-arb-expandir").disabled = !hayPadres;
  $("#btn-arb-colapsar").disabled = !hayPadres;
  $("#categorias-sugeridas").classList.toggle("destacada", !total);
  pintarIconos();
}

export async function cargar() {
  renderArbol();
  if (!sugeridas) renderSugeridas();
  await asegurarSugeridas();
  renderSugeridas();
}

/* ------------------------- Interacciones del árbol ------------------------ */
function guardarCerrados() {
  guardarSesion(SS_CERRADOS, [...cerrados]);
}

function alternar(id) {
  if (cerrados.has(id)) cerrados.delete(id);
  else cerrados.add(id);
  guardarCerrados();
  renderArbol();
  const chev = document.querySelector(`[data-arb-toggle="${id}"]`);
  if (chev) chev.focus();
}

function expandirTodo() {
  cerrados.clear();
  guardarCerrados();
  renderArbol();
}

function colapsarTodo() {
  flattenCategorias(state.categorias).forEach((c) => {
    const nodo = buscarCategoria(state.categorias, c.id);
    if (nodo && nodo.subcategorias.length) cerrados.add(c.id);
  });
  agregandoEn = null;
  guardarCerrados();
  renderArbol();
}

function elegirTipo(tipo, enfocar = false) {
  tipoActivo = tipo;
  guardarSesion(SS_TIPO, tipo);
  agregandoEn = null;
  renderArbol();
  if (enfocar) $(`#tab-${tipo}`).focus();
}

function abrirAgregar(id) {
  agregandoEn = id;
  valorAgregar = "";
  errorAgregar = "";
  cerrados.delete(id);
  guardarCerrados();
  renderArbol();
  const input = $("#arb-nuevo-nombre");
  if (input) input.focus();
}

function cerrarAgregar() {
  const id = agregandoEn;
  agregandoEn = null;
  valorAgregar = "";
  errorAgregar = "";
  renderArbol();
  const boton = document.querySelector(`[data-arb-agregar="${id}"]`);
  if (boton) boton.focus();
}

async function enviarSubcategoria(form) {
  const idPadre = Number(form.dataset.padre);
  const padre = buscarCategoria(state.categorias, idPadre);
  const input = form.querySelector("input");
  const nombre = input.value.trim();
  valorAgregar = input.value;
  if (!padre) { errorAgregar = "La categoría ya no existe."; renderArbol(); return; }
  if (!nombre) {
    errorAgregar = "Escribe un nombre para la subcategoría.";
    renderArbol();
    $("#arb-nuevo-nombre").focus();
    return;
  }

  const controles = [...form.querySelectorAll("input, button")];
  const enviar = form.querySelector('button[type="submit"]');
  const ok = await conCarga(controles, enviar, "Agregando…", async () => {
    await crearCategoria(nombre, padre.tipo, idPadre);
    agregandoEn = null;
    valorAgregar = "";
    errorAgregar = "";
    cerrados.delete(idPadre);
    guardarCerrados();
    await recargarCatalogos();
    await cargar();
    mostrarToast("Subcategoría creada.", "success");
  }, (err) => { errorAgregar = err.message; });

  if (!ok) {
    renderArbol();
    const campo = $("#arb-nuevo-nombre");
    if (campo) campo.focus();
  }
}

function bindArbol() {
  const contenedor = $("#categorias-arbol");
  contenedor.addEventListener("click", (e) => {
    const toggle = e.target.closest("[data-arb-toggle]");
    if (toggle) return alternar(Number(toggle.dataset.arbToggle));
    const agregar = e.target.closest("[data-arb-agregar]");
    if (agregar) return abrirAgregar(Number(agregar.dataset.arbAgregar));
    if (e.target.closest("[data-arb-cancelar]")) return cerrarAgregar();
  });
  contenedor.addEventListener("submit", (e) => {
    const form = e.target.closest(".arb-nuevo-form");
    if (!form) return;
    e.preventDefault();
    enviarSubcategoria(form);
  });
  contenedor.addEventListener("input", (e) => {
    if (e.target.id === "arb-nuevo-nombre") valorAgregar = e.target.value;
  });
  contenedor.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && e.target.closest(".arb-nuevo-form")) {
      e.preventDefault();
      cerrarAgregar();
    }
  });

  $("#arb-tabs").addEventListener("click", (e) => {
    const tab = e.target.closest("[data-arb-tipo]");
    if (tab) elegirTipo(tab.dataset.arbTipo);
  });
  $("#arb-tabs").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    elegirTipo(tipoActivo === "gasto" ? "ingreso" : "gasto", true);
  });

  const buscador = $("#arb-buscar");
  buscador.addEventListener("input", () => {
    consulta = buscador.value;
    agregandoEn = null;
    renderArbol();
  });
  buscador.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && buscador.value) {
      buscador.value = "";
      consulta = "";
      renderArbol();
    }
  });

  $("#btn-arb-expandir").addEventListener("click", expandirTodo);
  $("#btn-arb-colapsar").addEventListener("click", colapsarTodo);
}

/* ----------------------------- Sugeridas --------------------------------- */
// Una categoría "ya existe" si coincide en nombre, tipo y padre (sin distinguir mayúsculas).
const clave = (nombre, tipo, padre = null) =>
  `${String(nombre).trim().toLowerCase()}|${tipo}|${padre ? String(padre).trim().toLowerCase() : ""}`;

function clavesExistentes() {
  const claves = new Set();
  const recorrer = (nodos, padre) => nodos.forEach((n) => {
    claves.add(clave(n.nombre, n.tipo, padre));
    recorrer(n.subcategorias, n.nombre);
  });
  recorrer(state.categorias, null);
  return claves;
}

async function asegurarSugeridas() {
  if (sugeridas) return;
  try {
    sugeridas = await listarSugeridas();
    errorSugeridas = null;
  } catch (err) {
    errorSugeridas = err.message;
  }
}

function chipHtml({ nombre, tipo, padre = null }) {
  const etiqueta = padre
    ? `<span class="sug-padre">${escaparHtml(padre)} ›</span> ${escaparHtml(nombre)}`
    : escaparHtml(nombre);
  return `<button type="button" class="sug-chip"
      data-sug-nombre="${escaparHtml(nombre)}" data-sug-tipo="${tipo}"
      aria-label="Agregar ${escaparHtml(nombre)}${padre ? ` en ${escaparHtml(padre)}` : ""}">
      ${icono("plus")}<span>${etiqueta}</span></button>`;
}

/* Solo se muestran las sugeridas que faltan; sin ninguna, la sección entera se oculta. */
function renderSugeridas() {
  const seccion = $("#categorias-sugeridas");
  const lista = $("#sug-lista");

  if (errorSugeridas) {
    seccion.classList.remove("hidden");
    $("#btn-sug-todas").disabled = true;
    lista.innerHTML = `
      <p class="sug-error">${escaparHtml(errorSugeridas)}</p>
      <button type="button" class="btn btn-sm btn-ghost" id="btn-sug-reintentar">Reintentar</button>`;
    return;
  }
  if (!sugeridas) {
    seccion.classList.remove("hidden");
    lista.innerHTML = `<p class="sug-ayuda">Cargando…</p>`;
    return;
  }

  const tengo = clavesExistentes();
  let faltan = 0;
  const grupos = ["gasto", "ingreso"].map((tipo) => {
    const chips = [];
    for (const raiz of sugeridas.filter((x) => x.tipo === tipo)) {
      chips.push({ nombre: raiz.nombre, tipo, padre: null });
      raiz.subcategorias.forEach((h) => chips.push({ nombre: h, tipo, padre: raiz.nombre }));
    }
    const pendientes = chips.filter((c) => !tengo.has(clave(c.nombre, c.tipo, c.padre)));
    faltan += pendientes.length;
    if (!pendientes.length) return ""; // grupo completo: se oculta también su rótulo
    return `
      <div class="sug-grupo">
        <div class="sug-tipo">${tipo === "gasto" ? "Gastos" : "Ingresos"}</div>
        <div class="sug-chips">${pendientes.map(chipHtml).join("")}</div>
      </div>`;
  });

  seccion.classList.toggle("hidden", faltan === 0);
  $("#btn-sug-todas").disabled = false;
  lista.innerHTML = grupos.join("");
  pintarIconos();
}

function mensajeCreadas(creadas) {
  if (creadas === 0) return "Ya tenías esas categorías.";
  return creadas === 1 ? "Categoría creada." : `${creadas} categorías creadas.`;
}

async function agregarSugeridas(seleccion, botones, principal, textoCarga) {
  const ok = await conCarga(botones, principal, textoCarga, async () => {
    const r = await crearSugeridas(seleccion);
    await recargarCatalogos();
    await cargar();
    mostrarToast(mensajeCreadas(r.creadas), "success");
  });
  if (!ok) renderSugeridas();
}

async function clicChip(chip) {
  chip.classList.add("cargando");
  await agregarSugeridas(
    [{ nombre: chip.dataset.sugNombre, tipo: chip.dataset.sugTipo }],
    [chip], null, "",
  );
}

function bindSugeridas() {
  $("#btn-sug-todas").addEventListener("click", () => {
    const boton = $("#btn-sug-todas");
    agregarSugeridas(null, [boton], boton, "Agregando…");
  });
  $("#categorias-sugeridas").addEventListener("click", async (e) => {
    const chip = e.target.closest(".sug-chip");
    if (chip && !chip.disabled) return clicChip(chip);
    if (e.target.closest("#btn-sug-reintentar")) {
      errorSugeridas = null;
      renderSugeridas();
      await asegurarSugeridas();
      renderSugeridas();
    }
  });
}

/* ------------------------------ Alta manual ------------------------------ */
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

/* ------------------------------- Edición --------------------------------- */
// El mismo modal sirve para editar y para crear (desde el "+" de Gasto rápido).
let creacion = null; // { volverA, alCrear } mientras el modal está en modo crear

function configurarModal(crear) {
  $("#modal-cat-titulo").textContent = crear ? "Nueva categoría" : "Editar categoría";
  $("#btn-guardar-categoria").textContent = crear ? "Crear categoría" : "Guardar cambios";
}

/* Abre el modal en modo crear. ``volverA`` recibe el foco al cerrar; ``alCrear(categoria)`` se
   ejecuta cuando la creación termina bien y el catálogo ya se recargó. */
export function abrirCreacion({ volverA = null, alCrear = null } = {}) {
  creacion = { volverA, alCrear };
  configurarModal(true);
  $("#edit-cat-id").value = "";
  $("#edit-cat-nombre").value = "";
  fijarTipo("gasto");
  renderPadre("#edit-cat-tipo", "#edit-cat-padre");
  abrirModal("modal-categoria");
  $("#edit-cat-nombre").focus();
}

export function abrirEdicion(id) {
  const plano = flattenCategorias(state.categorias).find((x) => x.id === id);
  if (!plano) return;
  creacion = null;
  configurarModal(false);
  $("#edit-cat-id").value = id;
  $("#edit-cat-nombre").value = plano.nombre;
  fijarTipo(plano.tipo);
  renderPadre("#edit-cat-tipo", "#edit-cat-padre", id);
  const nodo = buscarCategoria(state.categorias, id);
  if (nodo && nodo.id_categoria_padre) $("#edit-cat-padre").value = nodo.id_categoria_padre;
  abrirModal("modal-categoria");
}

function cerrarEdicion() {
  cerrarModal("modal-categoria");
  if (creacion && creacion.volverA) creacion.volverA.focus();
  creacion = null;
}

async function crearDesdeModal(cuerpo, padre) {
  const alCrear = creacion && creacion.alCrear;
  const boton = $("#btn-guardar-categoria");
  await conCarga([boton], boton, "Creando…", async () => {
    const nueva = await crearCategoria(cuerpo.nombre, cuerpo.tipo, padre ? Number(padre) : null);
    await recargarCatalogos();
    cerrarEdicion();
    if (alCrear) alCrear(nueva);
    await cargar();
    mostrarToast("Categoría creada.", "success");
  });
}

async function guardar(evento) {
  evento.preventDefault();
  const id = Number($("#edit-cat-id").value);
  const cuerpo = { nombre: $("#edit-cat-nombre").value.trim(), tipo: valorTipo("#edit-cat-tipo") };
  const padre = $("#edit-cat-padre").value;
  if (!id) return crearDesdeModal(cuerpo, padre);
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
  bindArbol();
  bindSugeridas();
}
