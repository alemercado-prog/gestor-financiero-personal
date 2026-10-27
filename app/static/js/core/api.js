/* Cliente HTTP y gestión del token JWT en localStorage. */

const API_BASE = "/api/v1";
const TOKEN_KEY = "gestor_finanzas_token";
const USER_KEY = "gestor_finanzas_usuario";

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

  const res = await fetch(API_BASE + path, options);
  const texto = await res.text();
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
    const err = new Error(data && data.detail ? formatearDetalle(data.detail) : `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
