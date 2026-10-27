/* Utilidades de formato (HTML, dinero, fechas). */

export function escaparHtml(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function formatearMonto(monto, simbolo = "") {
  const numero = Number(monto || 0);
  const texto = new Intl.NumberFormat("es-PY", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numero);
  return simbolo ? `${simbolo} ${texto}` : texto;
}

export function formatearFecha(valor) {
  return String(valor || "").replace("T", " ").slice(0, 16);
}

export function numero(valor) {
  return Number(valor || 0);
}
