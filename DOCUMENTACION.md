# DOCUMENTACION.md — Manual de Especificaciones Técnicas y Guía de Uso

**Sistema:** Gestor de Finanzas Personales
**Versión:** 0.2.0
**Base de datos:** MariaDB `gestion_financiera`
**Revisión Alembic:** `0003_transferencias` (head)

> **Nota de fidelidad.** Este documento refleja el código real del proyecto. El frontend es **HTML5 + CSS3 propio + JavaScript Vanilla (módulos ES)**, sin Tailwind ni Alpine.js ni dependencias de CDN. El esquema de respaldo es `modelo.sql`; las dependencias directas están en `requirements.txt`.

---

## Índice

1. [Introducción y Visión General](#1-introducción-y-visión-general)
2. [Arquitectura de Software y Stack Tecnológico](#2-arquitectura-de-software-y-stack-tecnológico)
3. [Guía de Instalación, Configuración y Despliegue](#3-guía-de-instalación-configuración-y-despliegue)
4. [Modelo de Datos y Reglas de Negocio](#4-modelo-de-datos-y-reglas-de-negocio)
5. [Catálogo de Endpoints de la API REST](#5-catálogo-de-endpoints-de-la-api-rest)
6. [Manual del Usuario (Interfaz Web)](#6-manual-del-usuario-interfaz-web)
7. [Mantenimiento y Resolución de Problemas](#7-mantenimiento-y-resolución-de-problemas)

---

## 1. Introducción y Visión General

### 1.1. Propósito
El **Gestor de Finanzas Personales** es una aplicación web (API REST + interfaz web) para administrar las finanzas de una persona: cuentas en varias monedas, tarjetas de crédito, categorías jerárquicas de ingresos y gastos, pagos divididos, transferencias, recurrencias automáticas, reportes de decisión y edición segura de movimientos. Se ejecuta de forma local sobre **MariaDB (XAMPP)** y se usa desde un navegador.

### 1.2. Capacidades clave
| Capacidad | Descripción |
|---|---|
| **Autenticación y seguridad** | Registro y login con contraseñas **bcrypt** y sesiones **JWT**. |
| **Borrado lógico** | Usuarios y cuentas se desactivan sin eliminarse, preservando el histórico. |
| **Multimoneda** | Catálogo de monedas y cuentas vinculadas a cada divisa. No hay conversión entre monedas. |
| **Tarjetas de crédito** | Subtipado `Cuenta` ↔ `Cuenta_Credito` (límite, día de corte y de pago). Resumen de uso, deuda y vencimientos. |
| **Categorías jerárquicas** | Árbol de categorías y subcategorías, con categorías sugeridas y alta rápida. |
| **Pagos divididos** | Una `Transaccion` puede saldarse desde varias cuentas (`Detalle_Transaccion`). |
| **Transferencias y pago de tarjeta** | Movimiento entre cuentas propias de la misma moneda; el pago de tarjeta reduce su deuda. |
| **Recurrencias** | Pagos o cobros periódicos con resumen mensual estimado; el scheduler genera la siguiente ocurrencia. |
| **Abonos y mora** | Abonos parciales, estado `pago_parcial` e intereses acumulados sin alterar el monto original. |
| **Cashback** | Ingresos vinculados a la compra original (`id_transaccion_padre`). |
| **Reportes** | KPIs con variación, acumulado diario, desglose jerárquico por categoría, saldos, tarjetas e insights. |
| **Edición de movimientos** | Modal para editar movimientos y transferencias con recálculo atómico de saldos y reglas de integridad. |

---

## 2. Arquitectura de Software y Stack Tecnológico

### 2.1. Backend
- **Lenguaje:** Python **3.12+**.
- **Framework:** **FastAPI** (asíncrono) con **Uvicorn**.
- **Capas:** `endpoints` (HTTP) → `services` (lógica de negocio) → `models` (ORM) + `schemas` (DTOs Pydantic). El aislamiento por usuario se aplica en los services.
- **Validación:** **Pydantic v2** y `pydantic-settings`.

### 2.2. Base de datos
- **Motor:** **MariaDB** (XAMPP, `localhost:3306`).
- **Drivers:** `aiomysql` (asíncrono) y `pymysql` (migraciones).
- **ORM:** **SQLAlchemy 2.x** declarativo tipado.
- **Migraciones:** **Alembic** (`0001_initial_schema`, `0002_cuenta_activa`, `0003_transferencias`).
- **Concurrencia:** bloqueo pesimista `SELECT ... FOR UPDATE` al operar saldos (MariaDB 10.4 no soporta `SKIP LOCKED`). Las ediciones bloquean las cuentas en orden de id para evitar interbloqueos.

### 2.3. Seguridad
- **Contraseñas:** `bcrypt` (12 rondas) en `asyncio.to_thread`; se recorta a 72 bytes.
- **JWT:** `PyJWT`, HS256; claims `sub`, `iat`, `exp`, `type="access"`; expiración configurable (60 min por defecto).
- **Autorización:** `get_current_user` valida el `Bearer` y que la cuenta esté activa.

### 2.4. Tareas en segundo plano
- **APScheduler 3.x** (`AsyncIOScheduler`) integrado al `lifespan` de FastAPI.
- Job diario `transacciones_recurrentes_diarias` a las **00:05** (configurable), con `coalesce=True`, `max_instances=1` y `misfire_grace_time=3600`.
- El job procesa solo las recurrencias cuya `fecha_vencimiento` es **hoy**; si el servidor está apagado ese día, no se genera la siguiente.

### 2.5. Frontend
- Plantillas **Jinja2** servidas por FastAPI: `index.html` (login) y `dashboard.html` (panel con vistas internas).
- JavaScript Vanilla con módulos ES. Comunicación por `fetch` a `/api/v1/...`. El JWT se guarda en `localStorage` (clave `gestor_finanzas_token`).
- Un middleware agrega `Cache-Control: no-cache` a `/static/*` para que el navegador revalide en cada carga.
- **Layout:** un solo scroll (el del documento); sidebar fijo a la altura de la ventana y topbar fija.
- **Estilos:** capas `base.css` (tokens OKLCH, escala tipográfica, espaciado) → `components.css` → `layout.css`, más un CSS por pantalla. Solo se usan variables CSS del proyecto.
- **Accesibilidad:** etiquetas asociadas, foco visible, errores con `role="alert"`, modales con foco atrapado, estados que no dependen solo del color.

### 2.6. Estructura del proyecto
```text
├── alembic/versions/              # 0001, 0002, 0003
├── app/
│   ├── api/
│   │   ├── deps.py                # Sesión BD y get_current_user
│   │   └── v1/
│   │       ├── router.py          # Agregador de routers
│   │       └── endpoints/         # auth, cuentas, categorias, transacciones,
│   │                              # transferencias, reportes, views
│   ├── core/                      # config.py (.env), security.py (bcrypt + JWT)
│   ├── db/                        # base.py, session.py
│   ├── models/                    # 9 tablas + enums
│   ├── schemas/                   # auth, cuenta, categoria, transaccion, reporte
│   ├── services/                  # auth, cuenta, categoria, transaccion,
│   │                              # transferencia, reporte
│   ├── tasks/scheduler.py         # APScheduler + job de recurrencias
│   ├── static/
│   │   ├── css/                   # base, components, layout + uno por pantalla
│   │   │                          # + modal-edicion, movimientos-edicion,
│   │   │                          # transferencias-edicion
│   │   ├── js/core/               # api, ui, format, money, charts, constants,
│   │   │                          # components, categorias-api, modal-edicion
│   │   ├── js/features/           # una por pantalla (resumen, movimientos,
│   │   │                          # transferencias, tarjetas, recurrentes,
│   │   │                          # reportes, cuentas, categorias, abonos,
│   │   │                          # movimientos-edicion, transferencias-edicion)
│   │   ├── js/store.js, js/app.js # Estado global y orquestador
│   │   └── vendor/                # lucide (íconos)
│   └── templates/                 # base, index, dashboard, partials/
├── main.py                        # App FastAPI (lifespan, static, no-cache)
├── alembic.ini, requirements.txt, .env.example
├── modelo.sql                     # Esquema SQL de respaldo
└── DOCUMENTACION.md, README.md
```

---

## 3. Guía de Instalación, Configuración y Despliegue

### 3.0. Requisitos
- **MariaDB/MySQL** en `localhost:3306` (se recomienda **XAMPP**).
- **Python 3.12+**.
- Opcional: **uv** como gestor de entornos.

### 3.1. Instalación en Windows (PowerShell)
```powershell
cd "C:\ruta\al\proyecto"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env       # completar valores reales
```
- Si PowerShell bloquea la activación: `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`.
- Crear la base de datos desde phpMyAdmin (`gestion_financiera`, cotejamiento `utf8mb4_unicode_ci`) o por CLI:
```powershell
cd C:\xampp\mysql\bin
.\mysql.exe -u root -e "CREATE DATABASE IF NOT EXISTS gestion_financiera CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
```
- Migrar y arrancar:
```powershell
alembic upgrade head              # crea tablas y carga los catálogos
uvicorn main:app --reload
```

### 3.2. Instalación en Linux
```bash
sudo apt install mariadb-server     # o: sudo pacman -S mariadb
sudo systemctl enable --now mariadb
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
mysql -u root -e "CREATE DATABASE IF NOT EXISTS gestion_financiera CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
alembic upgrade head
uvicorn main:app --reload
```

### 3.3. Variables de entorno (`.env`)
```dotenv
PROJECT_NAME=Gestor de Finanzas Personales
ENVIRONMENT=development
DEBUG=true

DATABASE_URL=mysql+aiomysql://root:@localhost:3306/gestion_financiera
DB_ECHO=false

SECRET_KEY=<clave-propia>
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=60

SCHEDULER_ENABLED=true
RECURRENCE_HOUR=0
RECURRENCE_MINUTE=5
```
Genera una clave propia con `python -c "import secrets; print(secrets.token_urlsafe(48))"`. No versiones el `.env`.

### 3.4. Direcciones
- Web: `http://127.0.0.1:8000/`
- Swagger: `http://127.0.0.1:8000/docs`
- Si el puerto está ocupado: `uvicorn main:app --reload --port 8011`.
- Si aparece `No module named 'sqlalchemy'`, se está usando el Python global: ejecuta `.\.venv\Scripts\python.exe -m uvicorn main:app --reload`.

### 3.5. Despliegue
- Sin `--reload` y con proxy inverso: `uvicorn main:app --host 0.0.0.0 --port 8000`.
- El scheduler debe correr en **un solo proceso** para no duplicar ocurrencias.
- Protege `SECRET_KEY`, usa `DEBUG=false` y HTTPS.

---

## 4. Modelo de Datos y Reglas de Negocio

### 4.1. Convenciones
`INT AUTO_INCREMENT` para claves; `DECIMAL(15,2)` para dinero; `ENUM` para estados; `TINYINT(1)` para banderas; `ON DELETE CASCADE` o `SET NULL` según el histórico.

### 4.2. Diccionario de datos

#### `Usuario`
| Campo | Tipo | Descripción |
|---|---|---|
| `id_usuario` | INT PK | Identificador |
| `nombre` | VARCHAR(100) | Nombre |
| `correo` | VARCHAR(100) UNIQUE | Login (en minúsculas) |
| `password_hash` | VARCHAR(255) | Hash bcrypt |
| `estado_cuenta` | ENUM('activo','inactivo','bloqueado') | Borrado lógico |
| `ultimo_acceso` | DATETIME | Se actualiza en cada login |
| `fecha_registro` | DATETIME | Alta |

#### `Moneda`
`id_moneda` (PK), `nombre` (VARCHAR 50), `simbolo` (VARCHAR 5).

#### `Tipo_Movimiento` (catálogo)
`id_tipo_movimiento`, `nombre` (`ingreso`, `gasto`, `transferencia`) y `factor_multiplicador` (**1**, **−1**, **0**).

#### `Frecuencia_Recurrencia` (catálogo)
`id_frecuencia`, `nombre` (`diario`, `semanal`, `quincenal`, `mensual`, `anual`) y `dias_intervalo` (1, 7, 15, 30, 365).

#### `Categoria`
`id_categoria`, `id_usuario` (FK, CASCADE), `id_categoria_padre` (autorrelación, SET NULL), `nombre`, `tipo` (`ingreso` o `gasto`).

#### `Cuenta`
`id_cuenta`, `id_usuario`, `id_moneda`, `nombre`, `tipo_cuenta` (`efectivo`, `debito`, `credito`, `inversion`), `saldo_actual`, `activa` (borrado lógico).

#### `Cuenta_Credito` (1:1 con `Cuenta`)
`id_cuenta` (PK y FK), `limite_credito`, `dia_corte`, `dia_pago_limite`. En una tarjeta, la **deuda es `−saldo_actual`**.

#### `Transaccion`
| Campo | Descripción |
|---|---|
| `id_transaccion` | PK |
| `id_usuario` | Dueño |
| `id_categoria` | **Opcional** (las transferencias no tienen categoría) |
| `id_transaccion_padre` | Autorrelación para cashback |
| `id_tipo_movimiento` | Flujo |
| `id_frecuencia` | Periodicidad (solo recurrentes) |
| `monto_total` | Costo global |
| `monto_interes` | Mora acumulada; no altera `monto_total` |
| `descripcion`, `fecha_movimiento`, `fecha_vencimiento` | Datos libres |
| `estado` | `completado`, `pendiente`, `cancelado`, `pago_parcial` |
| `es_recurrente`, `fecha_creacion` | Bandera y alta |

#### `Detalle_Transaccion`
`id_detalle`, `id_transaccion` (CASCADE), `id_cuenta`, `monto_parcial`, `fecha_pago` y **`rol`** (`origen` o `destino`, solo en transferencias; migración `0003`).

### 4.3. Lógica de dominio

**a) Borrado lógico.** No hay `DELETE` físico en tablas con histórico. Una cuenta inactiva no aparece por defecto ni admite movimientos.

**b) Saldos.** `saldo_actual = saldo_actual + monto_parcial × factor_multiplicador`. Ingreso suma, gasto resta, transferencia usa los roles `origen` (resta) y `destino` (suma).

**c) División de pagos.** Los `monto_parcial` de los detalles representan pagos reales desde distintas cuentas. El estado se deriva: sin detalles → `pendiente`; cobertura total → `completado`; parcial → `pago_parcial`.

**d) Transferencias.** Mueven fondos entre dos cuentas propias **de la misma moneda** y distintas entre sí. Un pago de tarjeta es una transferencia cuyo destino es una cuenta de crédito. **No existe tipo de cambio**: entre monedas distintas se rechaza con un error claro.

**e) Recurrencias.** Una obligación nace `pendiente` con `fecha_vencimiento`. Cuando esa fecha llega, el scheduler crea una nueva transacción `pendiente` con `fecha_vencimiento + dias_intervalo` y marca la original como no recurrente.
- El modelo **no guarda cuenta ni fecha de fin**, y no hay endpoints para pausar, cancelar ni editar la recurrencia.
- En la pantalla Recurrentes, la cuenta elegida se recuerda en el navegador (`localStorage`) solo para mostrar moneda y sugerirla al pagar.

**f) Mora y abonos.** Los abonos se registran como detalles; `monto_interes` acumula recargos sin tocar `monto_total`.

**g) Cashback.** Un ingreso con `id_transaccion_padre` apunta a la compra original. `costo_neto = monto_total + monto_interes − Σ cashbacks`.

**h) Edición de movimientos y transferencias.**
- Toda edición que cambia monto, cuenta o tipo **revierte el efecto original y aplica el nuevo** dentro de una sola transacción de base de datos, con rollback ante cualquier error. Se bloquean las cuentas implicadas (en orden de id).
- Valida saldo suficiente: una cuenta no crédito no puede quedar en negativo por la edición, y una tarjeta no puede superar su límite.
- **Campos bloqueados** (solo se permiten descripción, categoría, fecha y vencimiento) si el movimiento tiene abonos o pago parcial, interés por mora, un cashback vinculado, está cancelado o alguna de sus cuentas está inactiva (en ese último caso solo descripción y categoría). Intentar cambiar lo bloqueado devuelve `409` con el motivo.
- En un pago dividido, las partes se editan como un conjunto atómico y su suma debe coincidir con el total.
- Un movimiento generado por una recurrencia se edita como ocurrencia individual y no modifica la recurrencia.
- Una transferencia no puede tener origen igual a destino, y un pago de tarjeta debe seguir apuntando a una tarjeta.
- La detección de abonos es una heurística: `Detalle_Transaccion` no tiene fecha de creación, por lo que se comparan las fechas de pago de los detalles.

---

## 5. Catálogo de Endpoints de la API REST

**Base URL:** `http://127.0.0.1:8000/api/v1`
**Autenticación:** `Authorization: Bearer <token>` en todos los endpoints salvo registro y login.
**Errores:** `422` con el `detail` de Pydantic para cuerpos inválidos.

### 5.1. `/auth`
| Método y ruta | Descripción |
|---|---|
| `POST /auth/register` | Crea el usuario. `201`, `409` si el correo existe. |
| `POST /auth/login` | Devuelve `{access_token, token_type, expires_in}`. `401` credenciales, `403` cuenta no activa. |
| `GET /auth/me` | Perfil del usuario autenticado. |

Ejemplo de login: `{ "correo": "ana@ejemplo.com", "password": "Secreta123" }`.

### 5.2. Monedas y cuentas
| Método y ruta | Descripción |
|---|---|
| `GET /monedas` | Lista de monedas. |
| `POST /monedas` | Crea una moneda. `409` si el nombre existe. |
| `POST /cuentas` | Crea una cuenta. Una tarjeta exige `cuenta_credito` (`limite_credito`, `dia_corte`, `dia_pago_limite`). |
| `GET /cuentas` | Lista; `incluir_inactivas=true` para ver las desactivadas. |
| `PATCH /cuentas/{id}` | Edición parcial: nombre, moneda, tipo, saldo y detalle de crédito. |
| `DELETE /cuentas/{id}` | Borrado lógico (`activa=false`), idempotente. |

### 5.3. Categorías, tipos y frecuencias
| Método y ruta | Descripción |
|---|---|
| `GET /categorias` | Árbol de categorías con `subcategorias` anidadas. |
| `POST /categorias` | Crea una categoría (con `id_categoria_padre` opcional; mismo usuario y tipo que el padre). |
| `PATCH /categorias/{id}` | Edita nombre, tipo y padre; `quitar_padre: true` la deja como principal. |
| `GET /categorias/sugeridas` | Set de categorías sugeridas. |
| `POST /categorias/sugeridas` | Crea las sugeridas que falten (o solo las de `seleccion`) en una transacción. Devuelve `{creadas, existentes}`. |
| `GET /tipos-movimiento` | Catálogo de tipos con su factor. |
| `GET /frecuencias` | Catálogo de frecuencias de recurrencia. |

### 5.4. Transacciones
| Método y ruta | Descripción |
|---|---|
| `POST /transacciones` | Registra una transacción (con pagos divididos y recurrencia opcional). Actualiza saldos. |
| `GET /transacciones` | Lista filtrable: `fecha_desde`, `fecha_hasta`, `id_categoria` (incluye subcategorías), `id_cuenta`, `id_tipo_movimiento`, `es_recurrente`, `skip`, `limit` (1–500). |
| `POST /transacciones/{id}/abonos` | Registra un abono (`id_cuenta`, `monto_parcial`, `monto_interes` opcional). |
| `GET /transacciones/{id}/edicion` | Devuelve la transacción fresca, los campos editables (`campos`) y el `motivo` si hay bloqueos. |
| `PATCH /transacciones/{id}` | Edición parcial (ver abajo). |

**Registro (ejemplo de pago dividido):**
```json
{
  "id_categoria": 3, "id_tipo_movimiento": 2, "monto_total": 100,
  "descripcion": "Compra dividida", "fecha_movimiento": "2026-09-22T14:30:00",
  "detalles": [
    { "id_cuenta": 1, "monto_parcial": 60 },
    { "id_cuenta": 2, "monto_parcial": 40 }
  ]
}
```
Errores: `400` monto inválido, categoría incompatible o cuenta inactiva; `404` categoría, tipo, frecuencia, cuenta o padre inexistente; `422` suma de detalles mayor al total o recurrente sin frecuencia.

**Edición (`PATCH`):** solo se aplican los campos enviados. Campos: `id_categoria`, `id_tipo_movimiento`, `monto_total`, `descripcion`, `fecha_movimiento`, `fecha_vencimiento` y `detalles` (conjunto completo de partes). `null` borra la descripción y el vencimiento.
```json
{ "monto_total": 150, "descripcion": "Supermercado" }
```
**Respuesta:**
```json
{
  "transaccion": { "...": "TransaccionOut actualizado" },
  "saldos": [
    { "id_cuenta": 1, "nombre": "Efectivo", "saldo_anterior": "3258000.00", "saldo_actual": "3257850.00" }
  ]
}
```
`saldos` solo incluye las cuentas cuyo saldo cambió. Errores: `404` no existe o es de otro usuario; `409` campo bloqueado (con motivo); `400` saldo insuficiente, partes que no suman, categoría incompatible o cuenta inactiva; una transferencia se rechaza con `400` y se edita en `/transferencias`.

### 5.5. Transferencias y pago de tarjeta
| Método y ruta | Descripción |
|---|---|
| `POST /transferencias` | `{id_cuenta_origen, id_cuenta_destino, monto, descripcion?, fecha_movimiento?}`. Misma moneda. |
| `GET /transferencias/{id}/edicion` | Transferencia fresca, campos editables y motivo. |
| `PATCH /transferencias/{id}` | Edición parcial: `id_cuenta_origen`, `id_cuenta_destino`, `monto`, `descripcion`, `fecha_movimiento`. Devuelve `{transaccion, saldos}`. |
| `POST /tarjetas/{id_cuenta}/pagos` | Paga una tarjeta desde otra cuenta (`id_cuenta_origen`, `monto`). |

Errores de edición: `404` no existe o cuenta inexistente; `409` bloqueada (cuenta inactiva: solo descripción); `400` origen igual a destino, moneda distinta, saldo insuficiente o el destino de un pago de tarjeta deja de ser tarjeta.

### 5.6. Reportes (`/reportes`)
Todos los reportes aceptan rangos de fechas y no mezclan monedas.
| Ruta | Descripción |
|---|---|
| `GET /reportes/resumen` | Ingresos vs gastos por moneda. |
| `GET /reportes/mensual` | Ingresos vs gastos por mes (`id_moneda` opcional). |
| `GET /reportes/por-categoria` | Totales por categoría con porcentaje (`tipo`). |
| `GET /reportes/saldos` | Saldo por cuenta y total por moneda. |
| `GET /reportes/tarjetas` | Consumo por tarjeta de crédito. |
| `GET /reportes/kpis` | KPIs del período con variación contra el anterior (`comparar`). |
| `GET /reportes/acumulado` | Gasto acumulado día a día. |
| `GET /reportes/categorias` | Desglose jerárquico por categoría (`tipo`). |
| `GET /reportes/categorias/{id}/movimientos` | Movimientos de una categoría (`incluir_subcategorias`). |
| `GET /reportes/insights` | Sugerencias calculadas por reglas. |

### 5.7. Vistas y salud
| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/` | Login y registro |
| GET | `/dashboard` | Panel principal (el JS exige token) |
| GET | `/health` | `{"status":"ok"}` |
| GET | `/docs` | Swagger UI |

**Códigos HTTP usados:** 200, 201, 400, 401, 403, 404, 409, 422.

---

## 6. Manual del Usuario (Interfaz Web)

Abre `http://127.0.0.1:8000/`. El menú lateral da acceso a ocho pantallas. En móvil, el menú se abre con el botón de la barra superior.

### 6.1. Inicio de sesión y registro
Usa la pestaña **Registrarse** (nombre, correo y contraseña de al menos 8 caracteres) o **Iniciar sesión**. El enlace "Olvidé mi contraseña" abre un video de ayuda. **Cerrar sesión** está al pie del menú lateral.

### 6.2. Panel
- **Configuración inicial:** si falta una categoría de gasto o una cuenta activa, aparece un modal con dos pasos y accesos a **Categorías** y **Cuentas**.
- **Gasto rápido:** formulario de una línea (monto, categoría, cuenta, descripción). El botón **+** junto a Categoría crea una categoría sin salir.
- **Reporte resumido** del período.

### 6.3. Cuentas
Alta y edición de cuentas y monedas; las tarjetas piden límite, día de corte y día de pago. Desactivar una cuenta es un borrado lógico.

### 6.4. Categorías
- Árbol compacto con pestañas **Gastos** e **Ingresos** y contadores, búsqueda sin distinguir tildes y expandir o colapsar.
- **Sugeridas:** chips por tipo que se ocultan al agregarlas, más "Agregar todas".
- Alta, edición (modal con control segmentado Gasto "−" / Ingreso "+") y subcategorías en línea.

### 6.5. Registrar movimiento
- Formulario lateral: **Tipo** segmentado (Gasto rojo, Ingreso verde), categoría filtrada por tipo, cuenta, monto con separador de miles y moneda, fecha y hora, vencimiento (solo con tarjeta), frecuencia (solo si es recurrente) y descripción. **Dividir pago** reparte el total entre varias cuentas con el indicador "Asignado X / Total" y bloquea el guardado hasta que coincida.
- Al elegir el tipo Transferencia el formulario se bloquea y un botón lleva a la pantalla Transferencias.
- **Histórico** con atajos de rango (Hoy, 7 días por defecto, 30 días, Este mes, Todo), filtros automáticos con chips, paginación de 50 y estados de carga, vacío y error.
- Cada fila tiene **Abonar** (si hay saldo pendiente) y **Editar** (lápiz).

### 6.6. Editar un movimiento
1. Pulsa el lápiz de la fila (también en el panel de movimientos de Tarjetas).
2. El modal muestra los campos con los valores actuales. Los que no se pueden modificar aparecen deshabilitados con una nota que explica el motivo.
3. Si cambias monto, cuenta o tipo, un resumen indica el impacto, por ejemplo "La cuenta Efectivo pasará de X a Y".
4. **Guardar cambios** solo se habilita si hubo modificaciones. Los errores del servidor se muestran dentro del modal.
5. Se cierra con X, Escape, clic fuera o Cancelar; con cambios sin guardar pide confirmación. Al guardar, la fila se actualiza y se resalta sin recargar.
6. Si el movimiento ya no existe, el modal ofrece recargar.

### 6.7. Transferencias
- **Transferencia entre cuentas propias:** origen y destino se excluyen entre sí, botón **⇄** para intercambiar, saldo disponible visible, atajos de 25/50/100 %, resumen del impacto y aviso si las monedas difieren.
- **Pago de tarjeta:** muestra deuda actual, próximo vencimiento y límite; atajos **Pagar total** y **Otro monto**.
- **Histórico** con filtros y botón de editar por fila; el modal se adapta a transferencia o pago de tarjeta.

### 6.8. Tarjetas
Resumen de uso, deuda y vencimientos, grilla con estados (por ejemplo "Límite casi agotado") y panel lateral con los movimientos de cada tarjeta (con **Abonar** y **Editar**).

### 6.9. Recurrentes
- **Resumen superior:** gasto, ingreso y balance neto mensual estimados, agrupados por moneda (semanal × 4,33; quincenal × 2; mensual × 1; anual ÷ 12) y el próximo vencimiento global.
- **Nuevo pago recurrente** (panel colapsable): tipo segmentado, categoría, cuenta, monto con moneda, frecuencia (arranca en Mensual), primer vencimiento (hoy por defecto) con la fecha del siguiente pago, descripción y una vista previa ("Se generará un gasto de … cada semana, desde …").
- **Recurrencias activas:** pestañas Gastos e Ingresos con contador, vencimiento con texto relativo ("en 7 días", ámbar con 3 días o menos, rojo si venció), monto en rojo o verde y botón **Pagar** o **Registrar cobro** cuando hay algo pendiente. En pantallas chicas la tabla pasa a tarjetas.
- **Limitaciones:** no hay fecha de fin ni pausar, cancelar o editar recurrencias, porque el modelo y los services no lo soportan.

### 6.10. Reportes
Pantalla de decisión con KPIs y variación contra el período anterior, gasto acumulado, desglose jerárquico por categoría con sus movimientos, saldos por cuenta y moneda, deuda de tarjetas e insights.

### 6.11. Cashback
La interfaz no expone `id_transaccion_padre`: se registra por Swagger enviando un ingreso con ese campo apuntando a la compra original.

---

## 7. Mantenimiento y Resolución de Problemas

### 7.1. Conexión a MariaDB / XAMPP
| Síntoma | Causa probable | Solución |
|---|---|---|
| `Can't connect to MySQL server on 'localhost:3306'` | Servicio apagado | Inicia MySQL en el XAMPP Control Panel o `sudo systemctl start mariadb`. |
| `Access denied for user 'root'@'localhost'` | Credenciales | Ajusta `DATABASE_URL` (XAMPP suele ser `root` sin contraseña). |
| `Unknown database 'gestion_financiera'` | BD no creada | Créala y haz que coincida con `DATABASE_URL`. |
| `Address already in use` | Puerto ocupado | `uvicorn main:app --reload --port 8011`. |
| `No module named 'sqlalchemy'` | Python global en vez del venv | Usa `.\.venv\Scripts\python.exe -m uvicorn main:app --reload`. |
| phpMyAdmin no responde | Apache apagado | Inicia Apache en XAMPP. |

### 7.2. Migraciones de Alembic
```bash
alembic current                      # -> 0003_transferencias (head)
alembic upgrade head
alembic downgrade -1
alembic upgrade head --sql           # ver el SQL sin ejecutarlo
alembic revision --autogenerate -m "descripcion"
alembic stamp 0001_initial_schema    # adoptar una BD creada con modelo.sql
alembic check
```

### 7.3. Scheduler
- Los logs aparecen en la terminal de `uvicorn` (logger `app.tasks.scheduler`).
- Ejecución manual:
```bash
python -c "import asyncio; from app.tasks.scheduler import procesar_transacciones_recurrentes as p; print(asyncio.run(p()))"
```
- Desactivar: `SCHEDULER_ENABLED=false`. Cambiar la hora: `RECURRENCE_HOUR` y `RECURRENCE_MINUTE`.
- Consulta de estado:
```sql
SELECT id_transaccion, descripcion, estado, es_recurrente, id_frecuencia, fecha_vencimiento
FROM Transaccion WHERE es_recurrente=1 ORDER BY id_transaccion DESC;
```

### 7.4. Otros problemas frecuentes
- **`401` en el panel:** token vencido o ausente; vuelve a `/` e inicia sesión.
- **`403` en login:** la cuenta está inactiva o bloqueada.
- **`409` al editar:** el movimiento tiene abonos, cashback o cuentas inactivas; solo se pueden cambiar descripción, categoría y fecha.
- **"Moneda distinta" al transferir o editar:** no hay tipo de cambio; usa cuentas de la misma moneda.
- **Saldo insuficiente al editar:** la edición dejaría la cuenta en negativo o superaría el límite de la tarjeta.
- **Estilos desactualizados:** el servidor envía `no-cache` en `/static`; recarga sin caché (Ctrl+F5) tras actualizar.

### 7.5. Propuestas pendientes
- Columna `id_cuenta` en `Transaccion` (migración y cambio en el scheduler) para guardar la cuenta de las recurrencias.
- Fecha de fin, pausa, cancelación y edición de recurrencias.
- Tipo de cambio para transferencias y pagos entre monedas.
- Fecha de creación en `Detalle_Transaccion` para detectar abonos sin heurística.

---

**Fin del documento.**
