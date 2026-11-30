"""Configuración central de la aplicación.

Lee las variables de entorno (y el archivo ``.env``) usando ``pydantic-settings``.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# Raíz del proyecto: app/core/config.py -> app/core -> app -> <root>
BASE_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Configuración tipada de la aplicación."""

    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ------------------------------------------------------------------ #
    # Aplicación
    # ------------------------------------------------------------------ #
    PROJECT_NAME: str = "Gestor de Finanzas Personales"
    API_V1_STR: str = "/api/v1"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True

    # ------------------------------------------------------------------ #
    # Base de datos (MariaDB / XAMPP - puerto 3306)
    # ------------------------------------------------------------------ #
    DATABASE_URL: str = "mysql+aiomysql://root:@localhost:3306/gestion_financiera"
    DB_ECHO: bool = False
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_RECYCLE: int = 3600  # segundos (evita "MySQL server has gone away")

    @property
    def SYNC_DATABASE_URL(self) -> str:
        """URL síncrona (``pymysql``) requerida por Alembic para migrar."""
        return self.DATABASE_URL.replace("+aiomysql", "+pymysql")

    # ------------------------------------------------------------------ #
    # Seguridad / JWT
    # ------------------------------------------------------------------ #
    SECRET_KEY: str = "cambia-esta-clave-en-el-archivo-.env"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60

    # ------------------------------------------------------------------ #
    # Scheduler (transacciones recurrentes)
    # ------------------------------------------------------------------ #
    SCHEDULER_ENABLED: bool = True
    RECURRENCE_HOUR: int = 0  # hora local del job diario
    RECURRENCE_MINUTE: int = 5

    # ------------------------------------------------------------------ #
    # Datos de demostración (usuario demo@demo.com)
    # ------------------------------------------------------------------ #
    DEMO_SEED_ON_STARTUP: bool = True  # crea/actualiza el usuario demo al arrancar
    DEMO_REFRESH_DAYS: int = 7  # regenera el demo si no tiene movimientos de los últimos N días


@lru_cache
def get_settings() -> Settings:
    """Devuelve una única instancia cacheada de la configuración."""
    return Settings()


settings = get_settings()
