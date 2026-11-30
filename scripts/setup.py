"""Instalación automática del proyecto (idempotente: se puede correr varias veces).

Uso, desde la raíz del repositorio y con cualquier Python 3.12+:

    python scripts/setup.py          # prepara todo
    python scripts/setup.py --run    # prepara todo y levanta el servidor

Pasos: 1) crea .venv  2) instala requirements.txt  3) crea .env desde .env.example
4) crea la base de datos si no existe  5) alembic upgrade head.
Requiere MySQL/MariaDB (XAMPP) encendido en el puerto del DATABASE_URL.
El usuario demo se crea solo al arrancar el servidor (demo@demo.com / Demo1234).
"""

from __future__ import annotations

import os
import secrets
import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VENV = ROOT / ".venv"
VENV_PY = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
ENV_FILE = ROOT / ".env"
ENV_EXAMPLE = ROOT / ".env.example"
MIN_PY = (3, 12)

CREAR_DB = """
import pymysql
from sqlalchemy.engine import make_url
from app.core.config import settings

u = make_url(settings.SYNC_DATABASE_URL)
conn = pymysql.connect(host=u.host or "localhost", port=u.port or 3306, user=u.username, password=u.password or "")
conn.cursor().execute(
    f"CREATE DATABASE IF NOT EXISTS `{u.database}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
)
print(f"Base de datos '{u.database}' lista en {u.host}:{u.port or 3306}.")
"""


def paso(n: int, texto: str) -> None:
    print(f"\n[{n}/5] {texto}")


def fallar(mensaje: str) -> None:
    print(f"\nERROR: {mensaje}", file=sys.stderr)
    sys.exit(1)


def correr(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    return subprocess.run(cmd, cwd=ROOT, env=env, **kw)


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if sys.version_info < MIN_PY:
        fallar(f"Se necesita Python {MIN_PY[0]}.{MIN_PY[1]} o superior (tenés {sys.version.split()[0]}).")

    paso(1, "Entorno virtual (.venv)")
    if VENV_PY.exists():
        print("Ya existe, se reutiliza.")
    else:
        venv.EnvBuilder(with_pip=True).create(VENV)
        print("Creado.")

    paso(2, "Dependencias (pip install -r requirements.txt)")
    if correr([str(VENV_PY), "-m", "pip", "install", "-q", "-r", "requirements.txt"]).returncode != 0:
        fallar("falló pip install. Si el error nombra un paquete, revisá la versión de Python (3.12+) y la conexión a internet.")
    print("Instaladas.")

    paso(3, "Configuración (.env)")
    if ENV_FILE.exists():
        print("Ya existe, no se modifica.")
    else:
        texto = ENV_EXAMPLE.read_text(encoding="utf-8")
        texto = texto.replace("cambia-esta-clave-por-una-segura", secrets.token_urlsafe(48))
        ENV_FILE.write_text(texto, encoding="utf-8")
        print("Creado desde .env.example con una SECRET_KEY nueva.")
        print("Si tu MySQL no usa root sin contraseña, editá DATABASE_URL en .env y volvé a correr este script.")

    paso(4, "Base de datos")
    res = correr([str(VENV_PY), "-c", CREAR_DB], capture_output=True, text=True)
    if res.returncode != 0:
        detalle = (res.stderr.strip().splitlines() or ["(sin detalle)"])[-1]
        fallar(
            "no se pudo conectar o crear la base.\n"
            f"  Detalle: {detalle}\n"
            "  Revisá que MySQL/MariaDB esté ENCENDIDO (XAMPP -> Start en MySQL) y que "
            "DATABASE_URL del .env tenga usuario y clave correctos."
        )
    print(res.stdout.strip())

    paso(5, "Tablas y catálogos (alembic upgrade head)")
    if correr([str(VENV_PY), "-m", "alembic", "upgrade", "head"]).returncode != 0:
        fallar("falló alembic upgrade head (ver el mensaje de arriba).")

    activar = r".\.venv\Scripts\Activate.ps1" if os.name == "nt" else "source .venv/bin/activate"
    print(
        "\nInstalación completa.\n"
        f"  Levantar:  {VENV_PY.relative_to(ROOT)} -m uvicorn main:app --reload\n"
        f"  (o activar el entorno con {activar} y usar: uvicorn main:app --reload)\n"
        "  Web: http://127.0.0.1:8000/   Demo: demo@demo.com / Demo1234 (se crea solo al arrancar)"
    )

    if "--run" in sys.argv:
        print("\nLevantando el servidor (Ctrl+C para detener)...\n")
        correr([str(VENV_PY), "-m", "uvicorn", "main:app", "--reload"])


if __name__ == "__main__":
    main()
