# Instrucciones para asistentes de IA

Proyecto: **Gestor de Finanzas Personales** (FastAPI + Jinja2 + JavaScript vanilla + MariaDB). Si el usuario pide "instalar", "levantar", "correr" o "dejar funcionando" el proyecto, seguí esta guía. Idioma con el usuario: español.

## Instalar y levantar (automático)

Requisitos que el usuario debe tener: **Python 3.12+** y **MySQL/MariaDB encendido** (XAMPP → Start en MySQL, puerto 3306). Si falta alguno, indicáselo y esperá; no instales servidores de base de datos por tu cuenta.

Desde la raíz del repositorio:

```bash
python scripts/setup.py --run
```

(En Windows, si `python` no existe, probá `py scripts/setup.py --run`.)

`scripts/setup.py` es idempotente y hace, en orden: crea `.venv` → instala `requirements.txt` → crea `.env` desde `.env.example` (con `SECRET_KEY` nueva, solo si no existe) → crea la base `gestion_financiera` si no existe → `alembic upgrade head` → con `--run`, levanta `uvicorn main:app --reload`. Sin `--run` solo prepara y muestra el comando para levantar.

Al arrancar, el servidor crea solo el usuario demo (**`demo@demo.com` / `Demo1234`**) con datos de los últimos 6 meses.

Verificación: `http://127.0.0.1:8000/health` debe devolver `{"status":"ok"}`, y en el log de uvicorn debe aparecer `Base de datos OK`. La app se abre en `http://127.0.0.1:8000/`.

Para levantar de nuevo, sin reinstalar:

```bash
# Windows
.\.venv\Scripts\python.exe -m uvicorn main:app --reload
# Linux / macOS
./.venv/bin/python -m uvicorn main:app --reload
```

Usá siempre el Python del `.venv` (no el global) para `uvicorn`, `alembic` y `pip`.

## Si algo falla

| Síntoma | Causa y solución |
|---|---|
| `setup.py` falla en el paso 4 (base de datos) | MySQL apagado o credenciales distintas. Pedir que encienda XAMPP, o ajustar `DATABASE_URL` en `.env` (`mysql+aiomysql://USUARIO:CLAVE@localhost:3306/gestion_financiera`) y volver a correr el script. |
| `BASE DE DATOS NO LISTA` en el log de uvicorn | Mismo origen: MySQL apagado, `.env` mal o faltó `alembic upgrade head`. |
| Falla `pip install` | Python menor a 3.12. Instalar 3.12+ y borrar `.venv` para recrearlo. |
| `ModuleNotFoundError: No module named 'sqlalchemy'` | `uvicorn` corre con el Python global. Usar el del `.venv`. |
| Puerto 8000 ocupado | `--port 8011`. |
| Botones que no guardan en el navegador | Casi siempre es la base de datos: la pantalla muestra un aviso rojo con el error. |
| Estilos o datos viejos | `Ctrl + F5`. |

Nunca subas `.env` al repositorio ni muestres su contenido (tiene `SECRET_KEY`).

## Mapa del código

- `main.py`: entrada FastAPI; al arrancar verifica la DB, siembra el demo (`app/tasks/demo_seed.py`) e inicia el scheduler.
- `app/api/v1/endpoints/`: rutas REST (`/api/v1`) y vistas HTML. `app/services/`: reglas de negocio. `app/models/` y `app/schemas/`: tablas SQLAlchemy y modelos Pydantic. `app/core/config.py`: configuración (`.env`).
- `alembic/versions/`: migraciones (cambios de esquema van acá, no a mano en la DB).
- `app/templates/` (Jinja2) y `app/static/` (`css/` por pantalla, `js/` vanilla con módulos ES, sin build ni CDN).
- `scripts/seed_demo.py`: datos de demostración. `scripts/setup.py`: instalador.

Detalle completo en `README.md` (instalación y árbol de archivos) y `DOCUMENTACION.md` (modelo de datos, endpoints, manual de usuario).

## Convenciones

- Código y comentarios en español, igual que el resto del proyecto.
- Dinero con `Decimal` / `DECIMAL(15,2)`; nunca `float`.
- Commits en formato Conventional Commits (`feat(scope): ...`). No commitear sin que el usuario lo pida.
