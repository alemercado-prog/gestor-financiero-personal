"""Punto de entrada de la aplicación FastAPI."""

from __future__ import annotations

from contextlib import asynccontextmanager
from collections.abc import AsyncGenerator

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api.v1.endpoints import views
from app.api.v1.router import api_router
from app.core.config import BASE_DIR, settings
from app.db.session import engine
from app.tasks.scheduler import shutdown_scheduler, start_scheduler


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    """Arranca el scheduler y cierra recursos al apagar el servidor."""
    start_scheduler()
    try:
        yield
    finally:
        shutdown_scheduler()
        await engine.dispose()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version="0.1.0",
    description="API REST del Gestor de Finanzas Personales.",
    lifespan=lifespan,
)

app.include_router(api_router, prefix=settings.API_V1_STR)
app.include_router(views.router)

# Archivos estáticos (CSS/JS/Imágenes).
app.mount(
    "/static",
    StaticFiles(directory=str(BASE_DIR / "app" / "static")),
    name="static",
)


@app.get("/health", tags=["Salud"], summary="Estado del servicio")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}
