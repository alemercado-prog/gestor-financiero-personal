/* Feature: Tarjetas de crédito (situación + pago desde modal). */

import { apiFetch } from "../core/api.js";
import { $, abrirModal, cerrarModal, mostrarToast } from "../core/ui.js";
import { escaparHtml, formatearMonto, numero } from "../core/format.js";
import { valorMonto, establecerMonto } from "../core/money.js";
import { state, opcionesCuentas, recargarCatalogos } from "../store.js";

export function poblar() {
  const el = $("#pago-origen");
  const prev = el.value;
  el.innerHTML = opcionesCuentas(prev);
  if (prev) el.value = prev;
}

export async function cargar() {
  const rep = await apiFetch("/reportes/tarjetas");
  state.tarjetas = rep.tarjetas;
  const cont = $("#tarjetas-lista");
  if (!rep.tarjetas.length) {
    cont.innerHTML = `<div class="empty">No tienes tarjetas de crédito. Crea una en “Cuentas”.</div>`;
    return;
  }
  cont.innerHTML = rep.tarjetas.map((t) => `
    <div class="kpi">
      <div class="k">${escaparHtml(t.nombre)} · ${escaparHtml(t.simbolo)}</div>
      <div class="v ${numero(t.deuda) > 0 ? "neg" : "pos"}">${formatearMonto(t.deuda, t.simbolo)}
        <span class="small muted" style="font-weight:400">deuda</span></div>
      <div class="small muted" style="margin:8px 0">
        Límite: <strong>${formatearMonto(t.limite_credito, t.simbolo)}</strong><br>
        Disponible: <strong>${formatearMonto(t.disponible, t.simbolo)}</strong><br>
        Consumo período: <strong>${formatearMonto(t.consumo_periodo, t.simbolo)}</strong><br>
        Pagos: <strong>${formatearMonto(t.pagos_periodo, t.simbolo)}</strong><br>
        Corte: <strong>${t.dia_corte}</strong> · Pago: <strong>${t.dia_pago_limite}</strong>
      </div>
      <button class="btn btn-sm btn-primary btn-block" data-pagar="${t.id_cuenta}" data-deuda="${t.deuda}" data-nombre="${escaparHtml(t.nombre)}">Pagar tarjeta</button>
    </div>`).join("");
}

export function abrirPago(idTarjeta, deuda, nombre) {
  $("#pago-tarjeta").value = idTarjeta;
  $("#pago-info").textContent = `${nombre} · deuda actual ${formatearMonto(deuda)}`;
  establecerMonto($("#pago-monto"), numero(deuda) > 0 ? deuda : "");
  $("#pago-origen").innerHTML = opcionesCuentas();
  abrirModal("modal-pago");
}

function cerrarPago() { cerrarModal("modal-pago"); }

async function enviarPago(evento) {
  evento.preventDefault();
  const idTarjeta = Number($("#pago-tarjeta").value);
  const cuerpo = { id_cuenta_origen: Number($("#pago-origen").value), monto: valorMonto($("#pago-monto")) };
  if ($("#pago-descripcion").value.trim()) cuerpo.descripcion = $("#pago-descripcion").value.trim();
  try {
    await apiFetch(`/tarjetas/${idTarjeta}/pagos`, { method: "POST", body: cuerpo });
    mostrarToast("Pago de tarjeta registrado.", "success");
    cerrarPago();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function bind() {
  $("#form-pago").addEventListener("submit", enviarPago);
  $("#btn-cerrar-pago").addEventListener("click", cerrarPago);
  $("#modal-pago").addEventListener("click", (e) => { if (e.target.id === "modal-pago") cerrarPago(); });
}
