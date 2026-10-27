"""Endpoints del módulo de Reportes (protegidos con JWT)."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Usuario
from app.models.enums import TipoCategoria
from app.schemas.reporte import (
    ReporteCategorias,
    ReporteMensual,
    ReporteSaldos,
    ReporteTarjetas,
    ResumenReporte,
)
from app.services import reporte_service

router = APIRouter(prefix="/reportes", tags=["Reportes"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUserDep = Annotated[Usuario, Depends(get_current_user)]
DesdeDep = Annotated[Optional[date], Query(description="Fecha inicial (inclusive)")]
HastaDep = Annotated[Optional[date], Query(description="Fecha final (inclusive)")]


@router.get(
    "/resumen",
    response_model=ResumenReporte,
    summary="Ingresos vs gastos por moneda",
    description=(
        "Totales de ingresos, gastos y balance del período agrupados por moneda. "
        "Excluye transferencias y transacciones canceladas."
    ),
)
async def reporte_resumen(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeDep = None,
    fecha_hasta: HastaDep = None,
) -> ResumenReporte:
    return await reporte_service.resumen(
        session, current_user.id_usuario, fecha_desde, fecha_hasta
    )


@router.get(
    "/mensual",
    response_model=ReporteMensual,
    summary="Ingresos vs gastos por mes",
    description=(
        "Serie mensual de ingresos, gastos y balance agrupada por moneda. "
        "Excluye transferencias y transacciones canceladas."
    ),
)
async def reporte_mensual(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeDep = None,
    fecha_hasta: HastaDep = None,
) -> ReporteMensual:
    return await reporte_service.mensual(
        session, current_user.id_usuario, fecha_desde, fecha_hasta
    )


@router.get(
    "/por-categoria",
    response_model=ReporteCategorias,
    summary="Desglose por categoría",
    description="Totales por categoría (con porcentaje) para ingresos o gastos.",
)
async def reporte_por_categoria(
    session: SessionDep,
    current_user: CurrentUserDep,
    tipo: Annotated[TipoCategoria, Query(description="ingreso o gasto")] = TipoCategoria.gasto,
    fecha_desde: DesdeDep = None,
    fecha_hasta: HastaDep = None,
) -> ReporteCategorias:
    return await reporte_service.por_categoria(
        session, current_user.id_usuario, fecha_desde, fecha_hasta, tipo
    )


@router.get(
    "/saldos",
    response_model=ReporteSaldos,
    summary="Saldos por cuenta y moneda",
    description="Saldo actual de cada cuenta y total consolidado por moneda.",
)
async def reporte_saldos(
    session: SessionDep,
    current_user: CurrentUserDep,
) -> ReporteSaldos:
    return await reporte_service.saldos(session, current_user.id_usuario)


@router.get(
    "/tarjetas",
    response_model=ReporteTarjetas,
    summary="Consumo por tarjeta de crédito",
    description=(
        "Por cada tarjeta: límite, deuda, disponible, consumo del período y pagos "
        "recibidos, además de los días de corte y pago."
    ),
)
async def reporte_tarjetas(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeDep = None,
    fecha_hasta: HastaDep = None,
) -> ReporteTarjetas:
    return await reporte_service.tarjetas(
        session, current_user.id_usuario, fecha_desde, fecha_hasta
    )
