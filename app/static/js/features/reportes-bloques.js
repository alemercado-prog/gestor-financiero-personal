/* Reportes: renderizado de cada bloque (KPIs, tendencia, categorías, insights, tarjetas, cuentas). */

import { escaparHtml } from "../core/format.js";
import { ETIQUETA_TIPO_CUENTA } from "../core/constants.js";
import { fmt, fmtCompacto, color, paleta, dibujar, destruir, hayChart } from "../core/charts.js";
import { hoyLocal, proximaFecha, diasEntre, fechaCorta, textoDias } from "./tarjetas.js";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const pct1 = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 1 });
const n = (v) => Number(v || 0);
const e = escaparHtml;

/* ------------------------------ Variaciones ------------------------------ */
/* `sube` indica si un aumento es bueno (ingresos, balance) o malo (gastos). Nunca solo color: flecha + signo + texto. */
function variacion(v, simbolo, { aumentoEs = "bueno", compacta = false } = {}) {
  if (!v) return "";
  const dif = n(v.diferencia);
  if (dif === 0) return '<span class="rp-var neutro">＝ Sin cambios</span>';
  const sube = dif > 0;
  const bueno = aumentoEs === "bueno" ? sube : !sube;
  const signo = sube ? "+" : "−";
  const porc = v.porcentaje == null ? "nuevo" : `${signo}${pct1.format(Math.abs(v.porcentaje))}%`;
  const texto = compacta ? porc : `${signo}${fmt(Math.abs(dif), simbolo)} (${porc})`;
  const aria = `${sube ? "Subió" : "Bajó"} ${fmt(Math.abs(dif), simbolo)}${v.porcentaje == null ? "" : `, ${pct1.format(Math.abs(v.porcentaje))}%`} contra el período anterior`;
  return `<span class="rp-var ${bueno ? "bueno" : "malo"}" aria-label="${e(aria)}"><span aria-hidden="true">${sube ? "▲" : "▼"}</span> ${e(texto)}</span>`;
}

/* ============================== KPIs ====================================== */
function kpiHtml({ etiqueta, valor, tono = "", variacionHtml = "", nota = "" }) {
  return `<div class="rp-kpi"><div class="rp-kpi-et">${e(etiqueta)}</div>
    <div class="rp-kpi-v ${tono}">${valor}</div>
    ${variacionHtml ? `<div class="rp-kpi-var">${variacionHtml}</div>` : ""}
    ${nota ? `<div class="rp-kpi-nota">${nota}</div>` : ""}</div>`;
}

export function pintarKpis(cuerpo, k, ctx) {
  const s = k.simbolo;
  const a = k.actual;
  const ant = k.anterior;
  const v = k.variaciones;
  const tasa = a.tasa_ahorro;
  const tasaAnt = ant ? ant.tasa_ahorro : null;
  let varTasa = "";
  if (ant && tasa != null && tasaAnt != null) {
    const dif = (tasa - tasaAnt) * 100;
    varTasa = dif === 0 ? '<span class="rp-var neutro">＝ Sin cambios</span>'
      : `<span class="rp-var ${dif > 0 ? "bueno" : "malo"}" aria-label="${dif > 0 ? "Subió" : "Bajó"} ${pct1.format(Math.abs(dif))} puntos contra el período anterior"><span aria-hidden="true">${dif > 0 ? "▲" : "▼"}</span> ${dif > 0 ? "+" : "−"}${pct1.format(Math.abs(dif))} pts</span>`;
  }
  const varProm = ant ? variacion({
    diferencia: n(a.gasto_promedio_diario) - n(ant.gasto_promedio_diario),
    porcentaje: n(ant.gasto_promedio_diario) ? ((n(a.gasto_promedio_diario) - n(ant.gasto_promedio_diario)) / n(ant.gasto_promedio_diario)) * 100 : null,
  }, s, { aumentoEs: "malo" }) : "";
  const p = k.proyeccion;
  const cierraEnRojo = p && n(p.ingresos_mes) > 0 && n(p.proyeccion) > n(p.ingresos_mes);

  cuerpo.innerHTML = `<div class="rp-kpis">
    ${kpiHtml({ etiqueta: "Ingresos", valor: fmt(a.ingresos, s), tono: "pos", variacionHtml: variacion(v && v.ingresos, s, { aumentoEs: "bueno" }) })}
    ${kpiHtml({ etiqueta: "Gastos", valor: fmt(a.gastos, s), tono: "neg", variacionHtml: variacion(v && v.gastos, s, { aumentoEs: "malo" }) })}
    ${kpiHtml({ etiqueta: "Balance", valor: fmt(a.balance, s), tono: n(a.balance) < 0 ? "neg" : "pos", variacionHtml: variacion(v && v.balance, s, { aumentoEs: "bueno" }) })}
    ${kpiHtml({ etiqueta: "Tasa de ahorro", valor: tasa == null ? "—" : `${pct1.format(tasa * 100)}%`, tono: tasa != null && tasa < 0 ? "neg" : "", variacionHtml: varTasa, nota: tasa == null ? "Sin ingresos en el período" : "Balance sobre ingresos" })}
    ${kpiHtml({ etiqueta: "Gasto promedio diario", valor: fmt(a.gasto_promedio_diario, s), variacionHtml: varProm, nota: `${a.dias_transcurridos} ${a.dias_transcurridos === 1 ? "día" : "días"} considerados` })}
    ${p ? kpiHtml({
      etiqueta: "Proyección de gasto a fin de mes", valor: fmt(p.proyeccion, s), tono: cierraEnRojo ? "neg" : "",
      nota: `${e(fmt(p.promedio_diario, s))} por día · ${p.dias_transcurridos} de ${p.dias_mes} días`
        + (cierraEnRojo ? ' <strong class="rp-aviso">Supera tus ingresos del mes</strong>' : ""),
    }) : ""}
  </div>
  <p class="rp-comparado small muted">Suma lo efectivamente pagado o cobrado; los movimientos pendientes no se incluyen hasta que se abonan.
    ${ant ? `Comparado con ${e(rangoTexto(ant.desde, ant.hasta))} (${ant.dias} ${ant.dias === 1 ? "día" : "días"}).` : ""}</p>`;
}

const fechaLarga = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MESES[m - 1]} ${y}`; };
const rangoTexto = (d, h) => `${fechaLarga(d)} – ${fechaLarga(h)}`;
export { rangoTexto };

/* ============================ Gráficos: envoltura ========================= */
function envoltura(id, ariaLabel, tabla, altura = "") {
  return `<div class="rp-grafico">
    <div class="rp-grafico-barra"><button type="button" class="btn btn-sm btn-ghost" data-rp-tabla="${id}" aria-pressed="false" aria-controls="${id}-tabla">Ver como tabla</button></div>
    <div class="rp-lienzo ${altura}" id="${id}-lienzo"><canvas id="${id}" role="img" aria-label="${e(ariaLabel)}"></canvas></div>
    <div class="rp-tabla hidden" id="${id}-tabla">${tabla}</div>
  </div>`;
}

function tabla(titulos, filas, claseNum = []) {
  return `<div class="table-wrap"><table class="table rp-tabla-datos">
    <thead><tr>${titulos.map((t, i) => `<th scope="col"${claseNum.includes(i) ? ' class="right"' : ""}>${e(t)}</th>`).join("")}</tr></thead>
    <tbody>${filas.map((f) => `<tr>${f.map((c, i) => `<td${claseNum.includes(i) ? ' class="right mono"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody>
  </table></div>`;
}

const sinGraficos = '<p class="muted small">No se pudo cargar la librería de gráficos; usa la vista como tabla.</p>';

/* ====================== Tendencia mensual (barras + balance) ============== */
export function mesesDelGrafico(hasta, cantidad = 6) {
  const [y, m] = hasta.split("-").map(Number);
  const lista = [];
  for (let i = cantidad - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    const clave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    lista.push({ clave, etiqueta: `${MESES[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, anio: d.getFullYear(), mes: d.getMonth() });
  }
  return lista;
}

export function pintarMensual(cuerpo, datos, ctx) {
  const s = ctx.simbolo;
  const lista = mesesDelGrafico(ctx.hasta).map((m) => {
    const f = datos.meses.find((x) => x.mes === m.clave);
    return { ...m, ingresos: n(f && f.ingresos), gastos: n(f && f.gastos), balance: n(f && f.balance) };
  });
  const aria = `Gráfico de barras agrupadas: ingresos y gastos de los últimos ${lista.length} meses, con la línea de balance. `
    + lista.map((m) => `${m.etiqueta}: ingresos ${fmt(m.ingresos, s)}, gastos ${fmt(m.gastos, s)}`).join("; ");
  const filas = lista.map((m) => [e(m.etiqueta), fmt(m.ingresos, s), fmt(m.gastos, s), fmt(m.balance, s),
    `<button type="button" class="btn btn-sm btn-ghost" data-rp-mes="${m.clave}">Ver mes</button>`]);
  cuerpo.innerHTML = (hayChart() ? "" : sinGraficos)
    + envoltura("rp-g-mensual", aria, tabla(["Mes", "Ingresos", "Gastos", "Balance", ""], filas, [1, 2, 3]))
    + '<p class="small muted rp-pista">Haz clic en un mes para aplicarlo como rango.</p>';

  const canvas = document.getElementById("rp-g-mensual");
  dibujar(canvas, {
    type: "bar",
    data: {
      labels: lista.map((m) => m.etiqueta),
      datasets: [
        { label: "Ingresos", data: lista.map((m) => m.ingresos), backgroundColor: color("--success"), borderRadius: 4, order: 2 },
        { label: "Gastos", data: lista.map((m) => m.gastos), backgroundColor: color("--danger"), borderRadius: 4, order: 2 },
        { type: "line", label: "Balance", data: lista.map((m) => m.balance), borderColor: color("--primary"), backgroundColor: color("--primary"), tension: 0.25, pointRadius: 4, order: 1 },
      ],
    },
    options: {
      interaction: { mode: "index", intersect: false },
      scales: { y: { ticks: { callback: (v) => fmtCompacto(v) } } },
      plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmt(c.parsed.y, s)}` } } },
      onClick: (evt, _el, chart) => {
        const puntos = chart.getElementsAtEventForMode(evt, "index", { intersect: false }, true);
        if (puntos.length) ctx.aplicarMes(lista[puntos[0].index]);
      },
      onHover: (evt, el) => { evt.native.target.style.cursor = el.length ? "pointer" : "default"; },
    },
  });
}

/* ==================== Gasto acumulado vs período anterior ================= */
export function pintarAcumulado(cuerpo, datos, ctx) {
  const s = datos.simbolo;
  const actual = datos.actual;
  const anterior = datos.anterior;
  const largo = Math.max(actual.length, anterior ? anterior.length : 0);
  const dias = Array.from({ length: largo }, (_, i) => i + 1);
  const valor = (arr, i) => (arr && arr[i] ? n(arr[i].acumulado) : null);

  let resumen = "";
  if (anterior && actual.length) {
    const i = Math.min(actual.length, anterior.length) - 1;
    const dif = n(actual[actual.length - 1].acumulado) - n(anterior[i].acumulado);
    resumen = dif === 0
      ? `Vas igual que el período anterior al día ${actual.length}.`
      : `Al día ${actual.length} vas <strong class="${dif > 0 ? "rp-malo" : "rp-bueno"}">${dif > 0 ? "▲ por encima" : "▼ por debajo"}</strong> del ritmo anterior por ${e(fmt(Math.abs(dif), s))}.`;
  }
  const aria = `Gráfico de líneas: gasto acumulado día a día${anterior ? " contra el período anterior" : ""}. `
    + (actual.length ? `Acumulado actual al día ${actual.length}: ${fmt(actual[actual.length - 1].acumulado, s)}.` : "Sin gastos.");
  const filas = dias.map((d, i) => [`Día ${d}`, actual[i] ? fmt(actual[i].acumulado, s) : "—", anterior ? (anterior[i] ? fmt(anterior[i].acumulado, s) : "—") : "—"]);
  cuerpo.innerHTML = (hayChart() ? "" : sinGraficos)
    + `<p class="rp-resumen-linea" aria-live="polite">${resumen || "&nbsp;"}</p>`
    + envoltura("rp-g-acumulado", aria, tabla(["Día", "Período actual", "Período anterior"], filas, [1, 2]));

  dibujar(document.getElementById("rp-g-acumulado"), {
    type: "line",
    data: {
      labels: dias.map((d) => `Día ${d}`),
      datasets: [
        { label: "Período actual", data: dias.map((_, i) => valor(actual, i)), borderColor: color("--primary"), backgroundColor: color("--primary-soft"), fill: true, tension: 0.2, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2.5 },
        ...(anterior ? [{ label: "Período anterior", data: dias.map((_, i) => valor(anterior, i)), borderColor: color("--muted"), borderDash: [6, 4], tension: 0.2, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2 }] : []),
      ],
    },
    options: {
      interaction: { mode: "index", intersect: false },
      scales: { y: { beginAtZero: true, ticks: { callback: (v) => fmtCompacto(v) } }, x: { ticks: { maxTicksLimit: 8 } } },
      plugins: {
        tooltip: {
          callbacks: {
            label: (c) => {
              const fuente = c.datasetIndex === 0 ? actual : anterior;
              const f = fuente && fuente[c.dataIndex] ? ` (${fechaCorta(new Date(`${fuente[c.dataIndex].fecha}T00:00:00`))})` : "";
              return `${c.dataset.label}${f}: ${fmt(c.parsed.y, s)}`;
            },
          },
        },
      },
    },
  });
}

/* ============================ Desglose por categoría ====================== */
const MAX_PORCIONES = 7;

export function ordenarCategorias(lista, orden) {
  const copia = [...lista];
  if (orden === "aumento") {
    copia.sort((a, b) => (b.variacion ? n(b.variacion.diferencia) : -Infinity) - (a.variacion ? n(a.variacion.diferencia) : -Infinity));
  } else {
    copia.sort((a, b) => n(b.total) - n(a.total));
  }
  return copia;
}

function filaCategoria(c, s, { hija = false, padre = null, expandida = false, comparar }) {
  const idUnico = hija ? `rp-h-${padre.id_categoria}-${c.id_categoria}` : `rp-p-${c.id_categoria}`;
  const tieneHijas = !hija && c.hijas && c.hijas.length > 0;
  const nombre = `${e(c.nombre)}`;
  const accion = `data-rp-cat="${c.id_categoria}" data-rp-nombre="${e(c.nombre)}" data-rp-directo="${c.directo ? 1 : 0}" data-rp-padre="${hija ? padre.id_categoria : ""}"`;
  const titulo = tieneHijas
    ? `<button type="button" class="rp-cat-toggle" data-rp-toggle="${c.id_categoria}" aria-expanded="${expandida}" aria-controls="${idUnico}-hijas">
         <i data-lucide="chevron-right" aria-hidden="true"></i><span class="rp-cat-nombre">${nombre}</span></button>`
    : `<button type="button" class="rp-cat-toggle sin-hijas" ${accion} aria-label="Ver movimientos de ${e(c.nombre)}"><span class="rp-cat-nombre">${nombre}</span></button>`;
  const verMov = tieneHijas
    ? `<button type="button" class="btn btn-icon btn-ghost rp-ver" ${accion} aria-label="Ver movimientos de ${e(c.nombre)}" title="Ver movimientos"><i data-lucide="list" aria-hidden="true"></i></button>`
    : "";
  return `<li class="rp-cat ${hija ? "hija" : ""}">
    <div class="rp-cat-fila">
      ${titulo}
      <span class="rp-cat-monto">${e(fmt(c.total, s))}</span>
      <span class="rp-cat-pct">${pct1.format(c.porcentaje)}%</span>
      <span class="rp-cat-var">${comparar ? variacion(c.variacion, s, { aumentoEs: ctxTipoMalo ? "malo" : "bueno", compacta: true }) : ""}</span>
      ${verMov}
    </div>
    <div class="rp-barra" aria-hidden="true"><span style="width:${Math.min(100, c.porcentaje).toFixed(1)}%"></span></div>
    ${tieneHijas ? `<ul class="rp-hijas ${expandida ? "" : "hidden"}" id="${idUnico}-hijas">${c.hijas.map((h) => filaCategoria(h, s, { hija: true, padre: c, comparar })).join("")}</ul>` : ""}
  </li>`;
}
let ctxTipoMalo = true; // en gastos subir es malo; en ingresos, bueno

export function pintarCategorias(cuerpo, datos, ctx) {
  const s = datos.simbolo;
  ctxTipoMalo = datos.tipo === "gasto";
  const comparar = ctx.estado.comparar;
  const lista = ordenarCategorias(datos.categorias, ctx.estado.orden);
  const etiquetaTipo = datos.tipo === "gasto" ? "gastos" : "ingresos";

  const top = [...datos.categorias].sort((a, b) => n(b.total) - n(a.total));
  const principales = top.slice(0, MAX_PORCIONES);
  const resto = top.slice(MAX_PORCIONES);
  const porciones = principales.map((c) => ({ id: c.id_categoria, nombre: c.nombre, total: n(c.total) }));
  if (resto.length) porciones.push({ id: null, nombre: `Otras (${resto.length})`, total: resto.reduce((a, c) => a + n(c.total), 0) });
  const aria = `Gráfico de dona: ${etiquetaTipo} por categoría. ` + porciones.map((p) => `${p.nombre}: ${fmt(p.total, s)}`).join("; ");
  const filasTabla = porciones.map((p) => [e(p.nombre), fmt(p.total, s), `${pct1.format(n(datos.total) ? (p.total / n(datos.total)) * 100 : 0)}%`]);

  cuerpo.innerHTML = `
    <div class="rp-cat-layout">
      <div>${hayChart() ? "" : sinGraficos}${envoltura("rp-g-cat", aria, tabla(["Categoría", "Total", "Peso"], filasTabla, [1, 2]), "rp-lienzo-dona")}
        <p class="rp-total-cat">Total de ${etiquetaTipo}: <strong>${e(fmt(datos.total, s))}</strong>
          ${comparar && datos.total_anterior != null ? `<span class="muted small">(antes ${e(fmt(datos.total_anterior, s))})</span>` : ""}</p>
      </div>
      <ul class="rp-cats" aria-label="Categorías de ${etiquetaTipo}">
        ${lista.map((c) => filaCategoria(c, s, { expandida: ctx.expandidas.has(c.id_categoria), comparar })).join("")}
      </ul>
    </div>`;
  if (window.lucide) window.lucide.createIcons();

  const colores = paleta(porciones.length);
  dibujar(document.getElementById("rp-g-cat"), {
    type: "doughnut",
    data: { labels: porciones.map((p) => p.nombre), datasets: [{ data: porciones.map((p) => p.total), backgroundColor: colores, borderColor: color("--surface"), borderWidth: 2 }] },
    options: {
      cutout: "62%",
      plugins: {
        legend: { position: "bottom" },
        tooltip: { callbacks: { label: (c) => `${c.label}: ${fmt(c.parsed, s)} (${pct1.format(n(datos.total) ? (c.parsed / n(datos.total)) * 100 : 0)}%)` } },
      },
      onClick: (_evt, el) => { if (el.length && porciones[el[0].index].id != null) ctx.expandir(porciones[el[0].index].id); },
    },
  });
}

/* ================================ Insights ================================ */
const ETIQUETA_SEV = { alta: "Atención", media: "Revisar", info: "Dato" };
const CLASE_SEV = { alta: "badge-danger", media: "badge-warning", info: "badge-info" };

export function pintarInsights(cuerpo, datos, ctx) {
  if (!datos.insights.length) {
    cuerpo.innerHTML = `<div class="rp-ok" role="status"><i data-lucide="party-popper" aria-hidden="true"></i>
      <p><strong>Todo en orden.</strong> No encontramos señales para ajustar en este período: tus gastos, tarjetas y ahorro se ven bien.</p></div>`;
    if (window.lucide) window.lucide.createIcons();
    return;
  }
  const s = datos.simbolo;
  cuerpo.innerHTML = `<ul class="rp-insights">${datos.insights.map((i) => {
    const params = i.accion ? Object.entries(i.accion.params || {}).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&") : "";
    const items = (i.items || []).length ? `<ul class="rp-insight-items">${i.items.map((it) => `
      <li><span>${e(it.etiqueta)}${it.nota ? ` <span class="muted">· ${e(it.nota)}</span>` : ""}</span>
        <span class="rp-insight-dato">${it.valor != null ? e(fmt(it.valor, s)) : ""}${it.porcentaje != null ? ` <span class="muted">${pct1.format(it.porcentaje)}%</span>` : ""}</span></li>`).join("")}</ul>` : "";
    return `<li class="rp-insight sev-${e(i.severidad)}">
      <div class="rp-insight-cab"><span class="badge ${CLASE_SEV[i.severidad] || ""}">${ETIQUETA_SEV[i.severidad] || "Dato"}</span><h3>${e(i.titulo)}</h3></div>
      <p>${e(i.texto)}</p>${items}
      ${i.accion ? `<button type="button" class="btn btn-sm btn-ghost" data-ir-vista="${e(i.accion.vista)}" data-ir-params="${e(params)}">${e(i.accion.etiqueta)}</button>` : ""}
    </li>`;
  }).join("")}</ul>`;
}

/* ================================ Tarjetas ================================ */
export function pintarTarjetas(cuerpo, tarjetas, ctx) {
  const s = ctx.simbolo;
  if (!tarjetas.length) {
    cuerpo.innerHTML = '<p class="muted small">No tienes tarjetas de crédito en esta moneda.</p>';
    return;
  }
  const hoy = hoyLocal();
  cuerpo.innerHTML = `<ul class="rp-tarjetas">${tarjetas.map((t) => {
    const limite = n(t.limite_credito);
    const uso = limite > 0 ? (n(t.deuda) / limite) * 100 : 0;
    const nivel = uso > 90 ? "alto" : uso >= 70 ? "medio" : "bajo";
    const nombreNivel = uso > 90 ? "Uso muy alto" : uso >= 70 ? "Uso moderado" : "Uso bajo";
    const venc = proximaFecha(t.dia_pago_limite, hoy);
    const dias = diasEntre(venc, hoy);
    const urgente = n(t.deuda) > 0 && dias <= 7;
    return `<li class="rp-tarjeta">
      <div class="rp-tarjeta-cab"><h3>${e(t.nombre)}</h3>
        <button type="button" class="btn btn-sm btn-ghost" data-ir-vista="tarjetas">Ver en Tarjetas</button></div>
      <div class="rp-uso">
        <div class="rp-uso-barra" role="progressbar" aria-label="Uso del límite de ${e(t.nombre)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(uso))}" aria-valuetext="${Math.round(uso)}% del límite usado">
          <span class="${nivel}" style="width:${Math.min(100, Math.max(0, uso)).toFixed(1)}%"></span></div>
        <span class="rp-uso-pct"><strong>${Math.round(uso)}%</strong> · ${nombreNivel}</span>
      </div>
      <dl class="rp-tarjeta-datos">
        <div><dt>Deuda</dt><dd>${e(fmt(t.deuda, s))}</dd></div>
        <div><dt>Disponible</dt><dd>${e(fmt(t.disponible, s))}</dd></div>
        <div><dt>Consumo del período</dt><dd>${e(fmt(t.consumo_periodo, s))}</dd></div>
        <div><dt>Pagos del período</dt><dd>${e(fmt(t.pagos_periodo, s))}</dd></div>
      </dl>
      <p class="rp-venc ${urgente ? "urgente" : ""}">Próximo vencimiento: <strong>${e(fechaCorta(venc))}</strong> (${e(textoDias(dias))})${urgente ? " · vence pronto" : ""}</p>
    </li>`;
  }).join("")}</ul>`;
}

/* ============================ Cuentas y patrimonio ======================== */
export function resumenPatrimonio(cuentas) {
  let activos = 0;
  let deuda = 0;
  for (const c of cuentas.filter((x) => x.activa)) {
    const saldo = n(c.saldo_actual);
    if (c.tipo_cuenta === "credito") {
      if (saldo < 0) deuda += -saldo; else activos += saldo;
    } else {
      activos += saldo;
    }
  }
  return { activos, deuda, neto: activos - deuda };
}

export function pintarCuentas(cuerpo, cuentas, ctx) {
  const s = ctx.simbolo;
  if (!cuentas.length) {
    cuerpo.innerHTML = '<p class="muted small">No tienes cuentas en esta moneda.</p>';
    return;
  }
  const { activos, deuda, neto } = resumenPatrimonio(cuentas);
  const mostrar = (c) => ctx.mostrarInactivas || c.activa;
  const normales = cuentas.filter((c) => c.tipo_cuenta !== "credito" && mostrar(c));
  const tarjetas = cuentas.filter((c) => c.tipo_cuenta === "credito" && mostrar(c));
  const conActivos = cuentas.filter((c) => c.activa && c.tipo_cuenta !== "credito" && n(c.saldo_actual) > 0)
    .sort((a, b) => n(b.saldo_actual) - n(a.saldo_actual));
  const totalAct = conActivos.reduce((a, c) => a + n(c.saldo_actual), 0);
  const aria = "Gráfico de dona: distribución de activos por cuenta. " + conActivos.map((c) => `${c.nombre}: ${fmt(c.saldo_actual, s)}`).join("; ");
  const filaCuenta = (c) => `<tr class="${c.activa ? "" : "inactiva"}"><td>${e(c.nombre)}${c.activa ? "" : ' <span class="badge badge-danger">Inactiva</span>'}</td>
    <td><span class="badge badge-info">${e(ETIQUETA_TIPO_CUENTA[c.tipo_cuenta] || c.tipo_cuenta)}</span></td><td class="right mono">${e(fmt(c.saldo_actual, s))}</td></tr>`;
  const filaTarjeta = (c) => `<tr class="${c.activa ? "" : "inactiva"}"><td>${e(c.nombre)}${c.activa ? "" : ' <span class="badge badge-danger">Inactiva</span>'}</td>
    <td class="right mono ${n(c.saldo_actual) < 0 ? "rp-malo" : ""}">${e(fmt(Math.max(0, -n(c.saldo_actual)), s))}</td></tr>`;

  cuerpo.innerHTML = `
    <div class="rp-patrimonio ${neto < 0 ? "negativo" : ""}">
      <div class="rp-patrimonio-et">Patrimonio neto</div>
      <div class="rp-patrimonio-v">${e(fmt(neto, s))}</div>
      <div class="rp-patrimonio-det"><span>Activos <strong>${e(fmt(activos, s))}</strong></span><span>Deuda de tarjetas <strong>${e(fmt(deuda, s))}</strong></span></div>
    </div>
    <div class="rp-cuentas-layout">
      <div>${conActivos.length
        ? (hayChart() ? "" : sinGraficos) + envoltura("rp-g-activos", aria, tabla(["Cuenta", "Saldo", "Peso"], conActivos.map((c) => [e(c.nombre), fmt(c.saldo_actual, s), `${pct1.format(totalAct ? (n(c.saldo_actual) / totalAct) * 100 : 0)}%`]), [1, 2]), "rp-lienzo-dona")
        : '<p class="muted small">No hay activos con saldo positivo para graficar.</p>'}</div>
      <div class="rp-tablas-cuentas">
        <label class="rp-check"><input type="checkbox" id="rp-inactivas" ${ctx.mostrarInactivas ? "checked" : ""}> Mostrar inactivas</label>
        ${normales.length ? `<div class="table-wrap"><table class="table"><caption class="rp-cap">Cuentas</caption>
          <thead><tr><th scope="col">Cuenta</th><th scope="col">Tipo</th><th scope="col" class="right">Saldo</th></tr></thead><tbody>${normales.map(filaCuenta).join("")}</tbody></table></div>` : '<p class="muted small">Sin cuentas para mostrar.</p>'}
        ${tarjetas.length ? `<div class="table-wrap"><table class="table"><caption class="rp-cap">Tarjetas de crédito</caption>
          <thead><tr><th scope="col">Tarjeta</th><th scope="col" class="right">Deuda</th></tr></thead><tbody>${tarjetas.map(filaTarjeta).join("")}</tbody></table></div>` : ""}
      </div>
    </div>`;

  if (conActivos.length) {
    dibujar(document.getElementById("rp-g-activos"), {
      type: "doughnut",
      data: { labels: conActivos.map((c) => c.nombre), datasets: [{ data: conActivos.map((c) => n(c.saldo_actual)), backgroundColor: paleta(conActivos.length), borderColor: color("--surface"), borderWidth: 2 }] },
      options: {
        cutout: "62%",
        plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: (c) => `${c.label}: ${fmt(c.parsed, s)} (${pct1.format(totalAct ? (c.parsed / totalAct) * 100 : 0)}%)` } } },
      },
    });
  } else {
    destruir("rp-g-activos");
  }
}

/* ============================ Por local/proveedor ========================== */
export function pintarProveedores(cuerpo, d) {
  if (!d.locales.length) {
    cuerpo.innerHTML = '<p class="muted small">No hay gastos registrados en locales/proveedores hasta esta fecha.</p>';
    return;
  }
  const fila = (l) => {
    const limite = l.limite_gasto != null ? Number(l.limite_gasto) : null;
    const uso = limite ? (Number(l.total) / limite) * 100 : null;
    const avisoClase = uso != null && uso >= 90 ? " rp-malo" : "";
    return `<tr>
      <td>${e(l.nombre)}</td>
      <td class="right mono">${e(fmt(l.total, l.simbolo))}</td>
      <td class="right mono">${limite != null ? e(fmt(limite, l.simbolo)) : "—"}</td>
      <td class="right mono${avisoClase}">${uso != null ? `${pct1.format(Math.min(uso, 999))}%` : "—"}</td>
    </tr>`;
  };
  cuerpo.innerHTML = `<div class="table-wrap"><table class="table">
    <thead><tr><th scope="col">Local/Proveedor</th><th scope="col" class="right">Total gastado</th><th scope="col" class="right">Límite</th><th scope="col" class="right">% del límite</th></tr></thead>
    <tbody>${d.locales.map(fila).join("")}</tbody>
  </table></div>`;
}
