/* Gráficos de reportes en SVG/HTML propio (sin dependencias). */

import { escaparHtml, formatearMonto, numero } from "./format.js";

/* Iconos de Heroicons v2 (outline, 24px, MIT). https://heroicons.com */
const ICONOS = {
  "chart-pie": "M10.5 6a7.5 7.5 0 1 0 7.5 7.5h-7.5V6ZM13.5 10.5H21A7.5 7.5 0 0 0 13.5 3v7.5Z",
  "chart-bar": "M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z",
  "building-library": "M12 21v-8.25M15.75 21v-8.25M8.25 21v-8.25M3 9l9-6 9 6m-1.5 12V10.332A48.36 48.36 0 0 0 12 9.75c-2.551 0-5.056.2-7.5.582V21M3 21h18M12 6.75h.008v.008H12V6.75Z",
  "credit-card": "M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 0 0 2.25-2.25V6.75A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25v10.5A2.25 2.25 0 0 0 4.5 19.5Z",
};

export function icono(nombre) {
  return `<svg class="rp-ico" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true" width="20" height="20"><path stroke-linecap="round" stroke-linejoin="round" d="${ICONOS[nombre]}"/></svg>`;
}

const compacto = new Intl.NumberFormat("es-PY", { notation: "compact", maximumFractionDigits: 1 });

/* Límite superior "redondo" para el eje Y. */
function techo(max) {
  if (max <= 0) return 1;
  const pot = 10 ** Math.floor(Math.log10(max));
  const f = max / pot;
  const paso = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return paso * pot;
}

/* ------------------- Barras horizontales (categorías, saldos) ------------ */
export function barrasH(items, { clase = "" } = {}) {
  const max = Math.max(...items.map((i) => Math.abs(i.valor)), 0);
  return `<div class="rp-bars">${items.map((i) => {
    const ancho = max > 0 ? Math.max(1.5, (Math.abs(i.valor) / max) * 100) : 0;
    const neg = i.valor < 0 ? " neg" : "";
    return `
      <div class="rp-bar-row">
        <div class="rp-bar-head"><span>${escaparHtml(i.nombre)}</span><span class="mono">${i.etiqueta}</span></div>
        <div class="rp-track"><div class="rp-fill ${clase}${neg}" style="width:${ancho}%"></div></div>
        ${i.nota ? `<div class="small muted">${i.nota}</div>` : ""}
      </div>`;
  }).join("")}</div>`;
}

/* ------------------------------- Dona ------------------------------------ */
export function dona(items, { total, etiquetaTotal = "Total" } = {}) {
  const R = 52;
  const C = 2 * Math.PI * R;
  let acumulado = 0;
  const arcos = items.map((i, idx) => {
    const largo = (i.valor / total) * C;
    const arco = `<circle class="rp-arco rp-c${idx % 7}" cx="70" cy="70" r="${R}" fill="none" stroke-width="22"
      stroke-dasharray="${largo} ${C - largo}" stroke-dashoffset="${-acumulado}" transform="rotate(-90 70 70)"><title>${escaparHtml(i.nombre)}: ${escaparHtml(i.etiqueta)}</title></circle>`;
    acumulado += largo;
    return arco;
  }).join("");
  const leyenda = items.map((i, idx) => `
    <li><span class="rp-dot rp-c${idx % 7}"></span><span class="rp-leg-n">${escaparHtml(i.nombre)}</span><span class="mono">${i.etiqueta}</span></li>`).join("");
  return `
    <div class="rp-dona">
      <svg viewBox="0 0 140 140" width="160" height="160" role="img" aria-label="${escaparHtml(etiquetaTotal)}">${arcos}
        <text x="70" y="66" text-anchor="middle" class="rp-dona-k">${escaparHtml(etiquetaTotal)}</text>
        <text x="70" y="84" text-anchor="middle" class="rp-dona-v">${compacto.format(total)}</text>
      </svg>
      <ul class="rp-leyenda">${leyenda}</ul>
    </div>`;
}

/* --------------------- Barras agrupadas por mes -------------------------- */
export function barrasMensual(meses, simbolo) {
  const W = 640, H = 240, L = 54, B = 28, T = 12, R = 8;
  const alto = H - T - B;
  const ancho = W - L - R;
  const max = techo(Math.max(...meses.flatMap((m) => [numero(m.ingresos), numero(m.gastos)]), 0));
  const y = (v) => T + alto - (v / max) * alto;
  const grupo = ancho / meses.length;
  const bw = Math.min(26, grupo / 3);

  const rejilla = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const v = max * f;
    return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="rp-rej"/>
            <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="rp-eje">${compacto.format(v)}</text>`;
  }).join("");

  const barras = meses.map((m, i) => {
    const cx = L + grupo * i + grupo / 2;
    const ing = numero(m.ingresos), gas = numero(m.gastos);
    return `
      <rect class="rp-ingreso" x="${cx - bw - 1}" y="${y(ing)}" width="${bw}" height="${T + alto - y(ing)}" rx="3"><title>Ingresos ${escaparHtml(m.mes)}: ${escaparHtml(formatearMonto(ing, simbolo))}</title></rect>
      <rect class="rp-gasto" x="${cx + 1}" y="${y(gas)}" width="${bw}" height="${T + alto - y(gas)}" rx="3"><title>Gastos ${escaparHtml(m.mes)}: ${escaparHtml(formatearMonto(gas, simbolo))}</title></rect>
      <text x="${cx}" y="${H - 8}" text-anchor="middle" class="rp-eje">${escaparHtml(m.mes.slice(2).replace("-", "/"))}</text>`;
  }).join("");

  return `
    <svg viewBox="0 0 ${W} ${H}" class="rp-svg" role="img" aria-label="Ingresos y gastos por mes en ${escaparHtml(simbolo)}">${rejilla}${barras}</svg>
    <div class="rp-leyenda-h"><span><i class="rp-dot rp-ingreso"></i>Ingresos</span><span><i class="rp-dot rp-gasto"></i>Gastos</span></div>`;
}

/* ------------------------- Deuda de tarjeta ------------------------------ */
export function barraTarjeta(t) {
  const limite = numero(t.limite_credito);
  const deuda = Math.max(0, numero(t.deuda));
  const uso = limite > 0 ? Math.min(100, (deuda / limite) * 100) : 0;
  const alerta = uso >= 80 ? " alta" : "";
  return `
    <div class="rp-bar-row">
      <div class="rp-bar-head"><span>${escaparHtml(t.nombre)}</span><span class="mono">${uso.toFixed(0)}% usado</span></div>
      <div class="rp-track"><div class="rp-fill deuda${alerta}" style="width:${Math.max(deuda > 0 ? 1.5 : 0, uso)}%"></div></div>
      <div class="small muted">Deuda ${formatearMonto(deuda, t.simbolo)} de ${formatearMonto(limite, t.simbolo)} · Disponible ${formatearMonto(t.disponible, t.simbolo)}</div>
      <div class="small muted">Corte día ${t.dia_corte} · Pago día ${t.dia_pago_limite}</div>
    </div>`;
}
