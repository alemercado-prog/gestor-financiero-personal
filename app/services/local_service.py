"""Lógica de negocio de Locales/Proveedores frecuentes."""

from __future__ import annotations

import calendar
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import DetalleTransaccion, Local, Transaccion
from app.models.enums import EstadoTransaccion
from app.schemas.local import LocalCreate, LocalOut, LocalUpdate

CERO = Decimal("0.00")


class LocalServiceError(Exception):
    """Error base del servicio de locales."""


class LocalNotFoundError(LocalServiceError):
    """El local no existe o no pertenece al usuario."""


def _rango_mes_actual(hoy: date | None = None) -> tuple[date, date]:
    hoy = hoy or date.today()
    ultimo = calendar.monthrange(hoy.year, hoy.month)[1]
    return hoy.replace(day=1), hoy.replace(day=ultimo)


async def _gastado_en_rango(
    session: AsyncSession, id_usuario: int, id_local: int, desde: date, hasta: date
) -> Decimal:
    fecha_ef = func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)
    total = await session.scalar(
        select(func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0))
        .select_from(DetalleTransaccion)
        .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
        .where(
            Transaccion.id_usuario == id_usuario,
            Transaccion.id_local == id_local,
            Transaccion.estado != EstadoTransaccion.cancelado,
            fecha_ef >= datetime.combine(desde, time.min),
            fecha_ef <= datetime.combine(hasta, time.max),
        )
    )
    return Decimal(total or 0)


async def _obtener_local(session: AsyncSession, id_usuario: int, id_local: int) -> Local:
    local = await session.get(Local, id_local)
    if local is None or local.id_usuario != id_usuario:
        raise LocalNotFoundError(id_local)
    return local


async def _a_salida(session: AsyncSession, local: Local) -> LocalOut:
    desde, hasta = _rango_mes_actual()
    gastado = await _gastado_en_rango(session, local.id_usuario, local.id_local, desde, hasta)
    return LocalOut(
        id_local=local.id_local,
        id_usuario=local.id_usuario,
        nombre=local.nombre,
        limite_gasto=local.limite_gasto,
        activo=local.activo,
        gastado_mes_actual=gastado,
    )


async def list_locales(
    session: AsyncSession,
    id_usuario: int,
    incluir_inactivos: bool = False,
    q: str | None = None,
) -> list[LocalOut]:
    """Lista los locales del usuario, opcionalmente filtrando por nombre."""
    stmt = select(Local).where(Local.id_usuario == id_usuario)
    if not incluir_inactivos:
        stmt = stmt.where(Local.activo.is_(True))
    if q:
        stmt = stmt.where(Local.nombre.ilike(f"%{q.strip()}%"))
    stmt = stmt.order_by(Local.nombre)
    locales = list((await session.scalars(stmt)).all())
    return [await _a_salida(session, local) for local in locales]


async def create_local(session: AsyncSession, id_usuario: int, data: LocalCreate) -> LocalOut:
    """Crea un local/proveedor frecuente."""
    local = Local(
        id_usuario=id_usuario,
        nombre=data.nombre,
        limite_gasto=data.limite_gasto,
    )
    session.add(local)
    await session.commit()
    await session.refresh(local)
    return await _a_salida(session, local)


async def update_local(
    session: AsyncSession, id_usuario: int, id_local: int, data: LocalUpdate
) -> LocalOut:
    """Edición parcial de un local/proveedor (nombre y límite de gasto)."""
    local = await _obtener_local(session, id_usuario, id_local)
    if data.nombre is not None:
        local.nombre = data.nombre
    if data.quitar_limite:
        local.limite_gasto = None
    elif data.limite_gasto is not None:
        local.limite_gasto = data.limite_gasto

    session.add(local)
    await session.commit()
    await session.refresh(local)
    return await _a_salida(session, local)


async def deactivate_local(session: AsyncSession, id_usuario: int, id_local: int) -> LocalOut:
    """Desactiva (borrado lógico) un local/proveedor; conserva el histórico."""
    local = await _obtener_local(session, id_usuario, id_local)
    local.activo = False
    session.add(local)
    await session.commit()
    await session.refresh(local)
    return await _a_salida(session, local)


async def reactivate_local(session: AsyncSession, id_usuario: int, id_local: int) -> LocalOut:
    """Reactiva un local/proveedor previamente desactivado."""
    local = await _obtener_local(session, id_usuario, id_local)
    local.activo = True
    session.add(local)
    await session.commit()
    await session.refresh(local)
    return await _a_salida(session, local)
