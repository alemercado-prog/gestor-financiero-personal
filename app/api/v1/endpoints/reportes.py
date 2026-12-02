"""Endpoints del módulo de Reportes (protegidos con JWT)."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Usuario
from app.models.enums import TipoCategoria
from app.schemas.reporte import (
    ReporteAcumulado,
    ReporteCategorias,
    ReporteCategoriasJerarquia,
    ReporteInsights,
    ReporteKpis,
    ReporteMensual,
    ReporteMovimientosCategoria,
    ReportePorLocal,
    ReporteSaldos,
    ReporteTarjetas,
    ResumenReporte,
)
from app.services import reporte_service
from app.services.reporte_service import (
    CategoriaNoEncontradaError,
    MonedaNoEncontradaError,
    RangoInvalidoError,
)

router = APIRouter(prefix="/reportes", tags=["Reportes"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUserDep = Annotated[Usuario, Depends(get_current_user)]
DesdeDep = Annotated[Optional[date], Query(description="Fecha inicial (inclusive)")]
HastaDep = Annotated[Optional[date], Query(description="Fecha final (inclusive)")]
DesdeReq = Annotated[date, Query(description="Fecha inicial (inclusive)")]
HastaReq = Annotated[date, Query(description="Fecha final (inclusive)")]
MonedaReq = Annotated[int, Query(gt=0, description="Moneda del reporte (no se mezclan monedas)")]
CompararDep = Annotated[bool, Query(description="Incluir el período anterior (mismo largo, termina justo antes)")]


def _http(exc: Exception) -> HTTPException:
    """Traduce los errores de reporte a respuestas HTTP."""
    if isinstance(exc, RangoInvalidoError):
        return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    return HTTPException(status.HTTP_404_NOT_FOUND, detail=str(exc))


_ERRORES = (RangoInvalidoError, MonedaNoEncontradaError, CategoriaNoEncontradaError)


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
        "Serie mensual de ingresos, gastos y balance agrupada por moneda (o solo la "
        "moneda indicada). Excluye transferencias y transacciones canceladas."
    ),
)
async def reporte_mensual(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeDep = None,
    fecha_hasta: HastaDep = None,
    id_moneda: Annotated[Optional[int], Query(gt=0, description="Limitar a una moneda")] = None,
) -> ReporteMensual:
    return await reporte_service.mensual(
        session, current_user.id_usuario, fecha_desde, fecha_hasta, id_moneda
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
    "/por-local",
    response_model=ReportePorLocal,
    summary="Gasto total por local/proveedor",
    description=(
        "Total gastado en cada local/proveedor, filtrable por fecha (en particular "
        "'fecha_hasta', para ver el acumulado hasta una fecha dada)."
    ),
)
async def reporte_por_local(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeDep = None,
    fecha_hasta: HastaDep = None,
) -> ReportePorLocal:
    return await reporte_service.por_local(
        session, current_user.id_usuario, fecha_desde, fecha_hasta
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


@router.get(
    "/kpis",
    response_model=ReporteKpis,
    summary="KPIs del período con variación",
    description=(
        "Ingresos, gastos, balance, tasa de ahorro y gasto promedio diario de una moneda, "
        "con la diferencia absoluta y porcentual contra el período anterior (mismo largo, "
        "termina justo antes del elegido). Si el rango incluye hoy, agrega la proyección de "
        "gasto a fin del mes en curso según el ritmo diario."
    ),
)
async def reporte_kpis(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeReq,
    fecha_hasta: HastaReq,
    id_moneda: MonedaReq,
    comparar: CompararDep = True,
) -> ReporteKpis:
    try:
        return await reporte_service.kpis(
            session, current_user.id_usuario, fecha_desde, fecha_hasta, id_moneda, comparar
        )
    except _ERRORES as exc:
        raise _http(exc)


@router.get(
    "/acumulado",
    response_model=ReporteAcumulado,
    summary="Gasto acumulado día a día",
    description="Gasto acumulado por día del período y, opcionalmente, del período anterior.",
)
async def reporte_acumulado(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeReq,
    fecha_hasta: HastaReq,
    id_moneda: MonedaReq,
    comparar: CompararDep = True,
) -> ReporteAcumulado:
    try:
        return await reporte_service.acumulado(
            session, current_user.id_usuario, fecha_desde, fecha_hasta, id_moneda, comparar
        )
    except _ERRORES as exc:
        raise _http(exc)


@router.get(
    "/categorias",
    response_model=ReporteCategoriasJerarquia,
    summary="Desglose jerárquico por categoría",
    description=(
        "Categorías padre con el total de sus hijas, sus subcategorías, el porcentaje sobre el "
        "total y la variación contra el período anterior. Los movimientos sin categoría figuran "
        "con id 0 para que el total coincida con los KPIs."
    ),
)
async def reporte_categorias_jerarquia(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeReq,
    fecha_hasta: HastaReq,
    id_moneda: MonedaReq,
    tipo: Annotated[TipoCategoria, Query(description="ingreso o gasto")] = TipoCategoria.gasto,
    comparar: CompararDep = True,
) -> ReporteCategoriasJerarquia:
    try:
        return await reporte_service.categorias_jerarquia(
            session, current_user.id_usuario, fecha_desde, fecha_hasta, id_moneda, tipo, comparar
        )
    except _ERRORES as exc:
        raise _http(exc)


@router.get(
    "/categorias/{id_categoria}/movimientos",
    response_model=ReporteMovimientosCategoria,
    summary="Movimientos de una categoría",
    description=(
        "Pagos de una categoría (y de sus subcategorías, salvo que se pida lo contrario) en el "
        "rango y la moneda indicados. id_categoria 0 = movimientos sin categoría."
    ),
)
async def reporte_movimientos_categoria(
    id_categoria: int,
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeReq,
    fecha_hasta: HastaReq,
    id_moneda: MonedaReq,
    tipo: Annotated[TipoCategoria, Query(description="ingreso o gasto")] = TipoCategoria.gasto,
    incluir_subcategorias: Annotated[bool, Query()] = True,
) -> ReporteMovimientosCategoria:
    try:
        return await reporte_service.movimientos_categoria(
            session, current_user.id_usuario, id_categoria, fecha_desde, fecha_hasta,
            id_moneda, tipo, incluir_subcategorias,
        )
    except _ERRORES as exc:
        raise _http(exc)


@router.get(
    "/insights",
    response_model=ReporteInsights,
    summary="Qué podés mejorar (insights por reglas)",
    description=(
        "Señales calculadas por reglas (sin IA) y ordenadas por impacto: categorías que suben, "
        "concentración del gasto, gastos más grandes, peso de recurrentes, tarjetas con uso alto "
        "o vencimiento próximo, ahorro bajo, proyección de cierre e intereses por mora. "
        "Solo se devuelven los que aplican."
    ),
)
async def reporte_insights(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: DesdeReq,
    fecha_hasta: HastaReq,
    id_moneda: MonedaReq,
) -> ReporteInsights:
    try:
        return await reporte_service.insights(
            session, current_user.id_usuario, fecha_desde, fecha_hasta, id_moneda
        )
    except _ERRORES as exc:
        raise _http(exc)
