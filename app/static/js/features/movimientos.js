/* Feature: Movimientos (formulario de registro + histórico con filtros). */

import { apiFetch } from "../core/api.js";
import { $, $$, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFechaHora, numero } from "../core/format.js";
import { CLASE_ESTADO } from "../core/constants.js";
import { valorMonto } from "../core/money.js";
import { resaltarFila } from "../core/modal-edicion.js";
import { editarMovimiento } from "./movimientos-edicion.js";
import {
  state, opcionesCuentas, opcionesCategorias, opcionesFrecuencias, opcionesTipos, opcionesLocales,
  nombreCuenta, simboloDeCuenta, recargarCatalogos,
} from "../store.js";

const PAGINA = 50;
const ESPERA_FILTROS_MS = 250;

/* ------------------------------ Utilidades ------------------------------- */
const pad = (n) => String(n).padStart(2, "0");
const fechaIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ahoraLocal = () => {
  const d = new Date();
  return `${fechaIso(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const centavos = (n) => Math.round(n * 100);
const etiquetaTipo = (nombre) => nombre.charAt(0).toUpperCase() + nombre.slice(1);
const etiquetaEstado = (estado) => etiquetaTipo(String(estado || "—").replace("_", " "));

function pintarIconos() {
  if (window.lucide) window.lucide.createIcons();
}

function debounce(fn, ms) {
  let id = null;
  return (...args) => { clearTimeout(id); id = setTimeout(() => fn(...args), ms); };
}

/* Conserva el valor de un select (si la opción sigue existiendo) al regenerar sus opciones. */
function renovarOpciones(selector, html) {
  const select = $(selector);
  const previo = select.value;
  select.innerHTML = html;
  if (previo && select.querySelector(`option[value="${previo}"]`)) select.value = previo;
}

/* ============================== Rango de fechas =========================== */
const RANGOS = {
  hoy: { texto: "hoy" },
  "7d": { texto: "en los últimos 7 días" },
  "30d": { texto: "en los últimos 30 días" },
  mes: { texto: "este mes" },
  todo: { texto: "" },
};

function calcularRango(clave) {
  const hoy = new Date();
  const fin = fechaIso(hoy);
  const atras = (dias) => { const d = new Date(); d.setDate(d.getDate() - dias); return fechaIso(d); };
  switch (clave) {
    case "hoy": return [fin, fin];
    case "7d": return [atras(6), fin]; // de hace 6 días hasta hoy, inclusive
    case "30d": return [atras(29), fin];
    case "mes": return [fechaIso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), fin];
    default: return ["", ""];
  }
}

let rangoActivo = "7d"; // null cuando el usuario edita las fechas a mano
let incluirSub = false; // el filtro de categoría incluye sus subcategorías (viene de un enlace de Reportes)

function marcarChipsRango() {
  $$(".rango-chip").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.rango === rangoActivo)));
}

function aplicarRango(clave) {
  rangoActivo = clave;
  const [desde, hasta] = calcularRango(clave);
  $("#filtro-desde").value = desde;
  $("#filtro-hasta").value = hasta;
  marcarChipsRango();
}

/* ================================ Formulario ============================== */
let enviando = false;
let bloqueadoPorAviso = false;

const tipoSeleccionado = () => {
  const radio = document.querySelector("#mov-tipo input:checked");
  return radio ? state.tipos.find((t) => t.id_tipo_movimiento === Number(radio.value)) : null;
};
const cuentaPorId = (id) => state.cuentas.find((c) => c.id_cuenta === Number(id));
const esTarjeta = (id) => { const c = cuentaPorId(id); return !!c && c.tipo_cuenta === "credito"; };
const dividiendo = () => $("#mov-dividir").checked;
const filasDivision = () => $$("#detalles-container .split-row");
const totalIngresado = () => valorMonto($("#mov-monto"));
const asignado = () => filasDivision().reduce((a, r) => a + valorMonto(r.querySelector(".detalle-monto")), 0);
const cuentasElegidas = () => (dividiendo()
  ? filasDivision().map((r) => r.querySelector(".detalle-cuenta").value)
  : [$("#mov-cuenta").value]).filter(Boolean);

/* ---- Tipo de movimiento: control segmentado (−, +, otros) ---- */
const SEGMENTO = { "-1": ["seg-gasto", "minus"], "1": ["seg-ingreso", "plus"], "0": ["seg-neutro", "arrow-left-right"] };

function renderTipos() {
  const actual = tipoSeleccionado();
  const defecto = state.tipos.find((t) => t.nombre === "gasto") || state.tipos[0];
  const elegido = actual ? actual.id_tipo_movimiento : defecto && defecto.id_tipo_movimiento;
  // Gasto primero, luego ingreso y después los demás tipos.
  const orden = (t) => (t.factor_multiplicador < 0 ? 0 : t.factor_multiplicador > 0 ? 1 : 2);
  const tipos = [...state.tipos].sort((a, b) => orden(a) - orden(b) || a.id_tipo_movimiento - b.id_tipo_movimiento);
  $("#mov-tipo").innerHTML = tipos.map((t) => {
    const [clase, icono] = SEGMENTO[String(Math.sign(t.factor_multiplicador))] || SEGMENTO["0"];
    return `<label class="seg-opcion ${clase}">
      <input type="radio" name="mov-tipo" value="${t.id_tipo_movimiento}" ${t.id_tipo_movimiento === elegido ? "checked" : ""}>
      <span class="seg-cara"><i data-lucide="${icono}" aria-hidden="true"></i>${escaparHtml(etiquetaTipo(t.nombre))}</span>
    </label>`;
  }).join("");
  pintarIconos();
}

function renderCategorias() {
  const tipo = tipoSeleccionado();
  renovarOpciones("#mov-categoria", opcionesCategorias(tipo ? tipo.nombre : ""));
}

function esGasto() {
  const tipo = tipoSeleccionado();
  return !!tipo && tipo.factor_multiplicador < 0;
}

/* ---- Avisos: sin categorías / sin cuentas / transferencias ---- */
function renderAviso() {
  const tipo = tipoSeleccionado();
  const esTransferencia = !!tipo && tipo.factor_multiplicador === 0;
  const sinCuentas = !state.cuentas.some((c) => c.activa);
  const sinCategorias = !!tipo && !esTransferencia && $("#mov-categoria").options.length <= 1;
  const items = [];
  if (sinCategorias) items.push([`Aún no tienes categorías de ${tipo.nombre}.`, "categorias", "Ir a Categorías"]);
  if (sinCuentas) items.push(["Aún no tienes cuentas activas.", "cuentas", "Ir a Cuentas"]);

  const aviso = $("#mov-aviso");
  aviso.classList.toggle("hidden", !items.length);
  aviso.innerHTML = items.map(([texto, vista, boton]) => `
    <div class="mov-aviso-item"><span>${texto}</span>
      <button type="button" class="btn btn-sm btn-ghost" data-ir-vista="${vista}">${boton}</button></div>`).join("");
  bloqueadoPorAviso = items.length > 0 || esTransferencia;
  aplicarBloqueoTransferencia(esTransferencia);
  actualizarEnvio();
}

/* Transferencia: el cuerpo del formulario queda borroso e inerte (conserva sus valores) y un panel lleva a su pantalla. */
let bloqueoPrevio = false;
let tecladoEnTipo = false;
function aplicarBloqueoTransferencia(activo) {
  const cuerpo = $("#mov-cuerpo");
  const panel = $("#mov-bloqueo");
  cuerpo.inert = activo;
  cuerpo.setAttribute("aria-hidden", String(activo));
  cuerpo.classList.toggle("bloqueado", activo);
  panel.inert = !activo;
  panel.setAttribute("aria-hidden", String(!activo));
  panel.classList.toggle("visible", activo);
  if (activo && !bloqueoPrevio && !tecladoEnTipo) $("#btn-ir-transferencias").focus();
  bloqueoPrevio = activo;
}

/* ---- Filas de la división de pago ---- */
function crearFilaDetalle(cuentaId = "") {
  const n = filasDivision().length + 1;
  const fila = document.createElement("div");
  fila.className = "split-row";
  fila.innerHTML = `
    <select class="detalle-cuenta" aria-label="Cuenta del pago ${n}">${opcionesCuentas(cuentaId)}</select>
    <input class="detalle-monto input-dinero" type="text" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="Monto del pago ${n}">
    <button type="button" class="btn btn-icon btn-danger detalle-quitar" title="Quitar cuenta" aria-label="Quitar cuenta ${n}"><i data-lucide="x" aria-hidden="true"></i></button>`;
  return fila;
}

function agregarFila(cuentaId = "") {
  $("#detalles-container").appendChild(crearFilaDetalle(cuentaId));
  pintarIconos();
  aplicarVisibilidades();
}

function reiniciarFilas() {
  $("#detalles-container").innerHTML = "";
}

/* ---- Visibilidades y estados derivados ---- */
function actualizarSuma() {
  const total = totalIngresado();
  const suma = asignado();
  const simbolo = simboloUnico();
  const coincide = centavos(suma) === centavos(total) && total > 0;
  const el = $("#detalles-suma");
  el.textContent = `Asignado ${formatearMonto(suma, simbolo)} / ${formatearMonto(total, simbolo)}`;
  el.className = coincide ? "ok" : "bad";
}

function simboloUnico() {
  const simbolos = new Set(cuentasElegidas().map((id) => simboloDeCuenta(Number(id))).filter(Boolean));
  return simbolos.size === 1 ? [...simbolos][0] : "";
}

function actualizarEnvio() {
  const sumaOk = !dividiendo() || (centavos(asignado()) === centavos(totalIngresado()) && totalIngresado() > 0);
  $("#btn-guardar-mov").disabled = enviando || bloqueadoPorAviso || !sumaOk;
}

function aplicarVisibilidades() {
  const dividir = dividiendo();
  $("#mov-simple").classList.toggle("hidden", dividir);
  $("#mov-division").classList.toggle("hidden", !dividir);
  $("#btn-add-detalle").classList.toggle("hidden", !dividir);

  // Con la división activa debe haber al menos 2 filas.
  if (dividir) {
    while (filasDivision().length < 2) {
      $("#detalles-container").appendChild(crearFilaDetalle(filasDivision().length === 0 ? $("#mov-cuenta").value : ""));
    }
    pintarIconos();
  }

  // Vencimiento: solo si alguna cuenta elegida es una tarjeta de crédito.
  const conTarjeta = cuentasElegidas().some(esTarjeta);
  $("#mov-vencimiento-field").classList.toggle("hidden", !conTarjeta);
  if (!conTarjeta) $("#mov-vencimiento").value = "";

  $("#mov-local-field").classList.toggle("hidden", !esGasto());

  const recurrente = $("#mov-recurrente").checked;
  $("#mov-frecuencia-field").classList.toggle("hidden", !recurrente);
  $("#mov-frecuencia").required = recurrente;

  const simbolo = simboloUnico();
  $("#mov-moneda").textContent = simbolo;
  $("#mov-moneda").classList.toggle("hidden", !simbolo);

  if (dividir) actualizarSuma();
  actualizarEnvio();
}

/* ---- Validación inline ---- */
const CAMPOS_ERROR = ["mov-categoria", "mov-cuenta", "mov-monto", "mov-frecuencia", "detalles"];

function limpiarError(id) {
  const msg = $(`#err-${id}`);
  if (msg) msg.textContent = "";
  const campo = $(`#${id}`);
  if (campo) { campo.removeAttribute("aria-invalid"); campo.removeAttribute("aria-describedby"); }
}

function mostrarError(id, mensaje) {
  $(`#err-${id}`).textContent = mensaje;
  const campo = $(`#${id}`);
  if (campo) { campo.setAttribute("aria-invalid", "true"); campo.setAttribute("aria-describedby", `err-${id}`); }
}

/* Devuelve el cuerpo a enviar, o null si hay errores (ya mostrados inline). */
function validar() {
  CAMPOS_ERROR.forEach(limpiarError);
  const errores = [];
  const tipo = tipoSeleccionado();
  const total = totalIngresado();
  const idCategoria = Number($("#mov-categoria").value);

  if (!tipo) errores.push(["mov-tipo", "Selecciona el tipo de movimiento."]);
  if (!idCategoria) errores.push(["mov-categoria", "Selecciona una categoría."]);
  if (total <= 0) errores.push(["mov-monto", "Ingresa un monto mayor a 0."]);

  let detalles = [];
  if (dividiendo()) {
    detalles = filasDivision().map((r) => ({
      id_cuenta: Number(r.querySelector(".detalle-cuenta").value),
      monto_parcial: valorMonto(r.querySelector(".detalle-monto")),
    }));
    if (detalles.some((d) => !d.id_cuenta || d.monto_parcial <= 0)) {
      errores.push(["detalles", "Completa la cuenta y el monto de cada fila."]);
    } else if (centavos(asignado()) !== centavos(total)) {
      errores.push(["detalles", "La suma de los pagos debe ser igual al monto total."]);
    }
  } else {
    const idCuenta = Number($("#mov-cuenta").value);
    if (!idCuenta) errores.push(["mov-cuenta", "Selecciona una cuenta."]);
    detalles = [{ id_cuenta: idCuenta, monto_parcial: total }];
  }
  if ($("#mov-recurrente").checked && !Number($("#mov-frecuencia").value)) {
    errores.push(["mov-frecuencia", "Selecciona la frecuencia."]);
  }

  if (errores.length) {
    errores.forEach(([id, mensaje]) => { if ($(`#err-${id}`)) mostrarError(id, mensaje); });
    const primero = errores[0][0];
    const foco = primero === "detalles" ? $("#detalles-container .detalle-monto") : $(`#${primero}`);
    if (foco) foco.focus();
    return null;
  }

  const cuerpo = { id_categoria: idCategoria, id_tipo_movimiento: tipo.id_tipo_movimiento, monto_total: total, detalles };
  if (esGasto() && $("#mov-local").value) cuerpo.id_local = Number($("#mov-local").value);
  const descripcion = $("#mov-descripcion").value.trim();
  if (descripcion) cuerpo.descripcion = descripcion;
  if ($("#mov-fecha").value) cuerpo.fecha_movimiento = $("#mov-fecha").value;
  if ($("#mov-vencimiento").value && !$("#mov-vencimiento-field").classList.contains("hidden")) {
    cuerpo.fecha_vencimiento = $("#mov-vencimiento").value;
  }
  if ($("#mov-recurrente").checked) {
    cuerpo.es_recurrente = true;
    cuerpo.id_frecuencia = Number($("#mov-frecuencia").value);
  }
  return cuerpo;
}

/* Limpia el formulario pero conserva la fecha. */
function limpiarFormulario() {
  CAMPOS_ERROR.forEach(limpiarError);
  $("#mov-monto").value = "";
  $("#mov-descripcion").value = "";
  $("#mov-vencimiento").value = "";
  $("#mov-recurrente").checked = false;
  $("#mov-dividir").checked = false;
  $("#mov-local").value = "";
  reiniciarFilas();
  const gasto = state.tipos.find((t) => t.nombre === "gasto") || state.tipos[0];
  const radio = gasto && $(`#mov-tipo input[value="${gasto.id_tipo_movimiento}"]`);
  if (radio) radio.checked = true;
  renderCategorias();
  $("#mov-categoria").value = "";
  $("#mov-cuenta").selectedIndex = 0;
  aplicarVisibilidades();
  renderAviso();
}

function fueraDelRango(fechaMovimiento) {
  const dia = String(fechaMovimiento || "").slice(0, 10);
  const { desde, hasta } = leerFiltros();
  return !!dia && ((desde && dia < desde) || (hasta && dia > hasta));
}

async function enviar(evento) {
  evento.preventDefault();
  if (enviando || bloqueadoPorAviso) return;
  const cuerpo = validar();
  if (!cuerpo) return;

  const boton = $("#btn-guardar-mov");
  enviando = true;
  boton.textContent = "Guardando…";
  actualizarEnvio();
  try {
    const creada = await apiFetch("/transacciones", { method: "POST", body: cuerpo });
    const fuera = fueraDelRango(cuerpo.fecha_movimiento);
    limpiarFormulario();
    $("#mov-monto").focus();
    await recargarCatalogos();
    await cargar();
    if (fuera) mostrarToast("Registrado, pero está fuera del rango que estás viendo.", "warning");
    else mostrarToast("Movimiento registrado.", "success");
    if (creada && creada.aviso_local) mostrarToast(creada.aviso_local, "warning", 0);
  } catch (err) {
    mostrarToast(err.message, "error");
  } finally {
    enviando = false;
    boton.textContent = "Registrar movimiento";
    actualizarEnvio();
  }
}

/* ============================== Filtros e histórico ======================= */
function leerFiltros() {
  return {
    desde: $("#filtro-desde").value,
    hasta: $("#filtro-hasta").value,
    categoria: $("#filtro-categoria").value,
    cuenta: $("#filtro-cuenta").value,
    tipo: $("#filtro-tipo").value,
    recurrente: $("#filtro-recurrente").value,
  };
}

const textoOpcion = (selector) => {
  const s = $(selector);
  return s.options[s.selectedIndex] ? s.options[s.selectedIndex].text.replace(/ /g, "").trim() : "";
};

function renderChipsActivos() {
  const f = leerFiltros();
  const chips = [];
  if (f.categoria) chips.push(["categoria", `Categoría: ${textoOpcion("#filtro-categoria")}${incluirSub ? " (con subcategorías)" : ""}`]);
  if (f.cuenta) chips.push(["cuenta", `Cuenta: ${textoOpcion("#filtro-cuenta")}`]);
  if (f.tipo) chips.push(["tipo", `Tipo: ${etiquetaTipo(textoOpcion("#filtro-tipo"))}`]);
  if (f.recurrente) chips.push(["recurrente", `Recurrente: ${textoOpcion("#filtro-recurrente")}`]);
  const caja = $("#filtros-activos");
  caja.classList.toggle("hidden", !chips.length);
  caja.innerHTML = chips.map(([clave, texto]) => `
    <button type="button" class="filtro-chip" data-quitar="${clave}" aria-label="Quitar filtro ${escaparHtml(texto)}">
      ${escaparHtml(texto)}<i data-lucide="x" aria-hidden="true"></i></button>`).join("");
  pintarIconos();
}

/* ---- Estado del histórico ---- */
let filas = [];
let hayMas = false;
let cargando = false;
let errorCarga = null;
let peticion = 0; // descarta respuestas viejas si se filtra rápido

function parametros(salto) {
  const f = leerFiltros();
  const p = new URLSearchParams();
  if (f.desde) p.set("fecha_desde", f.desde);
  if (f.hasta) p.set("fecha_hasta", f.hasta);
  if (f.categoria) p.set("id_categoria", f.categoria);
  if (f.categoria && incluirSub) p.set("incluir_subcategorias", "true");
  if (f.cuenta) p.set("id_cuenta", f.cuenta);
  if (f.tipo) p.set("id_tipo_movimiento", f.tipo);
  if (f.recurrente) p.set("es_recurrente", f.recurrente);
  p.set("skip", String(salto));
  p.set("limit", String(PAGINA + 1)); // una fila de más para saber si hay otra página
  return p.toString();
}

async function pedir(salto) {
  const lista = await apiFetch("/transacciones?" + parametros(salto));
  return { filas: lista.slice(0, PAGINA), hayMas: lista.length > PAGINA };
}

export async function cargar() {
  const id = ++peticion;
  cargando = true;
  errorCarga = null;
  renderHistorico();
  try {
    const r = await pedir(0);
    if (id !== peticion) return;
    filas = r.filas;
    hayMas = r.hayMas;
  } catch (err) {
    if (id !== peticion) return;
    filas = [];
    hayMas = false;
    errorCarga = err.message;
  }
  cargando = false;
  state.transacciones = filas; // lo usa el modal de abonos
  renderHistorico();
}

async function cargarMas() {
  const id = ++peticion;
  const boton = $("#btn-mov-mas");
  boton.disabled = true;
  boton.textContent = "Cargando…";
  try {
    const r = await pedir(filas.length);
    if (id !== peticion) return;
    filas = filas.concat(r.filas);
    hayMas = r.hayMas;
    state.transacciones = filas;
  } catch (err) {
    mostrarToast(err.message, "error");
  }
  boton.disabled = false;
  boton.textContent = "Cargar más";
  renderHistorico();
}

/* ---- Render ---- */
const COLUMNAS = 9;

function esqueletoHtml() {
  const fila = `<tr class="sk-fila" aria-hidden="true">${Array.from({ length: COLUMNAS }, () => '<td><span class="sk"></span></td>').join("")}</tr>`;
  return fila.repeat(6);
}

function vacioHtml() {
  const f = leerFiltros();
  const otros = f.categoria || f.cuenta || f.tipo || f.recurrente;
  let cuerpo;
  if (!otros && rangoActivo && rangoActivo !== "todo") {
    const botones = [];
    if (rangoActivo === "hoy" || rangoActivo === "7d") botones.push('<button type="button" class="btn btn-sm btn-ghost" data-rango="30d">Ver últimos 30 días</button>');
    botones.push('<button type="button" class="btn btn-sm btn-ghost" data-rango="todo">Ver todo</button>');
    cuerpo = `<p>No hay movimientos ${RANGOS[rangoActivo].texto}.</p><div class="mov-vacio-acciones">${botones.join("")}</div>`;
  } else if (otros || f.desde || f.hasta) {
    cuerpo = `<p>No hay movimientos que coincidan con los filtros.</p>
      <div class="mov-vacio-acciones"><button type="button" class="btn btn-sm btn-ghost" data-limpiar-filtros>Limpiar filtros</button></div>`;
  } else {
    cuerpo = "<p>Todavía no hay movimientos.</p><span class=\"small\">Registra el primero desde el formulario.</span>";
  }
  return `<tr class="fila-estado"><td colspan="${COLUMNAS}"><div class="mov-vacio">${cuerpo}</div></td></tr>`;
}

function errorHtml() {
  return `<tr class="fila-estado"><td colspan="${COLUMNAS}"><div class="mov-vacio">
    <p>No se pudo cargar el histórico.</p><span class="small">${escaparHtml(errorCarga)}</span>
    <div class="mov-vacio-acciones"><button type="button" class="btn btn-sm btn-primary" data-mov-reintentar>Reintentar</button></div>
  </div></td></tr>`;
}

function cuentasHtml(t) {
  const detalles = t.detalles || [];
  if (!detalles.length) return '<span class="muted small">Sin pagos</span>';
  const linea = (d) => `${nombreCuenta(d.id_cuenta)}${d.rol ? ` (${d.rol})` : ""}: ${formatearMonto(d.monto_parcial, simboloDeCuenta(d.id_cuenta))}`;
  const detalleCompleto = detalles.map(linea).join("\n");
  const primero = detalles[0];
  const texto = detalles.length === 1
    ? `${nombreCuenta(primero.id_cuenta)} · ${formatearMonto(primero.monto_parcial, simboloDeCuenta(primero.id_cuenta))}`
    : `${nombreCuenta(primero.id_cuenta)} +${detalles.length - 1}`;
  return `<span class="cuentas-chip" title="${escaparHtml(detalleCompleto)}" aria-label="${escaparHtml(detalleCompleto.replace(/\n/g, "; "))}">${escaparHtml(texto)}</span>`;
}

/* La descripción y el ícono de "recurrente" no se separan: el ícono viaja con la última palabra. */
function descripcionHtml(t) {
  const texto = t.descripcion || "—";
  const icono = t.es_recurrente
    ? '<span class="recurrente-ico" title="Recurrente" role="img" aria-label="Recurrente"><i data-lucide="repeat" aria-hidden="true"></i></span>'
    : "";
  const corte = texto.lastIndexOf(" ");
  // Si la última palabra es muy larga (p. ej. una URL) no se fuerza a quedar junta para no desbordar.
  if (corte <= 0 || texto.length - corte - 1 > 24) return `${escaparHtml(texto)}${icono}`;
  return `${escaparHtml(texto.slice(0, corte))} <span class="sin-corte">${escaparHtml(texto.slice(corte + 1))}${icono}</span>`;
}

/* Las transferencias y pagos de tarjeta se editan desde su propia pantalla. */
export function botonEditarHtml(t) {
  if (!t.tipo_movimiento || t.tipo_movimiento.factor_multiplicador === 0) return "";
  return `<button type="button" class="btn btn-icon btn-ghost btn-sm btn-editar" data-editar="${t.id_transaccion}" aria-label="Editar"><i data-lucide="pencil" aria-hidden="true"></i></button>`;
}

/* Reemplaza una transacción de la lista (tras editarla), re-renderiza y resalta su fila. */
export function reemplazarTransaccion(nueva) {
  const i = filas.findIndex((f) => f.id_transaccion === nueva.id_transaccion);
  if (i === -1) return;
  filas[i] = nueva;
  state.transacciones = filas;
  renderHistorico();
  resaltarFila($(`#tabla-transacciones tr[data-id="${nueva.id_transaccion}"]`));
}

function filaHtml(t) {
  const factor = t.tipo_movimiento ? t.tipo_movimiento.factor_multiplicador : 0;
  const claseMonto = factor < 0 ? "monto-gasto" : factor > 0 ? "monto-ingreso" : "";
  const signo = factor < 0 ? "−" : factor > 0 ? "+" : "";
  const detalles = t.detalles || [];
  const simbolo = detalles.length ? simboloDeCuenta(detalles[0].id_cuenta) : "";
  const pagado = detalles.reduce((a, d) => a + numero(d.monto_parcial), 0);
  const pendiente = numero(t.monto_total) - pagado;
  const claseTipo = factor < 0 ? "badge-danger" : factor > 0 ? "badge-success" : "badge-neutro";
  const puedeAbonar = (t.estado === "pendiente" || t.estado === "pago_parcial")
    && t.tipo_movimiento && t.tipo_movimiento.nombre !== "transferencia";
  const tituloEstado = t.estado === "pago_parcial" ? ` title="Pendiente: ${escaparHtml(formatearMonto(pendiente, simbolo))}"` : "";
  return `
    <tr data-id="${t.id_transaccion}">
      <td class="c-fecha">${escaparHtml(formatearFechaHora(t.fecha_movimiento || t.fecha_creacion))}</td>
      <td class="c-desc">${descripcionHtml(t)}</td>
      <td class="c-cat">${escaparHtml(t.categoria ? t.categoria.nombre : "—")}</td>
      <td class="c-tipo"><span class="badge ${claseTipo}">${escaparHtml(t.tipo_movimiento ? etiquetaTipo(t.tipo_movimiento.nombre) : "—")}</span></td>
      <td class="c-monto ${claseMonto}">${signo}${formatearMonto(t.monto_total, simbolo)}</td>
      <td class="c-int">${numero(t.monto_interes) > 0 ? escaparHtml(formatearMonto(t.monto_interes, simbolo)) : ""}</td>
      <td class="c-estado"><span class="badge ${CLASE_ESTADO[t.estado] || ""}"${tituloEstado}>${escaparHtml(etiquetaEstado(t.estado))}</span></td>
      <td class="c-cuentas">${cuentasHtml(t)}</td>
      <td class="c-accion"><span class="acciones-fila">${botonEditarHtml(t)}${puedeAbonar ? `<button type="button" class="btn btn-sm btn-ghost" data-abonar="${t.id_transaccion}" aria-label="Abonar a ${escaparHtml(t.descripcion || "la transacción")}">Abonar</button>` : ""}</span></td>
    </tr>`;
}

function renderHistorico() {
  const tbody = $("#tabla-transacciones");
  tbody.setAttribute("aria-busy", String(cargando));
  renderChipsActivos();

  const tabla = $("#tabla-mov");
  const hayInteres = !cargando && filas.some((t) => numero(t.monto_interes) > 0);
  tabla.classList.toggle("sin-interes", !hayInteres);
  tabla.classList.toggle("recargando", cargando && filas.length > 0);

  if (cargando && !filas.length) {
    tbody.innerHTML = esqueletoHtml();
    $("#mov-total").textContent = "Cargando…";
    $("#mov-pie").classList.add("hidden");
    return;
  }
  if (errorCarga) {
    tbody.innerHTML = errorHtml();
    $("#mov-total").textContent = "";
    $("#mov-pie").classList.add("hidden");
    return;
  }
  if (!filas.length) {
    tbody.innerHTML = vacioHtml();
    $("#mov-total").textContent = "0 resultados";
    $("#mov-pie").classList.add("hidden");
    return;
  }
  tbody.innerHTML = filas.map(filaHtml).join("");
  $("#mov-total").textContent = hayMas
    ? `Mostrando ${filas.length}, hay más`
    : `${filas.length} ${filas.length === 1 ? "resultado" : "resultados"}`;
  $("#mov-pie").classList.toggle("hidden", !hayMas);
  pintarIconos();
}

/* ================================ Ciclo de vida =========================== */
export function poblar() {
  renderTipos();
  renderCategorias();
  renovarOpciones("#mov-cuenta", opcionesCuentas() || '<option value="">Sin cuentas activas</option>');
  renovarOpciones("#mov-local", opcionesLocales());
  renovarOpciones("#mov-frecuencia", opcionesFrecuencias());
  renovarOpciones("#filtro-tipo", `<option value="">Todos</option>${opcionesTipos()}`);
  renovarOpciones("#filtro-categoria", opcionesCategorias("", "Todas"));
  renovarOpciones("#filtro-cuenta", `<option value="">Todas</option>${opcionesCuentas()}`);
  $$("#detalles-container .detalle-cuenta").forEach((sel) => {
    const previo = sel.value;
    sel.innerHTML = opcionesCuentas(previo);
    if (previo) sel.value = previo;
  });
  if (!$("#mov-fecha").value) $("#mov-fecha").value = ahoraLocal();
  aplicarVisibilidades();
  renderAviso();
}

/* Al entrar a la pantalla el rango vuelve a los últimos 7 días (y la fecha, a "ahora"). */
export function entrar() {
  // Enlace desde Reportes: /dashboard?vista=movimientos&categoria=ID&desde=AAAA-MM-DD&hasta=AAAA-MM-DD[&sub=1]
  const p = new URLSearchParams(window.location.search);
  if (p.get("vista") === "movimientos" && (p.get("categoria") || p.get("desde") || p.get("hasta"))) {
    rangoActivo = null; // fechas a mano: ningún atajo queda activo
    $("#filtro-desde").value = p.get("desde") || "";
    $("#filtro-hasta").value = p.get("hasta") || "";
    marcarChipsRango();
    const categoria = p.get("categoria") || "";
    $("#filtro-categoria").value = categoria;
    if ($("#filtro-categoria").value !== categoria) $("#filtro-categoria").value = "";
    incluirSub = p.get("sub") === "1" && !!$("#filtro-categoria").value;
  } else {
    aplicarRango("7d");
  }
  $("#mov-fecha").value = ahoraLocal();
}

function limpiarFiltros() {
  incluirSub = false;
  ["#filtro-categoria", "#filtro-cuenta", "#filtro-tipo", "#filtro-recurrente"].forEach((id) => { $(id).value = ""; });
  aplicarRango("7d");
  cargar();
}

export function bind() {
  aplicarRango("7d");
  const filtrar = debounce(() => cargar(), ESPERA_FILTROS_MS);

  /* Formulario */
  $("#form-movimiento").addEventListener("submit", enviar);
  // Con teclado (flechas) el foco se queda en el selector de tipo; con el mouse pasa al botón del panel.
  $("#mov-tipo").addEventListener("keydown", () => { tecladoEnTipo = true; });
  $("#mov-tipo").addEventListener("pointerdown", () => { tecladoEnTipo = false; });
  $("#mov-tipo").addEventListener("change", () => { renderCategorias(); renderAviso(); CAMPOS_ERROR.forEach(limpiarError); });
  $("#mov-categoria").addEventListener("change", () => limpiarError("mov-categoria"));
  $("#mov-cuenta").addEventListener("change", () => { limpiarError("mov-cuenta"); aplicarVisibilidades(); });
  $("#mov-monto").addEventListener("input", () => { limpiarError("mov-monto"); limpiarError("detalles"); aplicarVisibilidades(); });
  $("#mov-recurrente").addEventListener("change", aplicarVisibilidades);
  $("#mov-frecuencia").addEventListener("change", () => limpiarError("mov-frecuencia"));
  $("#mov-dividir").addEventListener("change", () => {
    if (!dividiendo()) reiniciarFilas();
    limpiarError("detalles");
    aplicarVisibilidades();
  });
  $("#btn-add-detalle").addEventListener("click", () => agregarFila());
  $("#detalles-container").addEventListener("input", (e) => {
    if (e.target.classList.contains("detalle-monto")) { limpiarError("detalles"); aplicarVisibilidades(); }
  });
  $("#detalles-container").addEventListener("change", (e) => {
    if (e.target.classList.contains("detalle-cuenta")) aplicarVisibilidades();
  });
  $("#detalles-container").addEventListener("click", (e) => {
    const quitar = e.target.closest(".detalle-quitar");
    if (!quitar) return;
    if (filasDivision().length <= 2) return mostrarToast("La división necesita al menos dos cuentas.", "warning");
    quitar.closest(".split-row").remove();
    aplicarVisibilidades();
  });

  /* Filtros: se aplican solos al cambiar un campo */
  $("#filtro-categoria").addEventListener("change", () => { incluirSub = false; }); // elegir a mano vuelve al filtro exacto
  ["#filtro-categoria", "#filtro-cuenta", "#filtro-tipo", "#filtro-recurrente"].forEach((id) => $(id).addEventListener("change", filtrar));
  ["#filtro-desde", "#filtro-hasta"].forEach((id) => $(id).addEventListener("change", () => {
    rangoActivo = null; // fechas a mano: ningún atajo queda activo
    marcarChipsRango();
    filtrar();
  }));
  $("#btn-limpiar-filtros").addEventListener("click", limpiarFiltros);

  /* Atajos de rango, chips activos, estados vacíos, reintentar y "Cargar más" */
  $("#view-movimientos").addEventListener("click", (e) => {
    const editar = e.target.closest("[data-editar]");
    if (editar) {
      return editarMovimiento(Number(editar.dataset.editar), editar, { alGuardar: reemplazarTransaccion, alNoExiste: cargar });
    }
    const rango = e.target.closest("[data-rango]");
    if (rango) { aplicarRango(rango.dataset.rango); return cargar(); }
    const quitar = e.target.closest("[data-quitar]");
    if (quitar) { $(`#filtro-${quitar.dataset.quitar}`).value = ""; return cargar(); }
    if (e.target.closest("[data-limpiar-filtros]")) return limpiarFiltros();
    if (e.target.closest("[data-mov-reintentar]")) return cargar();
  });
  $("#btn-mov-mas").addEventListener("click", cargarMas);
}

// Reexport para que el bus de la app actualice la vista tras un abono (conserva el rango).
export const refrescar = cargar;
