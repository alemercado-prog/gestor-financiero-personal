/* Página de login / registro. */

import { apiFetch, getToken, setToken, setUsuario } from "../core/api.js";
import { $, $$ } from "../core/ui.js";

document.addEventListener("DOMContentLoaded", () => {
  if (getToken()) {
    window.location.href = "/dashboard";
    return;
  }

  const tabs = $$(".tab");
  const loginForm = $("#login-form");
  const registerForm = $("#register-form");
  const errorBox = $("#auth-error");
  const okBox = $("#auth-ok");

  const limpiar = () => { errorBox.classList.add("hidden"); okBox.classList.add("hidden"); };
  const error = (msg) => { errorBox.textContent = msg; errorBox.classList.remove("hidden"); okBox.classList.add("hidden"); };
  const ok = (msg) => { okBox.textContent = msg; okBox.classList.remove("hidden"); errorBox.classList.add("hidden"); };

  function activarTab(nombre) {
    limpiar();
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === nombre));
    loginForm.classList.toggle("hidden", nombre !== "login");
    registerForm.classList.toggle("hidden", nombre !== "register");
  }
  tabs.forEach((tab) => tab.addEventListener("click", () => activarTab(tab.dataset.tab)));

  async function entrar(correo, password) {
    const data = await apiFetch("/auth/login", { method: "POST", auth: false, body: { correo, password } });
    setToken(data.access_token);
    try {
      setUsuario(await apiFetch("/auth/me"));
    } catch (_) { /* opcional */ }
    window.location.href = "/dashboard";
  }

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    limpiar();
    const boton = loginForm.querySelector("button[type=submit]");
    boton.disabled = true;
    boton.textContent = "Entrando…";
    try {
      await entrar($("#login-correo").value.trim(), $("#login-password").value);
    } catch (err) {
      error(err.message);
    } finally {
      boton.disabled = false;
      boton.textContent = "Entrar";
    }
  });

  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    limpiar();
    const boton = registerForm.querySelector("button[type=submit]");
    boton.disabled = true;
    boton.textContent = "Creando cuenta…";
    const nombre = $("#reg-nombre").value.trim();
    const correo = $("#reg-correo").value.trim();
    const password = $("#reg-password").value;
    try {
      await apiFetch("/auth/register", { method: "POST", auth: false, body: { nombre, correo, password } });
      ok("Cuenta creada. Iniciando sesión…");
      await entrar(correo, password);
    } catch (err) {
      error(err.message);
    } finally {
      boton.disabled = false;
      boton.textContent = "Crear cuenta";
    }
  });
});
