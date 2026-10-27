/* Componentes de render reutilizables (KPI, tarjeta de cuenta, barra). */

import { escaparHtml, formatearMonto, numero } from "./format.js";
import { ETIQUETA_TIPO_CUENTA } from "./constants.js";

export function kpi({ etiqueta, valorHtml, tono = "" }) {
  return `<div class="kpi"><div class="k">${escaparHtml(etiqueta)}</div><div class="v ${tono}">${valorHtml}</div></div>`;
}

export function barra({ nombre, valorHtml, porcentaje = 0, clase = "", nota = "" }) {
  const ancho = Math.max(2, Math.min(100, Number(porcentaje) || 0));
  return `
    <div>
      <div class="bar-head"><span>${escaparHtml(nombre)}</span><span>${valorHtml}</span></div>
      <div class="bar-track"><div class="bar-fill ${clase}" style="width:${ancho}%"></div></div>
      ${nota ? `<div class="small muted" style="margin-top:4px">${nota}</div>` : ""}
    </div>`;
}

export function accountCard(cuenta, { acciones = false } = {}) {
  const mon = cuenta.moneda || {};
  const cc = cuenta.cuenta_credito;
  const esCredito = cuenta.tipo_cuenta === "credito";
  const accionesHtml = acciones
    ? `<div class="inline" style="margin-top:6px">
         <button class="btn btn-sm btn-ghost" data-editar-cuenta="${cuenta.id_cuenta}">Editar</button>
         ${cuenta.activa ? `<button class="btn btn-sm btn-danger" data-desactivar-cuenta="${cuenta.id_cuenta}">Desactivar</button>` : ""}
       </div>`
    : "";
  return `
    <div class="account-card ${cuenta.activa ? "" : "inactive"}">
      <div class="account-top">
        <div>
          <div class="account-name">${escaparHtml(cuenta.nombre)}</div>
          <div class="account-meta">
            <span class="badge ${esCredito ? "badge-primary" : "badge-info"}">${ETIQUETA_TIPO_CUENTA[cuenta.tipo_cuenta] || cuenta.tipo_cuenta}</span>
            <span>${escaparHtml(mon.nombre || "")}</span>
            ${cuenta.activa ? "" : '<span class="badge badge-danger">Inactiva</span>'}
          </div>
        </div>
        <div class="account-balance">${formatearMonto(cuenta.saldo_actual, mon.simbolo)}</div>
      </div>
      ${esCredito && cc ? `<div class="credit-grid">
          <div><span class="k">Límite</span><span class="v">${formatearMonto(cc.limite_credito, mon.simbolo)}</span></div>
          <div><span class="k">Corte</span><span class="v">${cc.dia_corte}</span></div>
          <div><span class="k">Pago</span><span class="v">${cc.dia_pago_limite}</span></div>
        </div>` : ""}
      ${accionesHtml}
    </div>`;
}

export { numero };
