/* Utilidades de interfaz: selectores, toasts y modales. */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* duracion en ms; 0 = queda fijo hasta que se hace clic sobre él (errores graves). */
export function mostrarToast(mensaje, tipo = "info", duracion = 3600) {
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
  const cerrar = () => {
    el.style.opacity = "0";
    el.style.transition = "opacity .3s";
    setTimeout(() => el.remove(), 320);
  };
  if (duracion > 0) setTimeout(cerrar, duracion);
  else { el.style.cursor = "pointer"; el.title = "Clic para cerrar"; el.addEventListener("click", cerrar); }
}

export function abrirModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove("hidden");
}
export function cerrarModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add("hidden");
}
