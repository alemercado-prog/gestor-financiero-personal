/* Feature: Panel (portada): gasto rápido, saldos, reporte del mes y últimos movimientos. */

import { apiFetch } from "../core/api.js";
import { $, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFecha, numero } from "../core/format.js";
import { kpi, barra } from "../core/components.js";
import { CLASE_ESTADO } from "../core/constants.js";
import { valorMonto } from "../core/money.js";
import { state, opcionesCuentas, opcionesCategorias, recargarCatalogos } from "../store.js";

const CLAVE_ULTIMOS = "gr-ultimos";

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
  if (prevCat) cat.value = prevCat;
  if (prevCta) cta.value = prevCta;
}

function desdeMes() {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-01`;
}

export async function cargar() {
  const q = `fecha_desde=${desdeMes()}`;
  const [saldos, resumen, porCat, ultimas] = await Promise.all([
    apiFetch("/reportes/saldos"),
    apiFetch("/reportes/resumen?" + q),
    apiFetch("/reportes/por-categoria?tipo=gasto&" + q),
    apiFetch("/transacciones?limit=6"),
  ]);
  const totales = saldos.totales_por_moneda;

  $("#resumen-kpis").innerHTML = totales.length
    ? totales.map((t) => kpi({
        etiqueta: `Saldo total · ${t.nombre}`,
        valorHtml: formatearMonto(t.total, t.simbolo),
        tono: numero(t.total) < 0 ? "neg" : "pos",
      })).join("")
    : `<div class="empty">Sin cuentas activas. Crea una en “Cuentas”.</div>`;

  // Barras a escala real: cada moneda se compara solo contra sí misma.
  $("#resumen-balance").innerHTML = resumen.monedas.length
    ? resumen.monedas.map((m) => {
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
    : `<div class="empty">Sin movimientos este mes.</div>`;

  $("#resumen-categorias").innerHTML = porCat.categorias.length
    ? porCat.categorias.map((c) => barra({
        nombre: c.nombre,
        valorHtml: `<strong>${formatearMonto(c.total)}</strong> · ${c.porcentaje.toFixed(1)}%`,
        porcentaje: c.porcentaje,
        clase: "gasto",
      })).join("")
    : `<div class="empty">Sin gastos este mes.</div>`;

  $("#resumen-ultimos").innerHTML = ultimas.length
    ? ultimas.map((t) => `
      <tr>
        <td class="small">${escaparHtml(formatearFecha(t.fecha_movimiento || t.fecha_creacion))}</td>
        <td>${escaparHtml(t.descripcion || "—")}</td>
        <td><span class="badge badge-primary">${escaparHtml(t.tipo_movimiento ? t.tipo_movimiento.nombre : "—")}</span></td>
        <td class="right mono">${formatearMonto(t.monto_total)}</td>
        <td><span class="badge ${CLASE_ESTADO[t.estado] || ""}">${escaparHtml(t.estado || "—")}</span></td>
      </tr>`).join("")
    : `<tr><td colspan="5"><div class="empty">Sin movimientos todavía.</div></td></tr>`;
}

async function enviarGasto(evento) {
  evento.preventDefault();
  const boton = $("#btn-gasto-rapido");
  const tipo = state.tipos.find((t) => t.nombre === "gasto");
  const monto = valorMonto($("#gr-monto"));
  const idCategoria = Number($("#gr-categoria").value);
  const idCuenta = Number($("#gr-cuenta").value);
  if (!tipo) return mostrarToast("No existe el tipo de movimiento “gasto”.", "error");
  if (monto <= 0) return mostrarToast("Ingresa un monto válido.", "error");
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

  boton.disabled = true;
  boton.textContent = "Guardando…";
  try {
    await apiFetch("/transacciones", { method: "POST", body: cuerpo });
    guardarUltimos({ categoria: idCategoria, cuenta: idCuenta });
    mostrarToast(`Gasto registrado: ${formatearMonto(monto)}.`, "success");
    $("#gr-monto").value = "";
    $("#gr-descripcion").value = "";
    await recargarCatalogos();
    await cargar();
    $("#gr-monto").focus();
  } catch (err) {
    mostrarToast(err.message, "error");
  } finally {
    boton.disabled = false;
    boton.textContent = "Registrar gasto";
  }
}

export function bind() {
  $("#form-gasto-rapido").addEventListener("submit", enviarGasto);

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
