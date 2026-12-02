"""Router agregador de la API v1."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.v1.endpoints import (
    auth,
    categorias,
    cuentas,
    locales,
    reportes,
    transacciones,
    transferencias,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(cuentas.monedas_router)
api_router.include_router(cuentas.cuentas_router)
api_router.include_router(categorias.categorias_router)
api_router.include_router(categorias.tipos_movimiento_router)
api_router.include_router(categorias.frecuencias_router)
api_router.include_router(locales.router)
api_router.include_router(transacciones.router)
api_router.include_router(transferencias.router)
api_router.include_router(transferencias.tarjetas_router)
api_router.include_router(reportes.router)
