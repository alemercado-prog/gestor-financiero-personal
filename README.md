# Gestor de Finanzas Personales

API **FastAPI** + interfaz web (Jinja2 + JavaScript vanilla) sobre **MariaDB**. Manual completo de uso y endpoints en [DOCUMENTACION.md](DOCUMENTACION.md).

## Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Python | 3.12 o superior | Backend |
| XAMPP (o MariaDB/MySQL) | MariaDB 10.4+ | Base de datos, puerto 3306 |
| Git | cualquiera | Clonar el repositorio |
| Navegador moderno | Chrome / Edge / Firefox actual | La interfaz usa módulos ES |

## Instalación automática (recomendada)

Con Python 3.12+ instalado y **MySQL encendido en XAMPP**, desde la raíz del proyecto:

```powershell
python scripts/setup.py --run
```

Crea el `.venv`, instala las dependencias, genera el `.env`, crea la base, migra las tablas y levanta el servidor. Se puede correr las veces que haga falta. También se la podés pedir a un asistente de IA ("instalá y levantá el proyecto"): `AGENTS.md` / `CLAUDE.md` le explican qué hacer.

## Instalación manual paso a paso (Windows / PowerShell)

**1. Clonar el proyecto**

```powershell
git clone <url-del-repositorio>
cd gestor-financiero-personal
```

**2. Encender la base de datos y crearla vacía**

Abrir XAMPP y presionar **Start** en MySQL. Luego, en phpMyAdmin (`http://localhost/phpmyadmin`) pestaña *SQL*, o en consola:

```sql
CREATE DATABASE gestion_financiera CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

**3. Entorno virtual y dependencias**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

> Si PowerShell bloquea el script de activación: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

**4. Configuración (`.env`)**

```powershell
copy .env.example .env
```

Abrir `.env` y revisar:

- `DATABASE_URL`: `mysql+aiomysql://usuario:clave@localhost:3306/gestion_financiera` (XAMPP por defecto: usuario `root`, sin clave).
- `SECRET_KEY`: cambiarla. Generar una con `python -c "import secrets; print(secrets.token_urlsafe(48))"`.

**5. Crear las tablas**

```powershell
alembic upgrade head
```

Crea el esquema y carga los catálogos (monedas, tipos de movimiento, frecuencias).

**6. Levantar el servidor**

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --reload
```

Usar siempre el Python del `.venv` (no `uvicorn` pelado), para evitar `ModuleNotFoundError` si el Python global no tiene las dependencias.

- Web: http://127.0.0.1:8000/
- Swagger (API): http://127.0.0.1:8000/docs

### Datos de demostración (automáticos)

Al arrancar, el servidor crea el usuario demo con ~6 meses de movimientos, tarjetas, recurrentes y transferencias, con fechas calculadas **hasta hoy**:

| Correo | Contraseña |
|---|---|
| `demo@demo.com` | `Demo1234` |

- Si el demo no tiene movimientos de los últimos 7 días (`DEMO_REFRESH_DAYS`), se regeneran solo sus datos con fechas al día. Si tiene actividad reciente, no se toca.
- Para desactivarlo: `DEMO_SEED_ON_STARTUP=false` en el `.env`.
- Manual: `python -m scripts.seed_demo` (crea) o `python -m scripts.seed_demo --reset` (regenera).

Al arrancar, la consola indica `Base de datos OK` o `BASE DE DATOS NO LISTA` con la causa probable.

## Estructura del proyecto

```
gestor-financiero-personal/
├── main.py                  # Punto de entrada FastAPI: rutas, estáticos, arranque (DB, demo, scheduler)
├── requirements.txt         # Dependencias directas
├── .env.example             # Plantilla de configuración (copiar a .env, que no se versiona)
├── alembic.ini
├── alembic/
│   ├── env.py               # Conecta Alembic con la config y los modelos
│   └── versions/            # Migraciones: 0001 esquema, 0002 cuenta activa, 0003 transferencias
├── scripts/
│   └── seed_demo.py         # Genera el usuario demo y sus datos
├── DOCUMENTACION.md         # Manual técnico y guía de usuario
└── app/
    ├── core/
    │   ├── config.py        # Settings tipados (lee el .env)
    │   └── security.py      # Hash bcrypt y tokens JWT
    ├── db/
    │   ├── base.py          # Base declarativa de SQLAlchemy
    │   └── session.py       # Motor async y sesión por petición
    ├── models/              # Tablas: usuario, cuenta, categoría, transacción, detalle, moneda, etc.
    ├── schemas/             # Modelos Pydantic de entrada/salida de la API
    ├── services/            # Reglas de negocio (auth, cuentas, categorías, transacciones,
    │                        #   transferencias, reportes)
    ├── api/
    │   ├── deps.py          # Dependencias: sesión de DB y usuario autenticado
    │   └── v1/
    │       ├── router.py    # Agrupa los endpoints bajo /api/v1
    │       └── endpoints/   # auth, cuentas, categorías, transacciones, transferencias,
    │                        #   reportes y las vistas HTML (views.py)
    ├── tasks/
    │   ├── scheduler.py     # Job diario de transacciones recurrentes (APScheduler)
    │   └── demo_seed.py     # Siembra automática del usuario demo al arrancar
    ├── templates/           # HTML (Jinja2)
    │   ├── base.html, index.html (login), dashboard.html
    │   └── partials/        # Sidebar, topbar, modales y una vista por pantalla (views/)
    └── static/
        ├── css/             # Un archivo por pantalla + base, layout y componentes
        ├── js/
        │   ├── app.js       # Orquestador: navegación y eventos globales
        │   ├── store.js     # Estado global y catálogos
        │   ├── core/        # Cliente HTTP (api.js), formato, gráficos, modales, utilidades
        │   ├── features/    # Una pantalla por archivo (movimientos, tarjetas, reportes, ...)
        │   └── pages/       # login.js
        ├── vendor/          # Chart.js y Lucide (locales, sin CDN)
        └── video/           # Video de ayuda del login
```

**Flujo de una petición:** navegador (`static/js`) → `/api/v1/...` (`api/v1/endpoints`) → regla de negocio (`services`) → base de datos (`models` + `db/session.py`).

## Si algo no funciona

| Síntoma | Causa probable | Solución |
|---|---|---|
| Botones que no responden o no guardan | Base de datos apagada, sin migrar o con otro nombre | Mirar el aviso rojo en pantalla y el log de la consola; revisar pasos 2, 4 y 5 |
| `BASE DE DATOS NO LISTA` al arrancar | MariaDB apagada, `DATABASE_URL` mal o falta `alembic upgrade head` | Encender MySQL en XAMPP, corregir el `.env`, migrar |
| `Access denied for user 'root'@'localhost'` | Usuario o clave distintos en MariaDB | Ajustar `DATABASE_URL` |
| `ModuleNotFoundError: No module named 'sqlalchemy'` | `uvicorn` corre con el Python global, no con el `.venv` | Activar el venv, o `.\.venv\Scripts\python.exe -m uvicorn main:app --reload` |
| Puerto 8000 ocupado | Otro proceso lo usa | `uvicorn main:app --reload --port 8011` |
| Pantalla sin estilos o datos viejos | Caché del navegador | `Ctrl + F5` |
| Falla `pip install` | Versión de Python menor a 3.12 | Instalar Python 3.12+ y recrear el `.venv` |
