/* Feature: Panel (portada): gasto rápido, saldos, reporte del mes y últimos movimientos. */

import { apiFetch } from "../core/api.js";
import { $, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFecha, numero } from "../core/format.js";
import { kpi, barra } from "../core/components.js";
import { CLASE_ESTADO } from "../core/constants.js";
import { valorMonto } from "../core/money.js";
import { abrirCreacion } from "./categorias.js";
import { state, opcionesCuentas, opcionesCategorias, opcionesLocales, recargarCatalogos, flattenCategorias } from "../store.js";

const CLAVE_ULTIMOS = "gr-ultimos";
const MONTO_MAXIMO = 9_999_999_999_999; // la API admite hasta 15 dígitos con 2 decimales
let enviando = false;

/* Recuerda la última cuenta y categoría (conveniencia: si falla, no pasa nada). */
function leerUltimos() {
  try { return JSON.parse(localStorage.getItem(CLAVE_ULTIMOS)) || {}; } catch (_) { return {}; }
}
function guardarUltimos(datos) {
  try { localStorage.setItem(CLAVE_ULTIMOS, JSON.stringify(datos)); } catch (_) { /* noop */ }
}

export function poblar() {
  const ultimos = leerUltimos();
  const cat = $("#gr-categoria");
  const cta = $("#gr-cuenta");
  const prevCat = cat.value || ultimos.categoria || "";
  const prevCta = cta.value || ultimos.cuenta || "";
  const local = $("#gr-local");
  const prevLocal = local.value || ultimos.local || "";
  cat.innerHTML = opcionesCategorias("gasto");
  cta.innerHTML = opcionesCuentas(prevCta);
  local.innerHTML = opcionesLocales();
  // Solo restaura lo recordado si todavía existe (la cuenta o categoría pudo borrarse).
  if (prevCat && cat.querySelector(`option[value="${prevCat}"]`)) cat.value = prevCat;
  if (prevCta && cta.querySelector(`option[value="${prevCta}"]`)) cta.value = prevCta;
  if (prevLocal && local.querySelector(`option[value="${prevLocal}"]`)) local.value = prevLocal;

  if (!cta.options.length) cta.innerHTML = `<option value="">Sin cuentas activas</option>`;
  if (cat.options.length <= 1) cat.innerHTML = `<option value="">Sin categorías de gasto</option>`;

  // Gasto rápido solo se habilita con la configuración inicial completa.
  const completa = pasosCompletos();
  if (setupAbierto()) completa ? cerrarSetup() : pintarSetup();
  ["#gr-monto", "#gr-categoria", "#gr-cuenta", "#gr-local", "#gr-descripcion", "#btn-gasto-rapido"]
    .forEach((id) => { $(id).disabled = !completa; });
  $("#gr-aviso").textContent = completa ? "" : "Completá la configuración inicial para registrar gastos.";
}

/* ------------------- Modal de configuración inicial ---------------------- */
// Solo navega: desde el modal no se crea nada. Usa los datos ya cargados en el store
// (sin requests extra).
const PASOS = [
  {
    vista: "categorias", boton: "Ir a Categorías",
    titulo: "Crear categorías de gasto",
    detalle: "Las categorías ordenan tus gastos (Supermercado, Transporte, Salud…). Hay sugeridas para agregar con un clic.",
    completo: () => flattenCategorias(state.categorias).some((c) => c.tipo === "gasto"),
  },
  {
    vista: "cuentas", boton: "Ir a Cuentas",
    titulo: "Crear una cuenta",
    detalle: "Es de donde sale el dinero de cada gasto: efectivo, banco o tarjeta.",
    completo: () => state.cuentas.some((c) => c.activa),
  },
];

let focoPrevio = null;

const pasosCompletos = () => PASOS.every((p) => p.completo());
const setupAbierto = () => !$("#setup-modal").classList.contains("hidden");

function pasoHtml(paso, indice, hecho) {
  const numero = hecho
    ? `<i data-lucide="check" aria-hidden="true"></i><span class="visually-hidden">Completado</span>`
    : `<span aria-hidden="true">${indice + 1}</span><span class="visually-hidden">Paso ${indice + 1}, pendiente</span>`;
  const boton = hecho ? "" : `<button type="button" class="btn btn-primary" data-ir-vista="${paso.vista}">${paso.boton}</button>`;
  return `
    <li class="sm-paso ${hecho ? "completo" : "pendiente"}">
      <span class="sm-numero">${numero}</span>
      <span class="sm-texto"><strong>${paso.titulo}</strong><span>${paso.detalle}</span></span>
      ${boton}
    </li>`;
}

function pintarSetup() {
  const estados = PASOS.map((p) => p.completo());
  const hechos = estados.filter(Boolean).length;
  $("#setup-progreso").innerHTML = `${hechos} de ${PASOS.length}<span class="visually-hidden"> pasos completados</span>`;
  $("#setup-barra").style.setProperty("--avance", String(hechos / PASOS.length));
  $("#setup-pasos").innerHTML = PASOS.map((p, i) => pasoHtml(p, i, estados[i])).join("");
  if (window.lucide) window.lucide.createIcons();
}

function abrirSetup() {
  if (setupAbierto()) return;
  focoPrevio = document.activeElement;
  pintarSetup();
  $("#setup-modal").classList.remove("hidden");
  document.body.classList.add("modal-abierto");
  $(".app-shell").inert = true; // el fondo no recibe foco ni clics mientras está abierto
  const primero = $("#setup-pasos [data-ir-vista]") || $("#setup-mas-tarde");
  primero.focus();
}

function cerrarSetup(devolverFoco = true) {
  if (!setupAbierto()) return;
  $("#setup-modal").classList.add("hidden");
  document.body.classList.remove("modal-abierto");
  $(".app-shell").inert = false;
  if (devolverFoco && focoPrevio && document.contains(focoPrevio) && focoPrevio.focus) focoPrevio.focus();
  focoPrevio = null;
}

/* Se llama cada vez que se entra al Panel: reaparece mientras falte algún paso. */
export function entrar() {
  if (!pasosCompletos()) abrirSetup();
}

/* Foco atrapado: Tab recorre solo los botones del modal. */
function atraparTab(e) {
  const botones = [...document.querySelectorAll("#setup-modal button:not([disabled])")];
  if (!botones.length) return;
  const i = botones.indexOf(document.activeElement);
  const siguiente = i === -1 ? 0 : (i + (e.shiftKey ? -1 : 1) + botones.length) % botones.length;
  e.preventDefault();
  botones[siguiente].focus();
}

function desdeMes() {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-01`;
}

const errorHtml = (err) => `
  <div class="empty">
    <p>${escaparHtml(err && err.message ? err.message : "No se pudo cargar.")}</p>
    <button type="button" class="btn btn-sm btn-ghost" data-reintentar-panel style="margin-top:8px">Reintentar</button>
  </div>`;

function pintar(destino, resultado, render) {
  $(destino).innerHTML = resultado.status === "fulfilled" ? render(resultado.value) : errorHtml(resultado.reason);
}

export async function cargar() {
  const q = `fecha_desde=${desdeMes()}`;
  // Cada sección falla por separado: un reporte caído no deja el panel en blanco.
  const [saldos, resumen, porCat, ultimas] = await Promise.allSettled([
    apiFetch("/reportes/saldos"),
    apiFetch("/reportes/resumen?" + q),
    apiFetch("/reportes/por-categoria?tipo=gasto&" + q),
    apiFetch("/transacciones?limit=6"),
  ]);

  pintar("#resumen-kpis", saldos, (d) => d.totales_por_moneda.length
    ? d.totales_por_moneda.map((t) => kpi({
        etiqueta: `Saldo total · ${t.nombre}`,
        valorHtml: formatearMonto(t.total, t.simbolo),
        tono: numero(t.total) < 0 ? "neg" : "pos",
      })).join("")
    : "");

  // Barras a escala real: cada moneda se compara solo contra sí misma.
  pintar("#resumen-balance", resumen, (d) => d.monedas.length
    ? d.monedas.map((m) => {
        const max = Math.max(numero(m.ingresos), numero(m.gastos), 1);
        return barra({
          nombre: `Ingresos · ${m.simbolo}`,
          valorHtml: `<strong>${formatearMonto(m.ingresos, m.simbolo)}</strong>`,
          porcentaje: (numero(m.ingresos) / max) * 100,
          clase: "ingreso",
        }) + barra({
          nombre: `Gastos · ${m.simbolo}`,
          valorHtml: `<strong>${formatearMonto(m.gastos, m.simbolo)}</strong>`,
          porcentaje: (numero(m.gastos) / max) * 100,
          clase: "gasto",
        });
      }).join("")
    : `<div class="empty">Sin movimientos este mes.</div>`);

  pintar("#resumen-categorias", porCat, (d) => d.categorias.length
    ? d.categorias.map((c) => barra({
        nombre: c.nombre,
        valorHtml: `<strong>${formatearMonto(c.total)}</strong> · ${numero(c.porcentaje).toFixed(1)}%`,
        porcentaje: c.porcentaje,
        clase: "gasto",
      })).join("")
    : `<div class="empty">Sin gastos este mes.</div>`);

  pintar("#resumen-ultimos", ultimas, (lista) => lista.length
    ? lista.map((t) => `
      <tr>
        <td class="small">${escaparHtml(formatearFecha(t.fecha_movimiento || t.fecha_creacion))}</td>
        <td class="wrap">${escaparHtml(t.descripcion || "—")}</td>
        <td><span class="badge badge-primary">${escaparHtml(t.tipo_movimiento ? t.tipo_movimiento.nombre : "—")}</span></td>
        <td class="right mono">${formatearMonto(t.monto_total)}</td>
        <td><span class="badge ${CLASE_ESTADO[t.estado] || ""}">${escaparHtml(t.estado || "—")}</span></td>
      </tr>`).join("")
    : `<tr><td colspan="5"><div class="empty">Sin movimientos todavía.</div></td></tr>`);
}

async function enviarGasto(evento) {
  evento.preventDefault();
  if (enviando) return;
  const boton = $("#btn-gasto-rapido");
  const tipo = state.tipos.find((t) => t.nombre === "gasto");
  const monto = valorMonto($("#gr-monto"));
  const idCategoria = Number($("#gr-categoria").value);
  const idCuenta = Number($("#gr-cuenta").value);
  if (!tipo) return mostrarToast("No existe el tipo de movimiento “gasto”.", "error");
  if (monto <= 0) return mostrarToast("Ingresa un monto válido.", "error");
  if (monto > MONTO_MAXIMO) return mostrarToast("El monto es demasiado grande.", "error");
  if (!idCategoria) return mostrarToast("Selecciona una categoría.", "error");
  if (!idCuenta) return mostrarToast("Selecciona la cuenta con la que pagaste.", "error");

  const idLocal = Number($("#gr-local").value) || null;
  const cuerpo = {
    id_categoria: idCategoria,
    id_tipo_movimiento: tipo.id_tipo_movimiento,
    monto_total: monto,
    detalles: [{ id_cuenta: idCuenta, monto_parcial: monto }],
  };
  if (idLocal) cuerpo.id_local = idLocal;
  const descripcion = $("#gr-descripcion").value.trim();
  if (descripcion) cuerpo.descripcion = descripcion;

  enviando = true;
  boton.disabled = true;
  boton.textContent = "Guardando…";
  try {
    // Si falla, el monto y la descripción quedan en el formulario para reintentar.
    const creado = await apiFetch("/transacciones", { method: "POST", body: cuerpo });
    guardarUltimos({ categoria: idCategoria, cuenta: idCuenta, local: idLocal || "" });
    mostrarToast(`Gasto registrado: ${formatearMonto(monto)}.`, "success");
    $("#gr-monto").value = "";
    $("#gr-descripcion").value = "";
    $("#gr-monto").focus();
    // El gasto ya quedó guardado: un fallo del refresco no se reporta como error del registro.
    await recargarCatalogos().catch(() => {});
    await cargar();
    if (creado && creado.aviso_local) mostrarToast(creado.aviso_local, "warning", 0);
  } catch (err) {
    mostrarToast(err.message, "error");
  } finally {
    enviando = false;
    boton.disabled = false;
    boton.textContent = "Registrar gasto";
  }
}

export function bind() {
  $("#form-gasto-rapido").addEventListener("submit", enviarGasto);

  // "+" junto a Categoría: abre el modal de nueva categoría y deja seleccionada la creada.
  $("#gr-nueva-cat").addEventListener("click", (e) => {
    abrirCreacion({
      volverA: e.currentTarget,
      alCrear: (categoria) => {
        const select = $("#gr-categoria");
        if (select.querySelector(`option[value="${categoria.id_categoria}"]`)) select.value = String(categoria.id_categoria);
      },
    });
  });

  // Modal de configuración inicial: X, "Más tarde", Escape y los botones de los pasos (que navegan).
  $("#setup-cerrar").addEventListener("click", () => cerrarSetup());
  $("#setup-mas-tarde").addEventListener("click", () => cerrarSetup());
  $("#setup-pasos").addEventListener("click", (e) => {
    if (e.target.closest("[data-ir-vista]")) cerrarSetup(false); // la navegación la resuelve app.js
  });
  document.addEventListener("keydown", (e) => {
    if (!setupAbierto()) return;
    if (e.key === "Escape") { e.preventDefault(); cerrarSetup(); }
    else if (e.key === "Tab") atraparTab(e);
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-reintentar-panel]")) cargar();
  });

  // Atajo "N": ir al panel y enfocar el monto (salvo que se esté escribiendo).
  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement;
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    e.preventDefault();
    document.querySelector('[data-view="resumen"]').click();
    setTimeout(() => $("#gr-monto").focus(), 0);
  });
}
