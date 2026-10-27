/* Modal de edición compartido: diálogo accesible con cuerpo scrolleable,
   banner de error, confirmación de descarte y foco atrapado. Un solo modal a la vez. */

const FOCUSABLES = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';
let abierto = null;
let contador = 0;

function el(tag, clase, props = {}) {
  const nodo = document.createElement(tag);
  if (clase) nodo.className = clase;
  Object.assign(nodo, props);
  return nodo;
}

function visible(nodo) {
  return !nodo.disabled && !nodo.closest("[hidden]") && nodo.getClientRects().length > 0;
}

export function notaBloqueo(texto) {
  const p = el("p", "me-nota");
  p.setAttribute("role", "note");
  const icono = el("span", "me-nota-icono", { textContent: "i" });
  icono.setAttribute("aria-hidden", "true");
  p.append(icono, el("span", "me-nota-texto", { textContent: texto }));
  return p;
}

export function resaltarFila(tr) {
  if (!tr) return;
  tr.classList.remove("me-resaltada");
  void tr.offsetWidth;
  tr.classList.add("me-resaltada");
  setTimeout(() => tr.classList.remove("me-resaltada"), 1500);
}

export function abrirModalEdicion({
  titulo,
  cuerpo,
  abridor,
  textoGuardar = "Guardar cambios",
  tieneCambios = () => false,
  puedeGuardar = () => true,
  onGuardar,
  alCerrar,
}) {
  if (abierto) abierto.cerrar(true);

  const id = `me-${++contador}`;
  const appShell = document.querySelector(".app-shell");

  const fondo = el("div", "me-fondo");
  const dialogo = el("div", "me-dialogo card");
  dialogo.setAttribute("role", "dialog");
  dialogo.setAttribute("aria-modal", "true");
  dialogo.setAttribute("aria-labelledby", `${id}-titulo`);
  dialogo.setAttribute("aria-describedby", `${id}-desc`);

  const cabecera = el("div", "me-cabecera");
  const h2 = el("h2", "me-titulo", { id: `${id}-titulo`, textContent: titulo });
  const btnX = el("button", "me-cerrar", { type: "button", textContent: "×" });
  btnX.setAttribute("aria-label", "Cerrar");
  cabecera.append(h2, btnX);

  const desc = el("div", "me-cuerpo", { id: `${id}-desc` });
  const nota = el("div", "me-nota-slot");
  nota.hidden = true;
  const error = el("div", "me-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  desc.append(nota, cuerpo);

  const confirmar = el("div", "me-confirmar");
  confirmar.hidden = true;
  const confTexto = el("span", "me-confirmar-texto", { textContent: "¿Descartar los cambios?" });
  const btnSeguir = el("button", "btn btn-ghost", { type: "button", textContent: "Seguir editando" });
  const btnDescartar = el("button", "btn btn-danger", { type: "button", textContent: "Descartar" });
  const confAcciones = el("div", "me-acciones");
  confAcciones.append(btnSeguir, btnDescartar);
  confirmar.append(confTexto, confAcciones);

  const pie = el("div", "me-pie");
  const btnCancelar = el("button", "btn btn-ghost", { type: "button", textContent: "Cancelar" });
  const btnGuardar = el("button", "btn btn-primary", { type: "button", textContent: textoGuardar });
  const pieAcciones = el("div", "me-acciones");
  pieAcciones.append(btnCancelar, btnGuardar);
  pie.append(pieAcciones);

  dialogo.append(cabecera, desc, error, confirmar, pie);
  fondo.append(dialogo);

  let cargando = false;
  let cerrado = false;

  function actualizarEstado() {
    btnGuardar.disabled = cargando || !(tieneCambios() && puedeGuardar());
  }

  function mostrarError(msg) {
    error.textContent = msg || "";
    error.hidden = !msg;
  }
  const limpiarError = () => mostrarError("");

  function setNota(contenido) {
    nota.replaceChildren();
    if (contenido instanceof Node) nota.append(contenido);
    else if (contenido) nota.append(notaBloqueo(String(contenido)));
    nota.hidden = !nota.childElementCount;
  }

  function setCargando(valor) {
    cargando = !!valor;
    dialogo.classList.toggle("me-cargando", cargando);
    dialogo.setAttribute("aria-busy", String(cargando));
    btnGuardar.textContent = cargando ? "Guardando…" : textoGuardar;
    for (const c of cuerpo.querySelectorAll("input, select, textarea, button, fieldset")) {
      if (cargando) {
        c.dataset.meDeshabilitado = c.disabled ? "1" : "";
        c.disabled = true;
      } else if ("meDeshabilitado" in c.dataset) {
        c.disabled = c.dataset.meDeshabilitado === "1";
        delete c.dataset.meDeshabilitado;
      }
    }
    btnCancelar.disabled = cargando;
    btnX.disabled = cargando;
    actualizarEstado();
  }

  function cerrar(forzar = false) {
    if (cerrado) return;
    if (!forzar) {
      if (cargando) return;
      if (tieneCambios()) {
        pie.hidden = true;
        confirmar.hidden = false;
        btnSeguir.focus();
        return;
      }
    }
    cerrado = true;
    document.removeEventListener("keydown", alTecla, true);
    fondo.remove();
    if (abierto === api) abierto = null;
    if (appShell) appShell.removeAttribute("inert");
    document.body.classList.remove("modal-abierto");
    if (abridor && abridor.isConnected) abridor.focus();
    if (alCerrar) alCerrar();
  }

  async function guardar() {
    if (cargando || btnGuardar.disabled) return;
    limpiarError();
    setCargando(true);
    try {
      await onGuardar();
      cerrar(true);
    } catch (err) {
      mostrarError(err && err.message ? err.message : "No se pudieron guardar los cambios.");
      setCargando(false);
    } finally {
      if (!cerrado) setCargando(false);
    }
  }

  function seguirEditando() {
    confirmar.hidden = true;
    pie.hidden = false;
    primerCampo().focus();
  }

  function primerCampo() {
    const campos = [...cuerpo.querySelectorAll("input, select, textarea")].filter(
      (c) => c.type !== "hidden" && visible(c) && !c.readOnly
    );
    return campos[0] || btnX;
  }

  function alTecla(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!confirmar.hidden) seguirEditando();
      else cerrar();
      return;
    }
    if (e.key !== "Tab") return;
    const lista = [...dialogo.querySelectorAll(FOCUSABLES)].filter(visible);
    if (!lista.length) { e.preventDefault(); return; }
    const primero = lista[0];
    const ultimo = lista[lista.length - 1];
    if (!dialogo.contains(document.activeElement)) {
      e.preventDefault();
      primero.focus();
    } else if (e.shiftKey && document.activeElement === primero) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primero.focus();
    }
  }

  // Enter en un campo envía el formulario del cuerpo una sola vez.
  cuerpo.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || ["button", "submit", "checkbox", "radio"].includes(t.type)) return;
    e.preventDefault();
    guardar();
  });
  fondo.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopPropagation();
    guardar();
  }, true);

  fondo.addEventListener("mousedown", (e) => { if (e.target === fondo) cerrar(); });
  btnX.addEventListener("click", () => cerrar());
  btnCancelar.addEventListener("click", () => cerrar());
  btnGuardar.addEventListener("click", guardar);
  btnSeguir.addEventListener("click", seguirEditando);
  btnDescartar.addEventListener("click", () => cerrar(true));
  document.addEventListener("keydown", alTecla, true);

  document.body.append(fondo);
  document.body.classList.add("modal-abierto");
  if (appShell) appShell.setAttribute("inert", "");
  actualizarEstado();
  primerCampo().focus();

  const api = { el: dialogo, cerrar, actualizarEstado, mostrarError, limpiarError, setCargando, setNota };
  abierto = api;
  return api;
}
