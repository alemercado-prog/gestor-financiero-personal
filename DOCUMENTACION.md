# DOCUMENTACION.md — Manual de Especificaciones Técnicas y Guía de Uso

**Sistema:** Gestor de Finanzas Personales
**Versión:** 0.1.0
**Base de datos:** MariaDB `gestion_financiera`
**Revisión Alembic:** `0002_cuenta_activa` (head)

> **Nota de fidelidad de este documento.** En la raíz **no existe `schema.sql`**; el esquema canónico es **`modelo.sql`**. Tampoco existe `requirements.txt` (las dependencias viven en `.venv`, gestionadas con `uv`). El frontend está implementado con **HTML5 + CSS3 propio + JavaScript Vanilla** (no Tailwind ni Alpine.js). Todo lo aquí descrito refleja el código real del proyecto.

---

## Índice

1. [Introducción y Visión General](#1-introducción-y-visión-general)
2. [Arquitectura de Software y Stack Tecnológico](#2-arquitectura-de-software-y-stack-tecnológico)
3. [Guía de Instalación, Configuración y Despliegue](#3-guía-de-instalación-configuración-y-despliegue)
4. [Modelo de Datos y Reglas de Negocio](#4-modelo-de-datos-y-reglas-de-negocio)
5. [Catálogo Completo de Endpoints de la API REST](#5-catálogo-completo-de-endpoints-de-la-api-rest)
6. [Manual del Usuario (Flujos en la Interfaz Web)](#6-manual-del-usuario-flujos-en-la-interfaz-web)
7. [Mantenimiento y Resolución de Problemas](#7-mantenimiento-y-resolución-de-problemas)

---

## 1. Introducción y Visión General

### 1.1. Propósito
El **Gestor de Finanzas Personales** es una aplicación web (API REST + interfaz web) para administrar de forma integral las finanzas de una persona: cuentas en múltiples divisas, tarjetas de crédito, categorización jerárquica de ingresos y gastos, división de pagos, automatización de recurrencias y control de reintegros/cashback. Está pensado para ejecutarse de forma local sobre **MariaDB (XAMPP)** y ser consumido desde un navegador.

### 1.2. Capacidades clave
| Capacidad | Descripción |
|---|---|
| **Autenticación y seguridad** | Registro/login con contraseñas cifradas con **bcrypt** y sesiones mediante **JWT**; perfil de usuario. |
| **Borrado lógico** | Usuarios y cuentas se desactivan sin eliminarse físicamente, preservando el histórico. |
| **Multimoneda** | Catálogo de monedas (PYG, USD, EUR…) y cuentas vinculadas a cada divisa. |
| **Tarjetas de crédito** | Subtipado 1:1 `Cuenta` ↔ `Cuenta_Credito` con límite, día de corte y día de pago. |
| **Categorías jerárquicas** | Árbol de categorías/subcategorías para ingresos y gastos. |
| **Tipos normalizados** | Catálogo `Tipo_Movimiento` con `factor_multiplicador` (1, −1, 0). |
| **Pagos divididos** | Una `Transaccion` puede saldarse desde varias cuentas vía `Detalle_Transaccion`. |
| **Recurrencias automáticas** | APScheduler genera la siguiente ocurrencia según `Frecuencia_Recurrencia.dias_intervalo`. |
| **Pagos parciales y mora** | Abonos parciales, estado `pago_parcial` y acumulación de `monto_interes`. |
| **Cashback/reintegros** | Ingresos vinculados a la compra original mediante `id_transaccion_padre`. |
| **Interfaz web** | Login/registro, dashboard con resumen por moneda, cuentas, formulario de movimientos e histórico. |

---

## 2. Arquitectura de Software y Stack Tecnológico

### 2.1. Backend
- **Lenguaje:** Python **3.12+** (el entorno virtual usa CPython 3.12.8).
- **Framework:** **FastAPI** (asíncrono) con **Uvicorn** como servidor ASGI.
- **Patrón en capas:** `endpoints` (HTTP) → `services` (lógica de negocio) → `models` (ORM) + `schemas` (DTOs Pydantic).
- **Validación:** **Pydantic v2** (`pydantic-settings` para configuración).

### 2.2. Base de Datos
- **Motor:** **MariaDB** (XAMPP, `localhost:3306`). Versión detectada en desarrollo: `10.4.32-MariaDB`.
- **Driver async:** `aiomysql`; **driver sync** para migraciones: `pymysql`.
- **ORM:** **SQLAlchemy 2.0** (estilo declarativo tipado, `Mapped[...]`).
- **Migraciones:** **Alembic** (`0001_initial_schema`, `0002_cuenta_activa`).
- **Transacciones:** sesiones `async_sessionmaker`; bloqueo pesimista con `SELECT ... FOR UPDATE` para operar saldos de forma segura. (MariaDB 10.4 no soporta `SKIP LOCKED`; se usa `FOR UPDATE` simple.)

### 2.3. Seguridad
- **Contraseñas:** `bcrypt` nativo (12 rondas), ejecutado en `asyncio.to_thread` para no bloquear el event loop. Se recorta a 72 bytes (límite de bcrypt).
- **JWT:** `PyJWT`, algoritmo **HS256**; claims `sub` (id de usuario), `iat`, `exp`, `type="access"`. Expiración configurable (`ACCESS_TOKEN_EXPIRE_MINUTES`, por defecto 60 min).
- **Autorización:** dependencia `get_current_user` que extrae el token de `Authorization: Bearer <token>`, valida firma/expiración y comprueba que la cuenta esté activa.

### 2.4. Motor de tareas en segundo plano
- **APScheduler 3.x** (`AsyncIOScheduler`) integrado en el ciclo de vida de FastAPI (`lifespan`).
- **Job diario** (`transacciones_recurrentes_diarias`) con `CronTrigger` a la hora/minuto configurados (por defecto **00:05**), `coalesce=True`, `max_instances=1`, `misfire_grace_time=3600`.

### 2.5. Frontend Web
- **HTML5** (plantillas Jinja2 servidas por FastAPI) + **CSS3 propio** (`app/static/css/styles.css`, sin dependencias externas) + **JavaScript Vanilla**.
- Comunicación con la API por `fetch` y rutas relativas (`/api/v1/...`), sin problemas de CORS.
- **JWT almacenado en `localStorage`**.

> *Nota:* `OPENCODE.md` menciona Tailwind CSS / Alpine.js como opción de stack; la implementación actual no las usa para poder funcionar sin conexión. Sustituir el CSS por Tailwind es sencillo si se desea.

### 2.6. Estructura del proyecto
```text
codigo/
├── alembic/                      # Migraciones de estructura para MariaDB
│   ├── env.py                    # Entorno Alembic (async aiomysql / offline pymysql)
│   ├── script.py.mako            # Plantilla de revisiones
│   └── versions/
│       ├── 0001_initial_schema.py
│       └── 0002_cuenta_activa.py
├── app/
│   ├── api/                      # Capa HTTP
│   │   ├── deps.py               # Dependencias (sesión BD, get_current_user)
│   │   └── v1/
│   │       ├── router.py         # Agregador de routers v1
│   │       └── endpoints/
│   │           ├── auth.py       # /auth (registro, login, perfil)
│   │           ├── cuentas.py    # /monedas y /cuentas
│   │           ├── categorias.py # /categorias y /tipos-movimiento
│   │           ├── transacciones.py # /transacciones y abonos
│   │           └── views.py      # Vistas HTML (/, /dashboard)
│   ├── core/
│   │   ├── config.py             # Configuración (.env) con pydantic-settings
│   │   └── security.py           # bcrypt + JWT
│   ├── db/
│   │   ├── base.py               # DeclarativeBase
│   │   └── session.py            # create_async_engine + async_sessionmaker
│   ├── models/                   # Modelos SQLAlchemy (9 tablas)
│   │   ├── enums.py              # Enumeraciones de dominio
│   │   ├── usuario.py, moneda.py, tipo_movimiento.py,
│   │   ├── frecuencia_recurrencia.py, categoria.py, cuenta.py,
│   │   ├── cuenta_credito.py, transaccion.py, detalle_transaccion.py
│   │   └── __init__.py           # Registra todos los modelos en Base.metadata
│   ├── schemas/                  # DTOs Pydantic v2
│   │   ├── auth.py, cuenta.py, categoria.py, transaccion.py
│   ├── services/                 # Lógica de negocio
│   │   ├── auth_service.py, cuenta_service.py,
│   │   ├── categoria_service.py, transaccion_service.py
│   ├── tasks/
│   │   └── scheduler.py          # APScheduler + job de recurrencias
│   ├── static/                   # Archivos servidos en /static
│   │   ├── css/styles.css
│   │   └── js/{api.js, auth.js, dashboard.js}
│   └── templates/                # Plantillas Jinja2
│       ├── index.html            # Login/Registro
│       └── dashboard.html        # Panel principal
├── .env                          # Variables de entorno (no versionado)
├── .env.example                  # Plantilla de variables de entorno
├── .gitignore
├── alembic.ini                   # Configuración de Alembic
├── main.py                       # Punto de entrada FastAPI (app + lifespan + static)
├── modelo.sql                    # Esquema SQL de respaldo (DDL V4)
├── OPENCODE.md                   # Especificación funcional del proyecto
├── TESTING_PLAN.md               # Plan de pruebas E2E
└── DOCUMENTACION.md              # Este documento
```

**Explicación de carpetas**
- `app/api/`: routers, endpoints y dependencias HTTP.
- `app/core/`: configuración central y utilidades de seguridad.
- `app/db/`: conexión asíncrona a MariaDB y base declarativa.
- `app/models/`: mapeo ORM de las 9 tablas.
- `app/schemas/`: contratos de entrada/salida (validación y serialización).
- `app/services/`: reglas de negocio (saldos, cashback, recurrencia, abonos).
- `app/tasks/`: automatización con APScheduler.
- `app/static/`: CSS y JavaScript del frontend.
- `app/templates/`: vistas HTML (Jinja2).
- `alembic/`: historial de migraciones de la base.

---

## 3. Guía de Instalación, Configuración y Despliegue

### 3.0. Requisitos comunes
- **MariaDB/MySQL** escuchando en `localhost:3306` (se recomienda **XAMPP**).
- **Python 3.12+**.
- **uv** (gestor de entorno/paquetes) — recomendado. Alternativa: `venv` + `pip`.
- Cliente MySQL/MariaDB (`mysql`) o **phpMyAdmin** para administrar la BD.

### 3.1. Instalación en Linux (CachyOS / Arch / Ubuntu)

**a) Requisitos previos**
```bash
# Arch / CachyOS
sudo pacman -S mariadb
sudo mariadb-install-db --user=mysql --basedir=/usr --datadir=/var/lib/mysql
sudo systemctl enable --now mariadb

# Ubuntu/Debian
sudo apt update && sudo apt install mariadb-server
sudo systemctl enable --now mariadb

# Instalar uv (si no está)
curl -LsSf https://astral.sh/uv/install.sh | sh
```
> Con **XAMPP** en Linux basta con iniciar MariaDB desde `/opt/lampp/lampp start` (puerto 3306).

**b) Entorno virtual e instalación de dependencias**
```bash
cd "/ruta/al/proyecto/codigo"

# Crear entorno virtual con uv (Python 3.12)
uv venv --python 3.12 .venv
source .venv/bin/activate

# Instalar dependencias (no hay requirements.txt; se instalan por nombre)
uv pip install fastapi "uvicorn[standard]" "sqlalchemy[asyncio]" aiomysql pymysql \
    alembic pydantic pydantic-settings "bcrypt" "pyjwt" "apscheduler<4" jinja2 \
    email-validator httpx greenlet

# Opcional: generar un requirements.txt congelado
uv pip freeze > requirements.txt
```

**c) Configurar variables de entorno (`.env`)**
```bash
cp .env.example .env
```
Contenido de `.env` (valores actuales del proyecto; las `SCHEDULER_*` son opcionales y usan estos valores por defecto):
```dotenv
PROJECT_NAME=Gestor de Finanzas Personales
ENVIRONMENT=development
DEBUG=true

DATABASE_URL=mysql+aiomysql://root:@localhost:3306/gestion_financiera
DB_ECHO=false

SECRET_KEY=UBfgK09mCpTWSJ2b-mXV21cCq8vhoqSgSNmg1IW0hBiBDMAuvCshstBWd2Tw_B4o
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=60

SCHEDULER_ENABLED=true
RECURRENCE_HOUR=0
RECURRENCE_MINUTE=5
```
> Genera tu propia `SECRET_KEY`: `python -c "import secrets; print(secrets.token_urlsafe(48))"`.

**d) Crear la base de datos**
```bash
mysql -u root -e "CREATE DATABASE IF NOT EXISTS gestion_financiera \
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root -e "SHOW DATABASES LIKE 'gestion_financiera';"
```

**e) Ejecutar migraciones**
```bash
alembic upgrade head          # crea todas las tablas + seed de catálogos
alembic current               # -> 0002_cuenta_activa (head)
```

**f) Iniciar el servidor de desarrollo**
```bash
uvicorn main:app --reload
# API:    http://127.0.0.1:8000
# Swagger: http://127.0.0.1:8000/docs
# Web:    http://127.0.0.1:8000/
```
> Si el puerto 8000 está ocupado: `uvicorn main:app --reload --port 8011`.

### 3.2. Instalación en Windows (PowerShell / CMD)

**a) Requisitos previos**
1. Instalar **XAMPP para Windows**.
2. Abrir **XAMPP Control Panel** → pulsar **Start** en **MySQL** (queda en `localhost:3306`).
3. Instalar **Python 3.12+** marcando **"Add Python to PATH"**.

**b) Entorno virtual y dependencias (PowerShell)**
```powershell
cd "C:\ruta\al\proyecto\codigo"

# Opción A: con uv
uv venv --python 3.12 .venv
.\.venv\Scripts\Activate.ps1

# Opción B: con venv nativo
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# Instalar dependencias
python -m pip install fastapi "uvicorn[standard]" "sqlalchemy[asyncio]" aiomysql pymysql ^
    alembic pydantic pydantic-settings bcrypt pyjwt "apscheduler<4" jinja2 ^
    email-validator httpx greenlet
```
> **En CMD** (símbolo del sistema) la activación es: `.venv\Scripts\activate.bat`.
> Si PowerShell bloquea la activación, ejecuta una vez:
> `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`

**c) Configurar `.env`**
```powershell
Copy-Item .env.example .env
```
Edita `.env` con las credenciales de XAMPP (root suele ir sin contraseña):
```dotenv
DATABASE_URL=mysql+aiomysql://root:@localhost:3306/gestion_financiera
```
> **Sobre el nombre de la BD:** el nombre es libre siempre que coincida con el que crees. El enunciado menciona `gestor_finanzas`; el proyecto viene configurado con `gestion_financiera`. Cámbialo en ambos sitios (creación + `.env`) si prefieres otro.

**d) Crear la base de datos**
- **phpMyAdmin:** abrir `http://localhost/phpmyadmin` → *Nueva* → nombre `gestion_financiera` → cotejamiento `utf8mb4_unicode_ci` → Crear.
- **CLI:**
```powershell
cd C:\xampp\mysql\bin
.\mysql.exe -u root -e "CREATE DATABASE IF NOT EXISTS gestion_financiera CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
```

**e) Migraciones y arranque**
```powershell
alembic upgrade head
uvicorn main:app --reload
# Navegador: http://127.0.0.1:8000/
```

### 3.3. Despliegue (notas)
- Para producción, ejecuta sin `--reload` y con varios workers: `uvicorn main:app --host 0.0.0.0 --port 8000 --workers 4` (detrás de un proxy inverso).
- El **scheduler** debe correr en **un solo proceso** para evitar duplicados (el job ya usa `max_instances=1` y `coalesce=True`, pero idealmente un scheduler dedicado).
- Protege `SECRET_KEY`, no expongas `DEBUG=true` y usa HTTPS.

---

## 4. Modelo de Datos y Reglas de Negocio

### 4.1. Convenciones de tipos
- `INT AUTO_INCREMENT` → claves primarias.
- `VARCHAR(n)` → textos; `DECIMAL(15,2)` → dinero.
- `ENUM(...)` → estados y tipos; `TINYINT(1)` → banderas booleanas.
- `DATETIME`/`DATE` → fechas y horas; `DEFAULT CURRENT_TIMESTAMP` en marcas de tiempo.
- `ON DELETE CASCADE` / `ON DELETE SET NULL` en claves foráneas según el histórico.

### 4.2. Diccionario de datos

#### 4.2.1. `Usuario`
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_usuario` | INT | PK, AUTO_INCREMENT | Identificador |
| `nombre` | VARCHAR(100) | NOT NULL | Nombre del usuario |
| `correo` | VARCHAR(100) | NOT NULL, **UNIQUE** | Login (se normaliza a minúsculas) |
| `password_hash` | VARCHAR(255) | NOT NULL | Hash bcrypt |
| `estado_cuenta` | ENUM('activo','inactivo','bloqueado') | DEFAULT 'activo' | Borrado lógico |
| `ultimo_acceso` | DATETIME | NULL | Se actualiza en cada login |
| `fecha_registro` | DATETIME | DEFAULT CURRENT_TIMESTAMP | Alta |

#### 4.2.2. `Moneda`
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_moneda` | INT | PK, AUTO_INCREMENT | Identificador |
| `nombre` | VARCHAR(50) | NOT NULL | Ej. "Guaraní" |
| `simbolo` | VARCHAR(5) | NOT NULL | Ej. "₲", "USD" |

#### 4.2.3. `Tipo_Movimiento` (catálogo)
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_tipo_movimiento` | INT | PK, AUTO_INCREMENT | Identificador |
| `nombre` | VARCHAR(50) | NOT NULL | `ingreso`, `gasto`, `transferencia` |
| `factor_multiplicador` | INT | NOT NULL | **1** ingreso, **−1** gasto, **0** transferencia |

#### 4.2.4. `Frecuencia_Recurrencia` (catálogo)
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_frecuencia` | INT | PK, AUTO_INCREMENT | Identificador |
| `nombre` | VARCHAR(50) | NOT NULL | `diario`, `semanal`, `quincenal`, `mensual`, `anual` |
| `dias_intervalo` | INT | NOT NULL | 1, 7, 15, 30, 365 |

#### 4.2.5. `Categoria` (árbol)
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_categoria` | INT | PK, AUTO_INCREMENT | Identificador |
| `id_usuario` | INT | NOT NULL, FK → `Usuario` **ON DELETE CASCADE** | Dueño |
| `id_categoria_padre` | INT | NULL, FK → `Categoria` **ON DELETE SET NULL** | Autorrelación jerárquica |
| `nombre` | VARCHAR(50) | NOT NULL | Nombre |
| `tipo` | ENUM('ingreso','gasto') | NOT NULL | Naturaleza |

#### 4.2.6. `Cuenta` (tabla padre del subtipado)
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_cuenta` | INT | PK, AUTO_INCREMENT | Identificador |
| `id_usuario` | INT | NOT NULL, FK → `Usuario` **CASCADE** | Dueño |
| `id_moneda` | INT | NOT NULL, FK → `Moneda` | Divisa |
| `nombre` | VARCHAR(100) | NOT NULL | Nombre |
| `tipo_cuenta` | ENUM('efectivo','debito','credito','inversion') | NOT NULL | Tipo |
| `saldo_actual` | DECIMAL(15,2) | DEFAULT 0.00 | Saldo |
| `activa` | TINYINT(1) | NOT NULL, DEFAULT 1 | Borrado lógico (migración `0002`) |

#### 4.2.7. `Cuenta_Credito` (tabla hija 1:1)
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_cuenta` | INT | **PK y FK** → `Cuenta` **ON DELETE CASCADE** | Comparte PK con `Cuenta` |
| `limite_credito` | DECIMAL(15,2) | NOT NULL | Límite |
| `dia_corte` | INT | NOT NULL | 1–31 |
| `dia_pago_limite` | INT | NOT NULL | 1–31 |

#### 4.2.8. `Transaccion`
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_transaccion` | INT | PK, AUTO_INCREMENT | Identificador |
| `id_usuario` | INT | NOT NULL, FK → `Usuario` **CASCADE** | Dueño |
| `id_categoria` | INT | NOT NULL, FK → `Categoria` | Categoría |
| `id_transaccion_padre` | INT | NULL, FK → `Transaccion` **SET NULL** | Autorrelación (cashback) |
| `id_tipo_movimiento` | INT | NOT NULL, FK → `Tipo_Movimiento` | Flujo |
| `id_frecuencia` | INT | NULL, FK → `Frecuencia_Recurrencia` | Periodicidad |
| `monto_total` | DECIMAL(15,2) | NOT NULL | Costo global |
| `monto_interes` | DECIMAL(15,2) | DEFAULT 0.00 | Mora (no altera `monto_total`) |
| `descripcion` | VARCHAR(255) | NULL | Detalle libre |
| `fecha_movimiento` | DATETIME | NULL | Fecha del hecho |
| `fecha_vencimiento` | DATE | NULL | Vencimiento |
| `estado` | ENUM('completado','pendiente','cancelado','pago_parcial') | DEFAULT 'pendiente' | Estado |
| `es_recurrente` | TINYINT(1) | DEFAULT 0 | Bandera de recurrencia |
| `fecha_creacion` | DATETIME | DEFAULT CURRENT_TIMESTAMP | Alta |

#### 4.2.9. `Detalle_Transaccion`
| Campo | Tipo | Restricciones | Descripción |
|---|---|---|---|
| `id_detalle` | INT | PK, AUTO_INCREMENT | Identificador |
| `id_transaccion` | INT | NOT NULL, FK → `Transaccion` **CASCADE** | Transacción |
| `id_cuenta` | INT | NOT NULL, FK → `Cuenta` | Cuenta usada |
| `monto_parcial` | DECIMAL(15,2) | NOT NULL | Porción |
| `fecha_pago` | DATETIME | DEFAULT CURRENT_TIMESTAMP | Fecha del pago/abono |

> **Nulabilidad:** por el diseño de `modelo.sql`, varias columnas con `DEFAULT` son técnicamente `NULL`-ables; la capa de aplicación **siempre** asigna valor (y aplica los `NOT NULL` a nivel de modelo/servicio).

### 4.3. Lógica de dominio detallada

**a) Borrado lógico.** No se ejecutan `DELETE` físicos en tablas con histórico (`Usuario`, `Cuenta`, `Transaccion`):
- Usuario: `estado_cuenta='inactivo'`/`'bloqueado'` → login `403` y `/auth/me` `403`.
- Cuenta: `activa=false` → no aparece en el listado por defecto, no admite movimientos (`400`), pero la fila y sus detalles persisten.

**b) Subtipado 1:1 `Cuenta` ↔ `Cuenta_Credito`.** Solo cuando `tipo_cuenta='credito'`; la hija comparte la PK/FK `id_cuenta`. La creación exige `cuenta_credito` en ese tipo (y lo prohíbe en los demás).

**c) Categorías jerárquicas.** `id_categoria_padre` (autorrelación) construye el árbol. Una subcategoría debe ser del **mismo usuario** y **mismo tipo** que su padre. `GET /categorias` devuelve las raíces con `subcategorias` anidadas recursivamente.

**d) Tipos normalizados y factor multiplicador.** El saldo se actualiza con:
```
saldo_actual = saldo_actual + (monto_parcial × factor_multiplicador)
```
`ingreso` (+1) suma, `gasto` (−1) resta, `transferencia` (0) no altera.

**e) División de transacciones (`Transaccion` vs `Detalle_Transaccion`).** `monto_total` es el costo global; los `monto_parcial` de los detalles representan pagos reales desde distintas cuentas. El estado se deriva: sin detalles → `pendiente`; cobertura total → `completado`; cobertura parcial → `pago_parcial`.

**f) Recurrencias.** Una obligación nace en `pendiente` con `fecha_vencimiento`. Si `es_recurrente=1` e `id_frecuencia` está seteado, el scheduler calcula la siguiente fecha:
```
siguiente_fecha = fecha_vencimiento + dias_intervalo
```
y crea una **nueva** transacción `pendiente`; la ocurrencia original se marca `es_recurrente=0` para evitar duplicados.

**g) Mora y pagos parciales.** Los abonos se registran como detalles; el estado pasa a `pago_parcial` o `completado`. `monto_interes` **acumula** recargos por retraso y **nunca modifica** `monto_total`.

**h) Cashback/reintegros.** Un ingreso con `id_transaccion_padre` apunta a la compra original. El **costo neto real** es:
```
costo_neto = monto_total_compra + monto_interes − Σ(cashbacks vinculados)
```

---

## 5. Catálogo Completo de Endpoints de la API REST

**Base URL:** `http://127.0.0.1:8000/api/v1`
**Autenticación:** `Authorization: Bearer <token>` (JWT) en todos los endpoints marcados como *Requiere JWT*.
**Errores de validación:** los cuerpos inválidos devuelven `422 Unprocessable Entity` con `detail` de Pydantic.

### 5.1. Módulo `/auth`

#### `POST /auth/register` — *Público*
**Request:**
```json
{ "nombre": "Ana E2E", "correo": "ana@ejemplo.com", "password": "Secreta123" }
```
**Response `201`:**
```json
{
  "id_usuario": 1, "nombre": "Ana E2E", "correo": "ana@ejemplo.com",
  "estado_cuenta": "activo", "ultimo_acceso": null,
  "fecha_registro": "2026-09-22T14:30:00"
}
```
**Códigos:** `201` creado · `409` correo ya registrado · `422` email/password inválidos.

#### `POST /auth/login` — *Público*
**Request:** `{ "correo": "ana@ejemplo.com", "password": "Secreta123" }`
**Response `200`:**
```json
{ "access_token": "<JWT>", "token_type": "bearer", "expires_in": 3600 }
```
**Códigos:** `200` · `401` credenciales incorrectas · `403` cuenta no activa · `422`.
*Efecto:* actualiza `Usuario.ultimo_acceso`.

#### `GET /auth/me` — *Requiere JWT*
**Response `200`:** igual estructura que `UserOut` del registro.
**Códigos:** `200` · `401` sin token/inválido · `403` cuenta inactiva.

### 5.2. Módulo `/monedas`

#### `GET /monedas` — *Requiere JWT*
**Response `200`:** `[{ "id_moneda": 1, "nombre": "Guaraní", "simbolo": "₲" }, ...]`

#### `POST /monedas` — *Requiere JWT*
**Request:** `{ "nombre": "Dólar", "simbolo": "USD" }`
**Response `201`:** el objeto creado.
**Códigos:** `201` · `409` nombre duplicado · `422`.

### 5.3. Módulo `/cuentas`

#### `POST /cuentas` — *Requiere JWT*
**Request (cuenta estándar):**
```json
{ "id_moneda": 1, "nombre": "Caja", "tipo_cuenta": "efectivo", "saldo_actual": 1000000 }
```
**Request (tarjeta de crédito):**
```json
{
  "id_moneda": 2, "nombre": "Visa", "tipo_cuenta": "CREDITO", "saldo_actual": 0,
  "cuenta_credito": { "limite_credito": 5000000, "dia_corte": 15, "dia_pago_limite": 25 }
}
```
**Response `201`:**
```json
{
  "id_cuenta": 3, "id_usuario": 1, "id_moneda": 2, "nombre": "Visa",
  "tipo_cuenta": "credito", "saldo_actual": "0.00", "activa": true,
  "moneda": { "id_moneda": 2, "nombre": "Dólar", "simbolo": "USD" },
  "cuenta_credito": { "id_cuenta": 3, "limite_credito": "5000000.00", "dia_corte": 15, "dia_pago_limite": 25 }
}
```
**Códigos:** `201` · `404` moneda inexistente · `422` (crédito sin detalle, detalle en no-crédito, días fuera de 1–31, límite ≤ 0).

#### `GET /cuentas` — *Requiere JWT*
**Query opcional:** `incluir_inactivas=true|false` (por defecto `false`).
**Response `200`:** lista de cuentas con `saldo_actual`, `moneda` anidada y `cuenta_credito` cuando aplica.

#### `DELETE /cuentas/{id_cuenta}` — *Requiere JWT*
**Response `200`:** la cuenta con `"activa": false` (borrado lógico, idempotente).
**Códigos:** `200` · `404` no existe o es de otro usuario.

### 5.4. Módulo `/categorias` y `/tipos-movimiento`

#### `POST /categorias` — *Requiere JWT*
**Request:** `{ "nombre": "Supermercado", "tipo": "gasto", "id_categoria_padre": 1 }`
**Response `201`:**
```json
{ "id_categoria": 3, "id_usuario": 1, "id_categoria_padre": 1,
  "nombre": "Supermercado", "tipo": "gasto", "subcategorias": [] }
```
**Códigos:** `201` · `400` tipo distinto al padre · `404` padre inexistente/ajeno · `422` tipo inválido.

#### `GET /categorias` — *Requiere JWT*
**Response `200` (árbol):**
```json
[
  { "id_categoria": 1, "id_usuario": 1, "id_categoria_padre": null, "nombre": "Alimentación", "tipo": "gasto",
    "subcategorias": [
      { "id_categoria": 3, "id_usuario": 1, "id_categoria_padre": 1, "nombre": "Supermercado", "tipo": "gasto",
        "subcategorias": [] }
    ] }
]
```

#### `GET /tipos-movimiento` — *Requiere JWT*
**Response `200`:**
```json
[
  { "id_tipo_movimiento": 1, "nombre": "ingreso", "factor_multiplicador": 1 },
  { "id_tipo_movimiento": 2, "nombre": "gasto", "factor_multiplicador": -1 },
  { "id_tipo_movimiento": 3, "nombre": "transferencia", "factor_multiplicador": 0 }
]
```

### 5.5. Módulo `/transacciones`

#### `POST /transacciones` — *Requiere JWT*
**Request (pago dividido):**
```json
{
  "id_categoria": 3, "id_tipo_movimiento": 2, "monto_total": 100,
  "descripcion": "Compra dividida", "fecha_movimiento": "2026-09-22T14:30:00",
  "fecha_vencimiento": "2026-10-05", "es_recurrente": false,
  "id_transaccion_padre": null,
  "detalles": [
    { "id_cuenta": 1, "monto_parcial": 60 },
    { "id_cuenta": 2, "monto_parcial": 40 }
  ]
}
```
**Campos de `detalles[]`:** `id_cuenta`, `monto_parcial` (>0), `fecha_pago` (opcional).
**Response `201`:** objeto `TransaccionOut` con `estado`, `monto_total`, `monto_interes`, `tipo_movimiento`, `categoria` y `detalles`.
**Efectos:** crea la transacción y los detalles; actualiza `Cuenta.saldo_actual` con `monto_parcial × factor`.
**Códigos:** `201` · `400` monto inválido / categoría-tipo incompatible / cuenta inactiva · `404` categoría, tipo, frecuencia, cuenta o padre inexistente · `422` (suma de detalles > total, recurrente sin frecuencia, etc.).

#### `GET /transacciones` — *Requiere JWT*
**Query:** `fecha_desde` (date), `fecha_hasta` (date), `id_categoria` (int), `id_cuenta` (int), `skip` (≥0, def. 0), `limit` (1–500, def. 100).
**Response `200`:** lista de `TransaccionOut`. El filtro de fechas usa `COALESCE(fecha_movimiento, fecha_creacion)`.

#### `POST /transacciones/{id_transaccion}/abonos` — *Requiere JWT*
**Request:**
```json
{ "id_cuenta": 1, "monto_parcial": 400, "monto_interes": 50, "fecha_pago": "2026-09-22T15:00:00" }
```
**Response `201`:** la transacción actualizada (`estado="pago_parcial"` o `"completado"`).
**Códigos:** `201` · `400` sobre-pago / cuenta inactiva · `404` transacción o cuenta inexistente · `409` transacción ya `completado`/`cancelado` · `422` monto ≤ 0.

### 5.6. Recurrencias
> **No existe un endpoint `/recurrencias`.** La programación se hace creando una transacción con `es_recurrente: true` e `id_frecuencia` (obtenidos del catálogo, hoy solo consultable por SQL). El **job diario** de APScheduler (00:05 por defecto) genera las siguientes ocurrencias automáticamente; también puede dispararse manualmente:
```bash
.venv/bin/python -c "import asyncio; from app.tasks.scheduler import procesar_transacciones_recurrentes as p; print(asyncio.run(p()))"
```

### 5.7. Vistas y salud
| Método | Ruta | Acceso | Respuesta |
|---|---|---|---|
| GET | `/` | Público | HTML login/registro |
| GET | `/dashboard` | Público (el JS exige token) | HTML dashboard |
| GET | `/health` | Público | `{"status":"ok"}` |
| GET | `/docs` | Público | Swagger UI |
| GET | `/static/...` | Público | CSS/JS |

**Códigos HTTP usados:** `200 OK`, `201 Created`, `400 Bad Request`, `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, `409 Conflict`, `422 Unprocessable Entity`.

---

## 6. Manual del Usuario (Flujos en la Interfaz Web)

> Acceso: abre `http://127.0.0.1:8000/`. El frontend guarda el JWT en `localStorage` (clave `gestor_finanzas_token`) y consulta la API por `fetch`.

### Paso 1 · Inicio de sesión y registro
1. En `/`, usa la pestaña **Registrarse**: nombre, correo y contraseña (≥ 8 caracteres). Se crea la cuenta e inicia sesión automáticamente.
2. En adelante usa **Iniciar sesión** con correo y contraseña.
3. Si el token es válido, `/` redirige directo a `/dashboard`. El botón **Salir** borra el token y vuelve al login.

### Paso 2 · Configuración inicial (monedas y cuentas)
1. En el dashboard, abre el panel **"Nueva moneda"** y crea tus divisas (ej. `Guaraní`/`₲`, `Dólar`/`USD`).
2. Abre **"Nueva cuenta"**: elige moneda, nombre, tipo (**Efectivo / Débito / Crédito / Inversión**) y saldo inicial.
3. Si eliges **Crédito**, aparecen los campos **límite de crédito**, **día de corte** y **día de pago** (se guardan en `Cuenta_Credito`, relación 1:1).
4. La lista **"Cuentas y tarjetas de crédito"** muestra saldo y, en tarjetas, corte/pago. El **Resumen de saldos por moneda** se actualiza solo.

### Paso 3 · Personalización de categorías
1. Abre el panel **"Nueva categoría"**: nombre, tipo (**Gasto / Ingreso**) y, opcionalmente, **categoría padre**.
2. Para jerarquía, elige una categoría padre del mismo tipo (ej. *Supermercado* dentro de *Alimentación*).
3. El selector de categoría del formulario de movimientos muestra la jerarquía **indentada**.

### Paso 4 · Registro de movimientos diarios
1. En **"Registrar movimiento"** elige **Tipo de movimiento** (ingreso/gasto/transferencia) → el selector de categorías se filtra por el tipo.
2. Indica **Monto total**, opcionalmente fecha y vencimiento, y una **descripción**.
3. Sin activar la división, la cuenta única toma el monto total automáticamente.
4. Pulsa **Registrar movimiento**. El saldo de la cuenta se actualiza y la operación aparece en el **Histórico** como `completado`.

### Paso 5 · Registro de pagos divididos
1. Marca **"Dividir pago entre múltiples cuentas"**.
2. Añade filas con **"+ Agregar cuenta"**; en cada una elige la cuenta y su `monto_parcial`.
3. La barra "Asignado: … / …" se pone en **verde** cuando la suma iguala el total (no permite pasarse).
4. Ejemplo: consumo de **100 USD** → **60** en Cuenta A y **40** en Cuenta B; ambas se descuentan proporcionalmente según el factor del tipo.
5. Registra: aparece como `completado` (si la suma cubre el total) y con sus dos detalles en el histórico.

### Paso 6 · Gestión de deudas y pagos parciales
1. Crea una deuda **sin detalles** (deja la división desactivada y no asignes pago): queda en estado `pendiente` (o regístrala con un pago menor al total → `pago_parcial`).
2. En el **Histórico**, localiza la transacción y pulsa **Abonar**.
3. En el modal indica **cuenta**, **monto del abono** y, si corresponde, **interés por mora**.
4. Al confirmar: el estado pasa a `pago_parcial` o `completado`; `monto_interes` se acumula y **el monto original no cambia**.
5. Los abonos quedan en `Detalle_Transaccion` con su `fecha_pago`.

### Paso 7 · Registro de cashback
> El formulario web no expone el campo `id_transaccion_padre`. Se registra por API/Swagger.
1. Abre `http://127.0.0.1:8000/docs`, autoriza con tu token (`Authorize` → `Bearer <token>`).
2. En `POST /api/v1/transacciones`, envía un **ingreso** con `id_tipo_movimiento` de ingreso, un detalle a la cuenta de acreditación y **`id_transaccion_padre` = id de la compra original**.
3. El reintegro aparece en el histórico; el **costo neto** de la compra es `monto_total + interés − cashback`.

### Paso 8 · Programación de recurrencias
> El formulario web no expone recurrencia. Se configura por API/Swagger.
1. Obtén el `id_frecuencia` deseado (SQL: `SELECT * FROM Frecuencia_Recurrencia;`).
2. En `POST /api/v1/transacciones` envía `es_recurrente: true`, `id_frecuencia: <id>`, `fecha_vencimiento` (hoy o la fecha deseada) y **sin detalles** (nace `pendiente`).
3. El **job diario** (00:05) crea la siguiente ocurrencia con `fecha_vencimiento + dias_intervalo` y marca la original como no recurrente.
4. Para probar sin esperar: ejecuta el comando manual de la sección 5.6.

---

## 7. Mantenimiento y Resolución de Problemas

### 7.1. Errores de conexión a MariaDB/XAMPP

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Can't connect to MySQL server on 'localhost:3306'` | Servicio apagado | **Linux:** `sudo systemctl start mariadb` o `sudo /opt/lampp/lampp start`. **Windows:** XAMPP Control Panel → *Start* en **MySQL**. |
| `Access denied for user 'root'@'localhost'` | Contraseña/credenciales | Ajusta `DATABASE_URL` en `.env`. XAMPP suele ser `root` sin contraseña: `mysql+aiomysql://root:@localhost:3306/...`. |
| `Unknown database 'gestion_financiera'` | BD no creada o nombre distinto | Créala (sección 3.1.d / 3.2.d) y haz que coincida con `DATABASE_URL`. |
| `[Errno 98] Address already in use` (al arrancar Uvicorn) | Puerto 8000 ocupado | Usa otro puerto: `uvicorn main:app --reload --port 8011`. Identifica el proceso: `sudo lsof -i :8000` / `sudo ss -ltnp 'sport = :8000'`. |
| `RuntimeError: Event loop is closed` / `attached to a different loop` | Motor async compartido entre loops (típico en pruebas) | Usa el cliente FastAPI como *context manager* y una sola sesión por ciclo; en producción no ocurre. |
| `Socket error`/timeout con `localhost` | Resolución IPv6 | Prueba `127.0.0.1` en `DATABASE_URL`. |

**Windows – puerto/phpMyAdmin:** si phpMyAdmin no responde, revisa que Apache esté *Start* en XAMPP (phpMyAdmin va sobre Apache, no sobre MySQL).

### 7.2. Migraciones de Alembic

```bash
# Estado actual
alembic current                      # -> 0002_cuenta_activa (head)

# Aplicar todas las migraciones
alembic upgrade head

# Retroceder una revisión / hasta base
alembic downgrade -1
alembic downgrade base

# Ver el SQL sin ejecutarlo (offline, driver pymysql)
alembic upgrade head --sql

# Crear una nueva revisión (autogenerada comparando modelos vs BD)
alembic revision --autogenerate -m "descripcion del cambio"

# Marcar una BD existente como migrada (adoptar esquema previo)
alembic stamp 0001_initial_schema

# Comprobar que los modelos coinciden con la BD (debe decir "No new upgrade operations detected")
alembic check
```
> **Regenerar desde cero (entorno de desarrollo):** `alembic downgrade base && alembic upgrade head`.
> **Adoptar la BD creada por `modelo.sql` sin migrar:** `alembic stamp 0001_initial_schema` y luego `alembic upgrade head` (aplica `0002`).

### 7.3. Logs y monitoreo del scheduler
- **Logs de Uvicorn:** se ven en la terminal donde corre `uvicorn` (usa `--log-level info` para más detalle). El scheduler registra con el logger `app.tasks.scheduler` (mensajes "Scheduler iniciado", "Recurrencias … generadas").
- **Verificar el job:** al arrancar, el log indica `job 'transacciones_recurrentes_diarias' diario a las 00:05`.
- **Ejecución manual y conteo:**
```bash
.venv/bin/python -c "import asyncio; from app.tasks.scheduler import procesar_transacciones_recurrentes as p; print('generadas:', asyncio.run(p()))"
```
- **Estado en BD:**
```sql
SELECT id_transaccion, descripcion, estado, es_recurrente, id_frecuencia, fecha_vencimiento
FROM Transaccion WHERE es_recurrente=1 OR id_frecuencia IS NOT NULL
ORDER BY id_transaccion DESC;
```
- **Desactivar el scheduler temporalmente:** `SCHEDULER_ENABLED=false` en `.env`.
- **Cambiar la hora del job:** `RECURRENCE_HOUR` / `RECURRENCE_MINUTE` en `.env`.

### 7.4. Otros problemas frecuentes
- **`401 Unauthorized` en el dashboard:** token expirado o ausente; vuelve a `/` e inicia sesión.
- **`403` en login/`me`:** la cuenta está `inactivo`/`bloqueado` (borrado lógico); reactívala por SQL si es una prueba.
- **`422` al registrar movimientos:** revisa que la suma de `monto_parcial` no supere `monto_total`, que el tipo de categoría coincida con el tipo de movimiento y que los días de corte/pago estén entre 1 y 31.
- **`409` en `DELETE /cuentas/{id}`:** no aplica (el borrado es idempotente); el `409` aparece al abonar transacciones ya `completado`/`cancelado`.
- **Frontend sin estilos:** confirma que `/static/css/styles.css` responde `200`; el proyecto no depende de CDN.

---

**Fin del documento.**
