/* Cliente HTTP y gestión del token JWT en localStorage. */

const API_BASE = "/api/v1";
const TOKEN_KEY = "gestor_finanzas_token";
const USER_KEY = "gestor_finanzas_usuario";
const TIMEOUT_MS = 20000;

const MENSAJES_ESTADO = {
  403: "No tienes permiso para hacer esto.",
  404: "No se encontró lo que buscas.",
  429: "Demasiados intentos. Espera un momento y prueba de nuevo.",
  500: "Error del servidor. Prueba de nuevo en unos segundos.",
  502: "El servidor no responde. Prueba de nuevo en unos segundos.",
  503: "El servidor no está disponible. Prueba de nuevo en unos segundos.",
};

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}
export function getUsuario() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch (_) {
    return null;
  }
}
export function setUsuario(usuario) {
  localStorage.setItem(USER_KEY, JSON.stringify(usuario || null));
}
export function cerrarSesion() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

function formatearDetalle(detail) {
  if (Array.isArray(detail)) {
    return detail
      .map((d) => {
        const campo = Array.isArray(d.loc) ? d.loc.filter((x) => x !== "body").join(".") : "";
        return [campo, d.msg].filter(Boolean).join(": ");
      })
      .join(" · ");
  }
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object") return JSON.stringify(detail);
  return "Error inesperado";
}

export async function apiFetch(path, { method = "GET", body = null, auth = true } = {}) {
  const options = { method, headers: {} };
  if (body !== null) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  if (auth) {
    const token = getToken();
    if (token) options.headers["Authorization"] = "Bearer " + token;
  }

  const control = new AbortController();
  options.signal = control.signal;
  const temporizador = setTimeout(() => control.abort(), TIMEOUT_MS);

  let res;
  let texto;
  try {
    res = await fetch(API_BASE + path, options);
    texto = await res.text();
  } catch (err) {
    const cortado = err && err.name === "AbortError";
    const e = new Error(cortado
      ? "El servidor tardó demasiado en responder. Prueba de nuevo."
      : "Sin conexión con el servidor. Revisa tu conexión y prueba de nuevo.");
    e.red = true;
    throw e;
  } finally {
    clearTimeout(temporizador);
  }
  let data = null;
  if (texto) {
    try { data = JSON.parse(texto); } catch (_) { data = texto; }
  }

  if (res.status === 401 && auth) {
    cerrarSesion();
    if (!window.location.pathname.startsWith("/dashboard")) {
      throw new Error("Sesión expirada. Inicia sesión nuevamente.");
    }
    window.location.href = "/";
    throw new Error("No autenticado");
  }

  if (!res.ok) {
    const err = new Error(data && data.detail
      ? formatearDetalle(data.detail)
      : MENSAJES_ESTADO[res.status] || `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
