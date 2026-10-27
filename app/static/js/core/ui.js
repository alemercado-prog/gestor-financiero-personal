/* Utilidades de interfaz: selectores, toasts y modales. */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function mostrarToast(mensaje, tipo = "info") {
  let cont = document.getElementById("toast-container");
  if (!cont) {
    cont = document.createElement("div");
    cont.id = "toast-container";
    cont.className = "toast-container";
    document.body.appendChild(cont);
  }
  const el = document.createElement("div");
  el.className = "toast " + tipo;
  el.textContent = mensaje;
  cont.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity .3s";
    setTimeout(() => el.remove(), 320);
  }, 3600);
}

export function abrirModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove("hidden");
}
export function cerrarModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add("hidden");
}
