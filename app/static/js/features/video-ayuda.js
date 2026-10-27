/* Feature: video de ayuda del login ("Olvidé mi contraseña").
   El <video> se crea al hacer clic y se quita del DOM al cerrar. */

import { $ } from "../core/ui.js";

const VIDEO_SRC = "/static/video/olvide-contrasena.mp4";

let disparador = null;
let video = null;

const estaAbierto = () => !$("#mv-fondo").classList.contains("hidden");

function abrir(evento) {
  evento.preventDefault();
  disparador = document.activeElement;

  video = document.createElement("video");
  video.src = VIDEO_SRC;
  video.controls = true;
  video.playsInline = true;
  video.preload = "none";
  video.volume = 0.5;
  video.setAttribute("aria-label", "Video de ayuda");
  $("#mv-video").appendChild(video);

  $("#mv-fondo").classList.remove("hidden");
  $("#mv-cerrar").focus();

  // play() dentro del clic. Si la política de autoplay lo rechaza (con sonido),
  // los controles ya están visibles y el usuario lo inicia a mano.
  const intento = video.play();
  if (intento && intento.catch) intento.catch(() => {});
}

function cerrar() {
  if (!estaAbierto()) return;
  if (video) {
    video.pause();
    video.currentTime = 0;
    video.remove();
    video = null;
  }
  $("#mv-fondo").classList.add("hidden");
  if (disparador && disparador.focus) disparador.focus();
  disparador = null;
}

/* Foco atrapado: Tab alterna entre el botón de cerrar y el video. */
function atraparTab(e) {
  const orden = [$("#mv-cerrar"), video].filter(Boolean);
  const i = orden.indexOf(document.activeElement);
  const siguiente = (i + (e.shiftKey ? -1 : 1) + orden.length) % orden.length;
  e.preventDefault();
  orden[siguiente].focus();
}

export function bind() {
  $("#olvide-password").addEventListener("click", abrir);
  $("#mv-cerrar").addEventListener("click", cerrar);
  // Clic fuera del cuadro (sobre el fondo).
  $("#mv-fondo").addEventListener("click", (e) => { if (e.target === e.currentTarget) cerrar(); });
  document.addEventListener("keydown", (e) => {
    if (!estaAbierto()) return;
    if (e.key === "Escape") cerrar();
    else if (e.key === "Tab") atraparTab(e);
  });
}
