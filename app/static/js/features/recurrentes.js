/* Feature: Pagos recurrentes (resumen mensual, alta y lista por tipo). */

import { apiFetch } from "../core/api.js";
import { $, $$, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFechaHora, numero } from "../core/format.js";
import { valorMonto } from "../core/money.js";
import { state, opcionesCategorias, opcionesCuentas } from "../store.js";

const LIMITE = 500; // tope del endpoint
const DIAS_ALERTA = 3;
// Equivalente mensual de cada frecuencia del catálogo (por días de intervalo).
const EQUIV_MENSUAL = { 1: 30, 7: 4.33, 15: 2, 30: 1, 365: 1 / 12 };
const SIN_MONEDA = 0;

/* ------------------------------ Utilidades ------------------------------- */
const pad = (n) => String(n).padStart(2, "0");
const fechaIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const capitalizar = (t) => String(t || "").charAt(0).toUpperCase() + String(t || "").slice(1);
const plural = (n, uno, varios) => (n === 1 ? uno : varios);

function hoy() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function parseFecha(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function sumarDias(fecha, dias) {
  const r = new Date(fecha);
  r.setDate(r.getDate() + dias);
  return r;
}
const diasHasta = (fecha) => Math.round((fecha - hoy()) / 86400000);
const fechaLocal = (fecha) => formatearFechaHora(fechaIso(fecha));

function pintarIconos() {
  if (window.lucide) window.lucide.createIcons();
}

/* Texto relativo: "hoy", "mañana", "en 9 días", "vencido hace 3 días". */
function textoRelativo(dias, vencible) {
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  if (dias > 1) return `en ${dias} días`;
  const atras = -dias;
  return vencible ? `vencido hace ${atras} ${plural(atras, "día", "días")}` : `hace ${atras} ${plural(atras, "día", "días")}`;
}

const catalogoFrecuencia = (id) => state.frecuencias.find((f) => f.id_frecuencia === Number(id));

/* "Cada mes", "Cada semana", "Cada 10 días". */
function textoFrecuencia(f) {
  if (!f) return "—";
  const n = f.dias_intervalo;
  const fijo = { 1: "Cada día", 7: "Cada semana", 15: "Cada quincena", 30: "Cada mes", 365: "Cada año" }[n];
  return fijo || `Cada ${n} ${plural(n, "día", "días")}`;
}

function simboloMoneda(idMoneda) {
  const m = state.monedas.find((x) => x.id_moneda === idMoneda);
  return m ? m.simbolo || "" : "";
}

function montoCorto(valor, simbolo) {
  const texto = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 2 }).format(valor);
  return simbolo ? `${simbolo} ${texto}` : texto;
}

/* ----------------------- Cuenta habitual (solo en el navegador) -----------------------
   El modelo no guarda la cuenta de una recurrencia. Se recuerda en localStorage, por
   "huella" (tipo + categoría + descripción), para mostrar moneda y sugerirla al pagar. */
const huella = (idTipo, idCategoria, descripcion) =>
  `${idTipo}|${idCategoria || 0}|${String(descripcion || "").trim().toLowerCase()}`;
const claveAlmacen = () => `recurrentes.cuenta.${(state.usuario && state.usuario.id_usuario) || 0}`;

function leerHints() {
  try { return JSON.parse(localStorage.getItem(claveAlmacen()) || "{}") || {}; } catch (_) { return {}; }
}
function guardarHint(clave, idCuenta) {
  try {
    const hints = leerHints();
    hints[clave] = idCuenta;
    localStorage.setItem(claveAlmacen(), JSON.stringify(hints));
  } catch (_) { /* sin almacenamiento: se sigue sin sugerencia */ }
}

/* Cuenta sugerida para una recurrencia (o null si no se recuerda o ya no está activa). */
export function cuentaSugerida(tx) {
  const id = leerHints()[huella(tx.id_tipo_movimiento, tx.id_categoria, tx.descripcion)];
  return state.cuentas.some((c) => c.id_cuenta === id && c.activa) ? id : null;
}

/* Moneda de una recurrencia: la de su cuenta habitual o, si todas las cuentas comparten moneda, esa. */
function monedaDe(tx) {
  const idCuenta = cuentaSugerida(tx);
  const cuenta = idCuenta && state.cuentas.find((c) => c.id_cuenta === idCuenta);
  if (cuenta) return cuenta.id_moneda;
  const monedas = new Set(state.cuentas.filter((c) => c.activa).map((c) => c.id_moneda));
  return monedas.size === 1 ? [...monedas][0] : SIN_MONEDA;
}

/* ======================= Lista: datos derivados ======================= */
function naturalezaDe(tx) {
  const tipo = state.tipos.find((t) => t.id_tipo_movimiento === tx.id_tipo_movimiento);
  const factor = tipo ? tipo.factor_multiplicador : (tx.tipo_movimiento && tx.tipo_movimiento.factor_multiplicador) || 0;
  return factor < 0 ? "gasto" : factor > 0 ? "ingreso" : null;
}

/* Recurrencias con lo necesario para pintarlas, ordenadas por próximo vencimiento. */
function elementos() {
  return state.recurrentes
    .map((tx) => {
      const nat = naturalezaDe(tx);
      const fecha = parseFecha(tx.fecha_vencimiento);
      const cancelada = tx.estado === "cancelado";
      const completado = tx.estado === "completado";
      return {
        tx, nat, fecha, cancelada, completado,
        dias: fecha ? diasHasta(fecha) : null,
        pendiente: !cancelada && !completado, // queda cobro/pago por registrar
        frecuencia: catalogoFrecuencia(tx.id_frecuencia),
      };
    })
    .filter((e) => e.nat)
    .sort((a, b) => {
      if (!a.fecha !== !b.fecha) return a.fecha ? -1 : 1;
      return (a.fecha - b.fecha) || (a.tx.id_transaccion - b.tx.id_transaccion);
    });
}

/* ============================== Resumen =============================== */
function totalesMensuales(items) {
  const total = { gasto: new Map(), ingreso: new Map() };
  for (const e of items) {
    if (e.cancelada || !e.frecuencia) continue;
    const dias = e.frecuencia.dias_intervalo;
    const mult = EQUIV_MENSUAL[dias] ?? 30 / dias;
    const moneda = monedaDe(e.tx);
    total[e.nat].set(moneda, (total[e.nat].get(moneda) || 0) + numero(e.tx.monto_total) * mult);
  }
  return total;
}

function lineasMonto(mapa, monedas, signo, conClase) {
  if (!monedas.length) return '<span class="v-nada">—</span>';
  return monedas.map((m) => {
    const valor = mapa(m);
    const s = signo === "auto" ? (valor < 0 ? "−" : valor > 0 ? "+" : "") : signo;
    const clase = conClase ? (valor < 0 ? " neg" : valor > 0 ? " pos" : "") : "";
    const nota = m === SIN_MONEDA && monedas.length > 1 ? ' <span class="rec-sin-moneda">(moneda sin definir)</span>' : "";
    return `<span class="rec-linea${clase}">${s}${escaparHtml(montoCorto(Math.abs(valor), simboloMoneda(m)))}${nota}</span>`;
  }).join("");
}

function renderResumen(items) {
  const kpis = $("#rec-kpis");
  const proximo = $("#rec-proximo");
  const activos = items.filter((e) => !e.cancelada);
  if (!activos.length) {
    kpis.innerHTML = "";
    proximo.classList.add("hidden");
    return;
  }
  const t = totalesMensuales(items);
  const monedas = [...new Set([...t.gasto.keys(), ...t.ingreso.keys()])].sort((a, b) => a - b);
  const gasto = (m) => t.gasto.get(m) || 0;
  const ingreso = (m) => t.ingreso.get(m) || 0;
  const nGastos = activos.filter((e) => e.nat === "gasto").length;
  const nIngresos = activos.length - nGastos;
  const tarjeta = (clase, titulo, cuerpo, pie) => `
    <div class="kpi rec-kpi ${clase}"><div class="k">${titulo}</div><div class="v">${cuerpo}</div><div class="rec-pie">${pie}</div></div>`;

  kpis.innerHTML =
    tarjeta("rec-kpi-gasto", "Gastos recurrentes al mes", lineasMonto(gasto, monedas.filter((m) => t.gasto.has(m)), "−", false),
      `Estimado · ${nGastos} ${plural(nGastos, "recurrencia", "recurrencias")}`) +
    tarjeta("rec-kpi-ingreso", "Ingresos recurrentes al mes", lineasMonto(ingreso, monedas.filter((m) => t.ingreso.has(m)), "+", false),
      `Estimado · ${nIngresos} ${plural(nIngresos, "recurrencia", "recurrencias")}`) +
    tarjeta("rec-kpi-neto", "Balance neto mensual", lineasMonto((m) => ingreso(m) - gasto(m), monedas, "auto", true),
      "Ingresos − gastos, por moneda");

  // Próximo vencimiento global: el primero con algo por registrar.
  const sig = activos.find((e) => e.pendiente && e.fecha);
  if (!sig) {
    proximo.classList.add("hidden");
    return;
  }
  const clase = sig.dias < 0 ? "vencido" : sig.dias <= DIAS_ALERTA ? "pronto" : "";
  proximo.className = `rec-proximo ${clase}`.trim();
  proximo.innerHTML = `<i data-lucide="calendar-clock" aria-hidden="true"></i>
    <span>Próximo vencimiento: <strong>${escaparHtml(sig.tx.descripcion || "Sin descripción")}</strong>, ${textoRelativo(sig.dias, true)} · ${fechaLocal(sig.fecha)}</span>`;
  pintarIconos();
}

/* ============================== Lista ================================= */
let tabActiva = "gasto";
let cargando = false;
let errorCarga = null;
let peticion = 0; // descarta respuestas viejas

const COLUMNAS = 5;

function esqueletoHtml() {
  const fila = `<tr aria-hidden="true">${Array.from({ length: COLUMNAS }, () => '<td><span class="sk"></span></td>').join("")}</tr>`;
  return fila.repeat(4);
}

function estadoHtml(cuerpo) {
  return `<tr class="fila-estado"><td colspan="${COLUMNAS}"><div class="mov-vacio">${cuerpo}</div></td></tr>`;
}

function vacioGeneralHtml() {
  return estadoHtml(`<p>Todavía no hay pagos recurrentes.</p>
    <span class="small">Ejemplos: Netflix, alquiler, sueldo.</span>
    <div class="mov-vacio-acciones"><button type="button" class="btn btn-sm btn-primary" data-rec-crear>Crear la primera</button></div>`);
}

function vacioTabHtml(otra, hayEnOtra) {
  const nombre = tabActiva === "gasto" ? "gastos" : "ingresos";
  const ejemplo = tabActiva === "gasto" ? "Netflix, alquiler" : "sueldo, alquiler de un local";
  return estadoHtml(`<p>No hay ${nombre} recurrentes.</p><span class="small">Ejemplos: ${ejemplo}.</span>
    ${hayEnOtra ? `<div class="mov-vacio-acciones"><button type="button" class="btn btn-sm btn-ghost" data-rec-tab-ir="${otra}">Ver ${otra === "gasto" ? "gastos" : "ingresos"}</button></div>` : ""}`);
}

function errorHtml() {
  return estadoHtml(`<p>No se pudieron cargar las recurrencias.</p><span class="small">${escaparHtml(errorCarga)}</span>
    <div class="mov-vacio-acciones"><button type="button" class="btn btn-sm btn-primary" data-rec-reintentar>Reintentar</button></div>`);
}

function filaHtml(e) {
  const { tx, nat } = e;
  const desc = tx.descripcion || "Sin descripción";
  const simbolo = simboloMoneda(monedaDe(tx));
  const signo = nat === "gasto" ? "−" : "+";

  const badges = [];
  if (e.cancelada) badges.push('<span class="badge badge-danger">Cancelada</span>');
  else if (e.completado) badges.push(`<span class="badge badge-success">${nat === "gasto" ? "Pagado" : "Cobrado"}</span>`);
  else if (tx.estado === "pago_parcial") badges.push('<span class="badge badge-info">Pago parcial</span>');

  let venc = "—";
  if (e.fecha) {
    const vencible = e.pendiente;
    const clase = vencible ? (e.dias < 0 ? " vencido" : e.dias <= DIAS_ALERTA ? " pronto" : "") : "";
    const rel = vencible || e.dias >= 0 ? `<span class="r-rel${clase}">${textoRelativo(e.dias, vencible)}</span>` : "";
    venc = `<span class="r-fecha">${fechaLocal(e.fecha)}</span>${rel}`;
  }

  const accion = e.pendiente
    ? `<button type="button" class="btn btn-sm btn-ghost" data-abonar="${tx.id_transaccion}" aria-label="${nat === "gasto" ? "Pagar" : "Registrar cobro de"} ${escaparHtml(desc)}">${nat === "gasto" ? "Pagar" : "Registrar cobro"}</button>`
    : "";

  return `
    <tr class="${e.cancelada ? "inactiva" : ""}">
      <td class="r-desc">
        <div class="r-nombre">${escaparHtml(desc)}</div>
        <div class="r-cat">${escaparHtml(tx.categoria ? tx.categoria.nombre : "Sin categoría")}</div>
        ${badges.length ? `<div class="r-badges">${badges.join("")}</div>` : ""}
      </td>
      <td class="r-frec">${escaparHtml(textoFrecuencia(e.frecuencia))}</td>
      <td class="r-venc">${venc}</td>
      <td class="r-monto monto-${nat}"><span class="tr-sr">${nat === "gasto" ? "Gasto" : "Ingreso"} </span>${signo}${escaparHtml(formatearMonto(tx.monto_total, simbolo))}</td>
      <td class="r-accion">${accion}</td>
    </tr>`;
}

function marcarTabs(items) {
  ["gasto", "ingreso"].forEach((nat) => {
    const tab = $(`#rec-tab-${nat}`);
    const activa = nat === tabActiva;
    tab.classList.toggle("active", activa);
    tab.setAttribute("aria-selected", String(activa));
    tab.tabIndex = activa ? 0 : -1;
    $(`#rec-n-${nat}`).textContent = String(items.filter((e) => e.nat === nat).length);
  });
  $("#rec-tabpanel").setAttribute("aria-labelledby", `rec-tab-${tabActiva}`);
}

function renderLista() {
  const items = elementos();
  const tbody = $("#tabla-recurrentes");
  tbody.setAttribute("aria-busy", String(cargando));
  $("#tabla-rec").classList.toggle("recargando", cargando && items.length > 0);
  marcarTabs(items);

  if (cargando && !items.length) {
    tbody.innerHTML = esqueletoHtml();
    $("#rec-total").textContent = "Cargando…";
    return;
  }
  if (errorCarga && !items.length) {
    tbody.innerHTML = errorHtml();
    $("#rec-total").textContent = "";
    $("#rec-kpis").innerHTML = "";
    $("#rec-proximo").classList.add("hidden");
    return;
  }
  renderResumen(items);
  const visibles = items.filter((e) => e.nat === tabActiva);
  $("#rec-total").textContent = `${visibles.length} ${plural(visibles.length, "recurrencia", "recurrencias")}`;
  if (!items.length) {
    tbody.innerHTML = vacioGeneralHtml();
    return;
  }
  if (!visibles.length) {
    const otra = tabActiva === "gasto" ? "ingreso" : "gasto";
    tbody.innerHTML = vacioTabHtml(otra, items.some((e) => e.nat === otra));
    return;
  }
  tbody.innerHTML = visibles.map(filaHtml).join("");
}

export async function cargar() {
  const id = ++peticion;
  cargando = true;
  errorCarga = null;
  renderLista();
  try {
    const lista = await apiFetch(`/transacciones?es_recurrente=true&limit=${LIMITE}`);
    if (id !== peticion) return;
    state.recurrentes = lista;
  } catch (err) {
    if (id !== peticion) return;
    errorCarga = err.message;
  }
  cargando = false;
  renderLista();
  if (errorCarga && state.recurrentes.length) mostrarToast(errorCarga, "error");
}

function elegirTab(nat, enfocar = false) {
  tabActiva = nat;
  renderLista();
  if (enfocar) $(`#rec-tab-${nat}`).focus();
}

/* ============================== Formulario ============================== */
let enviando = false;

const tipoElegido = () => {
  const radio = $("#rec-tipo input:checked");
  return radio ? state.tipos.find((t) => t.id_tipo_movimiento === Number(radio.value)) : null;
};
const naturalezaForm = () => {
  const t = tipoElegido();
  return t && t.factor_multiplicador > 0 ? "ingreso" : "gasto";
};

function mostrarError(id, mensaje) {
  $(`#err-${id}`).textContent = mensaje;
  $(`#${id}`).setAttribute("aria-invalid", "true");
}
function limpiarError(id) {
  $(`#err-${id}`).textContent = "";
  $(`#${id}`).removeAttribute("aria-invalid");
}

function renderTipos(forzar) {
  const previo = tipoElegido();
  const tipos = state.tipos.filter((t) => t.factor_multiplicador !== 0)
    .sort((a, b) => a.factor_multiplicador - b.factor_multiplicador || a.id_tipo_movimiento - b.id_tipo_movimiento);
  const defecto = tipos.find((t) => t.factor_multiplicador < 0) || tipos[0];
  const elegido = !forzar && previo ? previo.id_tipo_movimiento : defecto && defecto.id_tipo_movimiento;
  $("#rec-tipo").innerHTML = tipos.map((t) => {
    const [clase, icono] = t.factor_multiplicador < 0 ? ["seg-gasto", "minus"] : ["seg-ingreso", "plus"];
    return `<label class="seg-opcion ${clase}">
      <input type="radio" name="rec-tipo" value="${t.id_tipo_movimiento}" ${t.id_tipo_movimiento === elegido ? "checked" : ""}>
      <span class="seg-cara"><i data-lucide="${icono}" aria-hidden="true"></i>${escaparHtml(capitalizar(t.nombre))}</span>
    </label>`;
  }).join("");
  pintarIconos();
}

function renderCategorias() {
  const sel = $("#rec-categoria");
  const previo = sel.value;
  const tipo = tipoElegido();
  sel.innerHTML = opcionesCategorias(tipo ? tipo.nombre : "");
  if (previo && sel.querySelector(`option[value="${previo}"]`)) sel.value = previo;
}

function renderCuentas(forzar) {
  const sel = $("#rec-cuenta");
  const previo = forzar ? "" : sel.value;
  sel.innerHTML = `<option value="">Selecciona…</option>${opcionesCuentas(previo)}`;
  const activas = state.cuentas.filter((c) => c.activa);
  if (previo && sel.querySelector(`option[value="${previo}"]`)) sel.value = previo;
  else if (activas.length === 1) sel.value = String(activas[0].id_cuenta);
  $("#rec-cuenta-etiqueta").textContent = naturalezaForm() === "gasto" ? "Cuenta desde la que se paga" : "Cuenta en la que se acredita";
}

function renderFrecuencias(forzar) {
  const sel = $("#rec-frecuencia");
  const previo = forzar ? "" : sel.value;
  sel.innerHTML = state.frecuencias.map((f) =>
    `<option value="${f.id_frecuencia}">${escaparHtml(capitalizar(f.nombre))} (cada ${f.dias_intervalo} ${plural(f.dias_intervalo, "día", "días")})</option>`).join("");
  const mensual = state.frecuencias.find((f) => f.nombre.toLowerCase() === "mensual") || state.frecuencias.find((f) => f.dias_intervalo === 30);
  if (previo && sel.querySelector(`option[value="${previo}"]`)) sel.value = previo;
  else if (mensual) sel.value = String(mensual.id_frecuencia);
}

function renderAviso() {
  const tipo = tipoElegido();
  const sinCuentas = !state.cuentas.some((c) => c.activa);
  const sinCategorias = !!tipo && $("#rec-categoria").options.length <= 1;
  const items = [];
  if (sinCategorias) items.push([`Aún no tienes categorías de ${tipo.nombre}.`, "categorias", "Ir a Categorías"]);
  if (sinCuentas) items.push(["Aún no tienes cuentas activas.", "cuentas", "Ir a Cuentas"]);
  const aviso = $("#rec-aviso");
  aviso.classList.toggle("hidden", !items.length);
  aviso.innerHTML = items.map(([texto, vista, boton]) => `
    <div class="mov-aviso-item"><span>${texto}</span>
      <button type="button" class="btn btn-sm btn-ghost" data-ir-vista="${vista}">${boton}</button></div>`).join("");
  $("#rec-campos").disabled = items.length > 0;
}

/* Moneda junto al monto, ayuda de fechas y vista previa. */
function actualizarForm() {
  const cuenta = state.cuentas.find((c) => String(c.id_cuenta) === $("#rec-cuenta").value);
  const simbolo = cuenta ? simboloMoneda(cuenta.id_moneda) : "";
  $("#rec-moneda").textContent = simbolo;
  $("#rec-moneda").classList.toggle("hidden", !simbolo);

  const nat = naturalezaForm();
  const f = catalogoFrecuencia($("#rec-frecuencia").value);
  const inicio = parseFecha($("#rec-vencimiento").value);
  $("#rec-vencimiento-ayuda").textContent = inicio && f
    ? `El siguiente ${nat === "gasto" ? "pago" : "cobro"} será el ${fechaLocal(sumarDias(inicio, f.dias_intervalo))}.`
    : "";

  const monto = valorMonto($("#rec-monto"));
  const preview = $("#rec-preview");
  const completo = monto > 0 && inicio && f;
  preview.classList.toggle("hidden", !completo);
  if (completo) {
    preview.innerHTML = `Se generará un ${nat} de <strong>${escaparHtml(montoCorto(monto, simbolo))}</strong> `
      + `${escaparHtml(textoFrecuencia(f).toLowerCase())}, desde el ${fechaLocal(inicio)}.`;
  }
  $("#btn-programar").disabled = enviando;
}

/* Valores iniciales: Gasto, Mensual y primer vencimiento hoy. */
export function poblar(forzar = false) {
  renderTipos(forzar === true);
  renderCategorias();
  renderCuentas(forzar === true);
  renderFrecuencias(forzar === true);
  if (forzar === true || !$("#rec-vencimiento").value) $("#rec-vencimiento").value = fechaIso(new Date());
  renderAviso();
  actualizarForm();
}

export function entrar() {
  if (!$("#rec-vencimiento").value) $("#rec-vencimiento").value = fechaIso(new Date());
  actualizarForm();
}

function validar() {
  const ids = ["rec-categoria", "rec-cuenta", "rec-monto", "rec-vencimiento"];
  ids.forEach(limpiarError);
  const tipo = tipoElegido();
  const monto = valorMonto($("#rec-monto"));
  if (!$("#rec-categoria").value) mostrarError("rec-categoria", "Elige una categoría.");
  if (!$("#rec-cuenta").value) mostrarError("rec-cuenta", "Elige la cuenta.");
  if (!(monto > 0)) mostrarError("rec-monto", "Ingresa un monto mayor a cero.");
  if (!parseFecha($("#rec-vencimiento").value)) mostrarError("rec-vencimiento", "Indica el primer vencimiento.");
  const invalido = ids.find((id) => $(`#${id}`).getAttribute("aria-invalid") === "true");
  if (invalido || !tipo) {
    if (invalido) $(`#${invalido}`).focus();
    return null;
  }
  const cuerpo = {
    id_categoria: Number($("#rec-categoria").value),
    id_tipo_movimiento: tipo.id_tipo_movimiento,
    monto_total: monto,
    es_recurrente: true,
    id_frecuencia: Number($("#rec-frecuencia").value),
    fecha_vencimiento: $("#rec-vencimiento").value,
  };
  const descripcion = $("#rec-descripcion").value.trim();
  if (descripcion) cuerpo.descripcion = descripcion;
  return cuerpo;
}

async function crear(evento) {
  evento.preventDefault();
  if (enviando) return;
  const cuerpo = validar();
  if (!cuerpo) return;

  const idCuenta = Number($("#rec-cuenta").value);
  const nat = naturalezaForm();
  const boton = $("#btn-programar");
  enviando = true;
  boton.textContent = "Programando…";
  $("#rec-estado").textContent = "";
  actualizarForm();
  try {
    await apiFetch("/transacciones", { method: "POST", body: cuerpo });
    guardarHint(huella(cuerpo.id_tipo_movimiento, cuerpo.id_categoria, cuerpo.descripcion), idCuenta);
    mostrarToast("Recurrencia programada.", "success");
    $("#form-recurrente").reset();
    $("#rec-descripcion").value = "";
    $("#rec-monto").value = "";
    ["rec-categoria", "rec-cuenta", "rec-monto", "rec-vencimiento"].forEach(limpiarError);
    poblar(true);
    $("#rec-estado").textContent = "Recurrencia creada.";
    tabActiva = nat;
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  } finally {
    enviando = false;
    boton.textContent = "Programar recurrencia";
    actualizarForm();
    boton.focus();
  }
}

function alternarPanel(abrir) {
  const boton = $("#rec-toggle");
  const abierto = abrir === undefined ? boton.getAttribute("aria-expanded") !== "true" : abrir;
  boton.setAttribute("aria-expanded", String(abierto));
  $("#rec-toggle-texto").textContent = abierto ? "Ocultar" : "Mostrar";
  $("#rec-panel").classList.toggle("hidden", !abierto);
}

export function bind() {
  pintarIconos();
  $("#form-recurrente").addEventListener("submit", crear);
  $("#rec-tipo").addEventListener("change", () => {
    renderCategorias();
    renderCuentas(false);
    limpiarError("rec-categoria");
    renderAviso();
    actualizarForm();
  });
  $("#rec-categoria").addEventListener("change", () => limpiarError("rec-categoria"));
  $("#rec-cuenta").addEventListener("change", () => { limpiarError("rec-cuenta"); actualizarForm(); });
  $("#rec-monto").addEventListener("input", () => { limpiarError("rec-monto"); actualizarForm(); });
  $("#rec-frecuencia").addEventListener("change", actualizarForm);
  $("#rec-vencimiento").addEventListener("input", () => { limpiarError("rec-vencimiento"); actualizarForm(); });
  $("#rec-toggle").addEventListener("click", () => alternarPanel());

  // Pestañas Gastos / Ingresos con flechas.
  $$("[data-rec-tab]").forEach((b) => {
    b.addEventListener("click", () => elegirTab(b.dataset.recTab));
    b.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
        e.preventDefault();
        elegirTab(tabActiva === "gasto" ? "ingreso" : "gasto", true);
      }
    });
  });

  $("#view-recurrentes").addEventListener("click", (e) => {
    if (e.target.closest("[data-rec-reintentar]")) return cargar();
    const ir = e.target.closest("[data-rec-tab-ir]");
    if (ir) return elegirTab(ir.dataset.recTabIr);
    if (e.target.closest("[data-rec-crear]")) {
      alternarPanel(true);
      $("#rec-panel").scrollIntoView({ block: "start", behavior: "smooth" });
      const primero = $("#rec-tipo input:checked");
      if (primero) primero.focus();
    }
  });
}
