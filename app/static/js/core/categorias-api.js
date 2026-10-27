/* Llamadas a la API de categorías compartidas por el panel y la pantalla Categorías. */

import { apiFetch } from "./api.js";
import { mostrarToast } from "./ui.js";

export function crearCategoria(nombre, tipo, idPadre = null) {
  const body = { nombre, tipo };
  if (idPadre) body.id_categoria_padre = idPadre;
  return apiFetch("/categorias", { method: "POST", body });
}

export function listarSugeridas() {
  return apiFetch("/categorias/sugeridas");
}

/* Sin ``seleccion`` crea todas las sugeridas que falten. */
export function crearSugeridas(seleccion = null) {
  return apiFetch("/categorias/sugeridas", { method: "POST", body: seleccion ? { seleccion } : {} });
}

/* Ejecuta una acción con estado de carga: deshabilita los botones, cambia el texto
   del principal y muestra el error (si lo hay) en un toast, o lo entrega a ``alError``.
   Devuelve true si salió bien. */
export async function conCarga(botones, principal, textoCarga, accion, alError = null) {
  const textoOriginal = principal ? principal.textContent : "";
  botones.forEach((b) => { b.disabled = true; });
  if (principal) principal.textContent = textoCarga;
  try {
    await accion();
    return true;
  } catch (err) {
    if (alError) alError(err);
    else mostrarToast(err.message, "error");
    return false;
  } finally {
    botones.forEach((b) => { b.disabled = false; });
    if (principal) principal.textContent = textoOriginal;
  }
}
