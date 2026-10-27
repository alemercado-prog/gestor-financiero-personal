/* Feature: Transferencias entre cuentas propias y pago de tarjeta. */

import { apiFetch } from "../core/api.js";
import { $, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, formatearFecha, numero } from "../core/format.js";
import { valorMonto } from "../core/money.js";
import {
  state, opcionesCuentas, opcionesTarjetas, nombreCuenta,
  cargarCuentas, recargarCatalogos, emitir,
} from "../store.js";

export function poblar() {
  for (const id of ["#tr-origen", "#tr-destino", "#pt-origen"]) {
    const el = $(id);
    const prev = el.value;
    el.innerHTML = opcionesCuentas(prev);
    if (prev) el.value = prev;
  }
  const pt = $("#pt-tarjeta");
  const prev = pt.value;
  pt.innerHTML = opcionesTarjetas(prev);
  if (prev) pt.value = prev;
}

export async function cargar() {
  const tipo = state.tipos.find((t) => t.nombre === "transferencia");
  const qs = tipo ? `?id_tipo_movimiento=${tipo.id_tipo_movimiento}&limit=50` : "?limit=50";
  const lista = await apiFetch("/transacciones" + qs);
  const tbody = $("#tabla-transferencias");
  if (!lista.length) {
    tbody.innerHTML = `<tr><td colspan="5"><div class="empty">Sin transferencias todavía.</div></td></tr>`;
    return;
  }
  tbody.innerHTML = lista.map((t) => {
    const origen = (t.detalles || []).find((d) => d.rol === "origen");
    const destino = (t.detalles || []).find((d) => d.rol === "destino");
    return `
      <tr>
        <td class="small">${escaparHtml(formatearFecha(t.fecha_movimiento || t.fecha_creacion))}</td>
        <td>${escaparHtml(t.descripcion || "—")}</td>
        <td>${origen ? escaparHtml(nombreCuenta(origen.id_cuenta)) : "—"}</td>
        <td>${destino ? escaparHtml(nombreCuenta(destino.id_cuenta)) : "—"}</td>
        <td class="right mono">${formatearMonto(t.monto_total)}</td>
      </tr>`;
  }).join("");
}

async function enviarTransferencia(evento) {
  evento.preventDefault();
  const cuerpo = {
    id_cuenta_origen: Number($("#tr-origen").value),
    id_cuenta_destino: Number($("#tr-destino").value),
    monto: valorMonto($("#tr-monto")),
  };
  if ($("#tr-descripcion").value.trim()) cuerpo.descripcion = $("#tr-descripcion").value.trim();
  if ($("#tr-fecha").value) cuerpo.fecha_movimiento = $("#tr-fecha").value;
  try {
    await apiFetch("/transferencias", { method: "POST", body: cuerpo });
    mostrarToast("Transferencia realizada.", "success");
    $("#form-transferencia").reset();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

async function enviarPago(evento) {
  evento.preventDefault();
  const idTarjeta = Number($("#pt-tarjeta").value);
  const cuerpo = { id_cuenta_origen: Number($("#pt-origen").value), monto: valorMonto($("#pt-monto")) };
  if ($("#pt-descripcion").value.trim()) cuerpo.descripcion = $("#pt-descripcion").value.trim();
  try {
    await apiFetch(`/tarjetas/${idTarjeta}/pagos`, { method: "POST", body: cuerpo });
    mostrarToast("Pago de tarjeta registrado.", "success");
    $("#form-pago-tarjeta").reset();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function bind() {
  $("#form-transferencia").addEventListener("submit", enviarTransferencia);
  $("#form-pago-tarjeta").addEventListener("submit", enviarPago);
}
