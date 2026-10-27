/* Formato y parseo de montos en campos de entrada.
   Muestra separador de miles con punto (es-PY): 10000 → 10.000
   La API siempre recibe/entrega el número sin formato (punto decimal). */

export function parsearMonto(valor) {
  if (valor === null || valor === undefined) return 0;
  const texto = String(valor).trim();
  if (!texto) return 0;
  const negativo = texto.startsWith("-");
  const limpio = texto
    .replace(/[^\d,.]/g, "")   // solo dígitos, coma y punto
    .replace(/\./g, "")        // el punto es separador de miles
    .replace(",", ".");        // la coma es separador decimal
  const numero = Number(limpio);
  if (!Number.isFinite(numero)) return 0;
  return negativo ? -numero : numero;
}

export function formatearEntrada(valor) {
  const texto = String(valor ?? "");
  const negativo = texto.trim().startsWith("-");
  const soloValidos = texto.replace(/[^\d,]/g, "");
  const partes = soloValidos.split(",");
  const entero = (partes[0] || "").replace(/\D/g, "");
  const decimal = partes.length > 1 ? partes.slice(1).join("").replace(/\D/g, "").slice(0, 2) : null;
  const enteroFormateado = entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  let resultado = decimal === null ? enteroFormateado : `${enteroFormateado},${decimal}`;
  if (negativo) resultado = "-" + resultado;
  return resultado;
}

export function formatearConCursor(input) {
  const inicio = input.selectionStart ?? input.value.length;
  const digitosAntes = input.value.slice(0, inicio).replace(/\D/g, "").length;
  const formateado = formatearEntrada(input.value);
  if (formateado === input.value) return;
  input.value = formateado;
  let posicion = 0;
  let contados = 0;
  while (posicion < formateado.length && contados < digitosAntes) {
    if (/\d/.test(formateado[posicion])) contados++;
    posicion++;
  }
  try { input.setSelectionRange(posicion, posicion); } catch (_) { /* noop */ }
}

/* Lee el monto de un <input> formateado. */
export function valorMonto(elemento) {
  return parsearMonto(elemento ? elemento.value : "");
}

/* Escribe un monto (number o string de la API) ya formateado. */
export function establecerMonto(elemento, valor) {
  if (!elemento) return;
  if (valor === null || valor === undefined || valor === "") {
    elemento.value = "";
    return;
  }
  // Normaliza el punto decimal de la API a coma antes de formatear.
  elemento.value = formatearEntrada(String(valor).replace(".", ","));
}
