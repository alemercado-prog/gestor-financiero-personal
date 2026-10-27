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

/* "2026-10-27T14:50:00" -> "27/10/2026 14:50" (sin convertir zonas horarias). */
export function formatearFechaHora(valor) {
  const m = String(valor || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return "—";
  const fecha = `${m[3]}/${m[2]}/${m[1]}`;
  return m[4] ? `${fecha} ${m[4]}:${m[5]}` : fecha;
}

export function numero(valor) {
  return Number(valor || 0);
}
