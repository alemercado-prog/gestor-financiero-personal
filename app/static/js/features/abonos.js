/* Feature: modal de abonos (compartido por Movimientos y Recurrentes). */

import { apiFetch } from "../core/api.js";
import { $, abrirModal, cerrarModal, mostrarToast } from "../core/ui.js";
import { formatearMonto, numero } from "../core/format.js";
import { valorMonto, establecerMonto } from "../core/money.js";
import { state, opcionesCuentas, recargarCatalogos, emitir } from "../store.js";
import { cuentaSugerida } from "./recurrentes.js";

export function abrir(idTransaccion) {
  const tx = [...state.transacciones, ...state.recurrentes].find((x) => x.id_transaccion === idTransaccion);
  state.idTransaccionAbono = idTransaccion;
  const pagado = tx ? (tx.detalles || []).reduce((a, d) => a + numero(d.monto_parcial), 0) : 0;
  const total = tx ? numero(tx.monto_total) : 0;
  $("#abono-info").textContent = tx ? (tx.descripcion || `Transacción #${idTransaccion}`) : `Transacción #${idTransaccion}`;
  $("#abono-pendiente").textContent = formatearMonto(total - pagado);
  // Recurrencias: se sugiere la cuenta habitual que se eligió al programarlas.
  const sugerida = tx && tx.es_recurrente ? cuentaSugerida(tx) : null;
  $("#abono-cuenta").innerHTML = opcionesCuentas(sugerida || "");
  establecerMonto($("#abono-monto"), total - pagado > 0 ? total - pagado : "");
  $("#abono-interes").value = "";
  abrirModal("modal-abono");
}

export function cerrar() {
  cerrarModal("modal-abono");
  state.idTransaccionAbono = null;
}

async function enviar(evento) {
  evento.preventDefault();
  const cuerpo = {
    id_cuenta: Number($("#abono-cuenta").value),
    monto_parcial: valorMonto($("#abono-monto")),
  };
  const interes = valorMonto($("#abono-interes"));
  if (interes > 0) cuerpo.monto_interes = interes;
  if (!cuerpo.id_cuenta || cuerpo.monto_parcial <= 0) {
    return mostrarToast("Completa cuenta y monto.", "error");
  }
  try {
    const tx = await apiFetch(`/transacciones/${state.idTransaccionAbono}/abonos`, { method: "POST", body: cuerpo });
    mostrarToast(`Abono registrado. Estado: ${tx.estado}.`, "success");
    cerrar();
    await recargarCatalogos();
    emitir("refrescar");
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function bind() {
  $("#form-abono").addEventListener("submit", enviar);
  $("#btn-cerrar-abono").addEventListener("click", cerrar);
  $("#modal-abono").addEventListener("click", (e) => { if (e.target.id === "modal-abono") cerrar(); });
}
