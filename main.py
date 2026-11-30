"""Punto de entrada de la aplicación FastAPI."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from collections.abc import AsyncGenerator

from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from app.api.v1.endpoints import views
from app.api.v1.router import api_router
from app.core.config import BASE_DIR, settings
from app.db.session import engine
from app.tasks.demo_seed import asegurar_datos_demo
from app.tasks.scheduler import shutdown_scheduler, start_scheduler


logger = logging.getLogger("uvicorn.error")


async def _verificar_base_de_datos() -> bool:
    """Avisa por consola, con la causa probable, si la DB no está lista.

    No detiene el servidor: así el login se ve y el error llega a la interfaz.
    """
    destino = settings.DATABASE_URL.rsplit("@", 1)[-1]  # sin usuario ni contraseña
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1 FROM Moneda LIMIT 1"))
    except Exception as exc:  # noqa: BLE001
        logger.error(
            "BASE DE DATOS NO LISTA (%s): %s. Revisa que MariaDB/XAMPP esté encendido, "
            "que DATABASE_URL del .env apunte a una base existente y que hayas corrido "
            "'alembic upgrade head'.",
            destino,
            exc.__class__.__name__ + ": " + str(exc).splitlines()[0][:160],
        )
        return False
    logger.info("Base de datos OK (%s).", destino)
    return True


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    """Arranca el scheduler y cierra recursos al apagar el servidor."""
    if await _verificar_base_de_datos():
        await asegurar_datos_demo()
    start_scheduler()
    try:
        yield
    finally:
        shutdown_scheduler()
        await engine.dispose()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version="0.2.0",
    description="API REST del Gestor de Finanzas Personales.",
    lifespan=lifespan,
)

app.include_router(api_router, prefix=settings.API_V1_STR)
app.include_router(views.router)

@app.middleware("http")
async def revalidar_estaticos(request: Request, call_next):
    """Los navegadores revalidan /static en cada carga (304 si no cambió).

    Sin esto, un CSS/JS viejo en caché puede mostrar la interfaz sin estilos
    o con botones que no responden hasta forzar la recarga.
    """
    response = await call_next(request)
    if request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# Archivos estáticos (CSS/JS/Imágenes).
app.mount(
    "/static",
    StaticFiles(directory=str(BASE_DIR / "app" / "static")),
    name="static",
)


@app.get("/health", tags=["Salud"], summary="Estado del servicio")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}
