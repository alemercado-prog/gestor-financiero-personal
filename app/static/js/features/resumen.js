/* Feature: Panel (portada): gasto rápido, saldos, reporte del mes y últimos movimientos. */

import { apiFetch } from "../core/api.js";
import { $, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFecha, numero } from "../core/format.js";
import { kpi, barra } from "../core/components.js";
import { CLASE_ESTADO } from "../core/constants.js";
import { valorMonto } from "../core/money.js";
import { state, opcionesCuentas, opcionesCategorias, recargarCatalogos } from "../store.js";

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
  cat.innerHTML = opcionesCategorias("gasto");
  cta.innerHTML = opcionesCuentas(prevCta);
  // Solo restaura lo recordado si todavía existe (la cuenta o categoría pudo borrarse).
  if (prevCat && cat.querySelector(`option[value="${prevCat}"]`)) cat.value = prevCat;
  if (prevCta && cta.querySelector(`option[value="${prevCta}"]`)) cta.value = prevCta;

  const sinCuentas = !cta.options.length;
  const sinCategorias = cat.options.length <= 1;
  if (sinCuentas) cta.innerHTML = `<option value="">Sin cuentas activas</option>`;
  if (sinCategorias) cat.innerHTML = `<option value="">Sin categorías de gasto</option>`;
  const bloqueado = sinCuentas || sinCategorias;
  ["#gr-monto", "#gr-categoria", "#gr-cuenta", "#gr-descripcion", "#btn-gasto-rapido"]
    .forEach((id) => { $(id).disabled = bloqueado; });
  $("#gr-aviso").textContent = bloqueado
    ? `Para registrar un gasto crea ${sinCuentas ? "una cuenta" : "una categoría de gasto"} en Administración.`
    : "";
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
    : `<div class="empty">Sin cuentas activas. Crea una en “Cuentas”.</div>`);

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

  const cuerpo = {
    id_categoria: idCategoria,
    id_tipo_movimiento: tipo.id_tipo_movimiento,
    monto_total: monto,
    detalles: [{ id_cuenta: idCuenta, monto_parcial: monto }],
  };
  const descripcion = $("#gr-descripcion").value.trim();
  if (descripcion) cuerpo.descripcion = descripcion;

  enviando = true;
  boton.disabled = true;
  boton.textContent = "Guardando…";
  try {
    // Si falla, el monto y la descripción quedan en el formulario para reintentar.
    await apiFetch("/transacciones", { method: "POST", body: cuerpo });
    guardarUltimos({ categoria: idCategoria, cuenta: idCuenta });
    mostrarToast(`Gasto registrado: ${formatearMonto(monto)}.`, "success");
    $("#gr-monto").value = "";
    $("#gr-descripcion").value = "";
    $("#gr-monto").focus();
    // El gasto ya quedó guardado: un fallo del refresco no se reporta como error del registro.
    await recargarCatalogos().catch(() => {});
    await cargar();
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
