/* Feature: video de ayuda del login ("Olvidé mi contraseña").
   El iframe se crea al abrir y se quita al cerrar, para que el video se detenga. */

import { $ } from "../core/ui.js";

// URL del video (se acepta watch, youtu.be, embed o shorts).
const VIDEO_URL = "https://www.youtube.com/watch?v=xsvZOUnXdWM";

let disparador = null;

/* Extrae el ID de 11 caracteres de las formas habituales de URL de YouTube. */
function idDeVideo(url) {
  const m = String(url).match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/,
  );
  return m ? m[1] : null;
}

function abrir(evento) {
  evento.preventDefault();
  const id = idDeVideo(VIDEO_URL);
  if (!id) {
    console.warn("video-ayuda: VIDEO_URL no es una URL de YouTube válida.");
    return;
  }
  disparador = document.activeElement;

  const marco = document.createElement("iframe");
  marco.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
  marco.title = "Video de ayuda";
  marco.allow = "autoplay; encrypted-media";
  marco.allowFullscreen = true;
  marco.referrerPolicy = "strict-origin-when-cross-origin";
  $("#mv-video").appendChild(marco);

  $("#mv-fondo").classList.remove("hidden");
  $("#mv-cerrar").focus();
}

function cerrar() {
  if ($("#mv-fondo").classList.contains("hidden")) return;
  $("#mv-video").replaceChildren(); // quita el iframe: el video se detiene
  $("#mv-fondo").classList.add("hidden");
  if (disparador && disparador.focus) disparador.focus();
  disparador = null;
}

export function bind() {
  $("#olvide-password").addEventListener("click", abrir);
  $("#mv-cerrar").addEventListener("click", cerrar);
  // Clic fuera del cuadro (sobre el fondo).
  $("#mv-fondo").addEventListener("click", (e) => { if (e.target === e.currentTarget) cerrar(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") cerrar();
    // Foco atrapado: con el modal abierto, Tab se queda en el botón de cerrar.
    if (e.key === "Tab" && !$("#mv-fondo").classList.contains("hidden")) {
      e.preventDefault();
      $("#mv-cerrar").focus();
    }
  });
}
