/* Feature: Administración de cuentas y monedas. */

import { apiFetch } from "../core/api.js";
import { $, abrirModal, cerrarModal, mostrarToast } from "../core/ui.js";
import { valorMonto, establecerMonto } from "../core/money.js";
import { accountCard } from "../core/components.js";
import { state, opcionesMonedas, recargarCatalogos } from "../store.js";

export function poblar() {
  $("#cuenta-moneda").innerHTML = `<option value="">Selecciona…</option>${opcionesMonedas()}`;
  $("#edit-cuenta-moneda").innerHTML = opcionesMonedas();
}

export async function cargar() {
  $("#cuentas-lista").innerHTML = state.cuentas.length
    ? state.cuentas.map((c) => accountCard(c, { acciones: true })).join("")
    : `<div class="empty">No hay cuentas.</div>`;
  $("#edit-cuenta-moneda").innerHTML = opcionesMonedas();
}

function toggleCreditos(prefix) {
  const esCredito = $(`#${prefix}-tipo`).value === "credito";
  $(`#${prefix}-credito-fields`).classList.toggle("hidden", !esCredito);
}

async function crear(evento) {
  evento.preventDefault();
  const tipo = $("#cuenta-tipo").value;
  const cuerpo = {
    id_moneda: Number($("#cuenta-moneda").value),
    nombre: $("#cuenta-nombre").value.trim(),
    tipo_cuenta: tipo,
    saldo_actual: valorMonto($("#cuenta-saldo")),
  };
  if (tipo === "credito") {
    cuerpo.cuenta_credito = {
      limite_credito: valorMonto($("#cuenta-limite")),
      dia_corte: Number($("#cuenta-corte").value),
      dia_pago_limite: Number($("#cuenta-pago").value),
    };
  }
  try {
    await apiFetch("/cuentas", { method: "POST", body: cuerpo });
    mostrarToast("Cuenta creada.", "success");
    $("#form-cuenta").reset();
    toggleCreditos("cuenta");
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

async function crearMoneda(evento) {
  evento.preventDefault();
  try {
    await apiFetch("/monedas", {
      method: "POST",
      body: { nombre: $("#moneda-nombre").value.trim(), simbolo: $("#moneda-simbolo").value.trim() },
    });
    mostrarToast("Moneda creada.", "success");
    $("#form-moneda").reset();
    await recargarCatalogos();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function abrirEdicion(id) {
  const c = state.cuentas.find((x) => x.id_cuenta === id);
  if (!c) return;
  $("#edit-cuenta-id").value = id;
  $("#edit-cuenta-nombre").value = c.nombre;
  $("#edit-cuenta-moneda").value = c.id_moneda;
  $("#edit-cuenta-tipo").value = c.tipo_cuenta;
  establecerMonto($("#edit-cuenta-saldo"), c.saldo_actual);
  const cc = c.cuenta_credito;
  establecerMonto($("#edit-cuenta-limite"), cc ? cc.limite_credito : "");
  $("#edit-cuenta-corte").value = cc ? cc.dia_corte : "";
  $("#edit-cuenta-pago").value = cc ? cc.dia_pago_limite : "";
  toggleCreditos("edit-cuenta");
  abrirModal("modal-cuenta");
}

function cerrarEdicion() { cerrarModal("modal-cuenta"); }

async function guardar(evento) {
  evento.preventDefault();
  const id = Number($("#edit-cuenta-id").value);
  const tipo = $("#edit-cuenta-tipo").value;
  const cuerpo = {
    nombre: $("#edit-cuenta-nombre").value.trim(),
    id_moneda: Number($("#edit-cuenta-moneda").value),
    tipo_cuenta: tipo,
    saldo_actual: valorMonto($("#edit-cuenta-saldo")),
  };
  if (tipo === "credito") {
    const limite = valorMonto($("#edit-cuenta-limite"));
    if (limite > 0) {
      cuerpo.cuenta_credito = {
        limite_credito: limite,
        dia_corte: Number($("#edit-cuenta-corte").value),
        dia_pago_limite: Number($("#edit-cuenta-pago").value),
      };
    }
  }
  try {
    await apiFetch(`/cuentas/${id}`, { method: "PATCH", body: cuerpo });
    mostrarToast("Cuenta actualizada.", "success");
    cerrarEdicion();
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export async function desactivar(id) {
  if (!window.confirm("¿Desactivar esta cuenta? El histórico se conserva.")) return;
  try {
    await apiFetch(`/cuentas/${id}`, { method: "DELETE" });
    mostrarToast("Cuenta desactivada.", "success");
    await recargarCatalogos();
    await cargar();
  } catch (err) {
    mostrarToast(err.message, "error");
  }
}

export function bind() {
  $("#form-cuenta").addEventListener("submit", crear);
  $("#cuenta-tipo").addEventListener("change", () => toggleCreditos("cuenta"));
  $("#form-moneda").addEventListener("submit", crearMoneda);
  $("#form-edit-cuenta").addEventListener("submit", guardar);
  $("#edit-cuenta-tipo").addEventListener("change", () => toggleCreditos("edit-cuenta"));
  $("#btn-cerrar-cuenta").addEventListener("click", cerrarEdicion);
  $("#modal-cuenta").addEventListener("click", (e) => { if (e.target.id === "modal-cuenta") cerrarEdicion(); });
}
