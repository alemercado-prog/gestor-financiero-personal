/* Utilidades de gráficos (Chart.js, servido desde /static/vendor). */

const formato = new Intl.NumberFormat("es-PY", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const formatoDecimales = new Intl.NumberFormat("es-PY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* 1.234.567 · 1.234,50 (miles con punto, coma decimal; sin decimales si es entero); con símbolo: "₲ 1.234.567". */
export function fmt(valor, simbolo = "") {
  const numero = Number(valor || 0);
  const texto = Number.isInteger(numero) ? formato.format(numero) : formatoDecimales.format(numero);
  return simbolo ? `${simbolo} ${texto}` : texto;
}

/* Versión compacta para los ejes: 1,2 M · 350 mil. */
export function fmtCompacto(valor) {
  const n = Math.abs(Number(valor || 0));
  const signo = Number(valor) < 0 ? "−" : "";
  if (n >= 1e9) return `${signo}${formato.format(n / 1e9)} mil M`;
  if (n >= 1e6) return `${signo}${formato.format(n / 1e6)} M`;
  if (n >= 1e3) return `${signo}${formato.format(n / 1e3)} mil`;
  return `${signo}${formato.format(n)}`;
}

/* Lee una variable CSS del proyecto (los gráficos usan los mismos colores que la interfaz). */
export function color(nombre, respaldo = "#888") {
  const valor = getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
  return valor || respaldo;
}

export function paleta(cantidad) {
  const colores = [];
  for (let i = 1; i <= cantidad; i++) colores.push(color(`--rp-c${((i - 1) % 8) + 1}`));
  return colores;
}

export const hayChart = () => typeof window.Chart === "function";

let configurado = false;
function configurarBase() {
  if (configurado || !hayChart()) return;
  configurado = true;
  const C = window.Chart;
  C.defaults.font.family = getComputedStyle(document.body).fontFamily;
  C.defaults.font.size = 12;
  C.defaults.color = color("--muted");
  C.defaults.borderColor = color("--border");
  C.defaults.maintainAspectRatio = false;
  C.defaults.responsive = true;
  C.defaults.plugins.legend.labels.usePointStyle = true;
  C.defaults.plugins.tooltip.padding = 10;
  C.defaults.plugins.tooltip.titleFont = { weight: "600" };
}

/* Crea (o recrea) un gráfico en el canvas indicado. Devuelve null si Chart.js no cargó. */
const instancias = new Map();
export function dibujar(canvas, config) {
  if (!hayChart() || !canvas) return null;
  configurarBase();
  destruir(canvas.id);
  const grafico = new window.Chart(canvas, config);
  instancias.set(canvas.id, grafico);
  return grafico;
}

export function destruir(id) {
  const previo = instancias.get(id);
  if (previo) { previo.destroy(); instancias.delete(id); }
}

export function destruirTodos() {
  [...instancias.keys()].forEach(destruir);
}
