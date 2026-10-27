"""Lógica de negocio para administrar Monedas y Cuentas."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Cuenta, CuentaCredito, Moneda
from app.models.enums import TipoCuenta
from app.schemas.cuenta import CuentaCreate, CuentaUpdate, MonedaCreate


class CuentaServiceError(Exception):
    """Error base del servicio de cuentas."""


class MonedaAlreadyExistsError(CuentaServiceError):
    """Ya existe una moneda con ese nombre."""


class MonedaNotFoundError(CuentaServiceError):
    """La moneda indicada no existe."""


class CuentaNotFoundError(CuentaServiceError):
    """La cuenta no existe o no pertenece al usuario."""


class CreditoDetalleRequeridoError(CuentaServiceError):
    """Falta el detalle de crédito al convertir una cuenta a 'credito'."""


class CreditoDetalleInvalidoError(CuentaServiceError):
    """Se envió detalle de crédito para una cuenta que no es de crédito."""


# --------------------------------------------------------------------------- #
# Monedas
# --------------------------------------------------------------------------- #
async def list_monedas(session: AsyncSession) -> list[Moneda]:
    """Devuelve el catálogo de monedas."""
    stmt = select(Moneda).order_by(Moneda.id_moneda)
    return list((await session.scalars(stmt)).all())


async def create_moneda(session: AsyncSession, data: MonedaCreate) -> Moneda:
    """Crea una moneda validando que su nombre no esté repetido.

    Raises:
        MonedaAlreadyExistsError: Si ya existe una moneda con ese nombre.
    """
    existente = await session.scalar(select(Moneda).where(Moneda.nombre == data.nombre))
    if existente is not None:
        raise MonedaAlreadyExistsError(data.nombre)

    moneda = Moneda(nombre=data.nombre, simbolo=data.simbolo)
    session.add(moneda)
    await session.commit()
    await session.refresh(moneda)
    return moneda


# --------------------------------------------------------------------------- #
# Cuentas
# --------------------------------------------------------------------------- #
def _cuenta_query():
    """Consulta base de cuentas con moneda y detalle de crédito precargados."""
    return select(Cuenta).options(
        selectinload(Cuenta.moneda),
        selectinload(Cuenta.cuenta_credito),
    )


async def list_cuentas(
    session: AsyncSession, id_usuario: int, incluir_inactivas: bool = False
) -> list[Cuenta]:
    """Lista las cuentas del usuario (por defecto solo las activas)."""
    stmt = _cuenta_query().where(Cuenta.id_usuario == id_usuario).order_by(Cuenta.id_cuenta)
    if not incluir_inactivas:
        stmt = stmt.where(Cuenta.activa.is_(True))
    return list((await session.scalars(stmt)).all())


async def get_cuenta(session: AsyncSession, id_usuario: int, id_cuenta: int) -> Cuenta:
    """Obtiene una cuenta del usuario con sus relaciones.

    Raises:
        CuentaNotFoundError: Si no existe o no pertenece al usuario.
    """
    stmt = _cuenta_query().where(
        Cuenta.id_cuenta == id_cuenta, Cuenta.id_usuario == id_usuario
    )
    cuenta = await session.scalar(stmt)
    if cuenta is None:
        raise CuentaNotFoundError(id_cuenta)
    return cuenta


async def create_cuenta(
    session: AsyncSession, id_usuario: int, data: CuentaCreate
) -> Cuenta:
    """Crea una cuenta y, si es de crédito, su registro 1:1 en ``Cuenta_Credito``.

    Raises:
        MonedaNotFoundError: Si la moneda indicada no existe.
    """
    moneda = await session.get(Moneda, data.id_moneda)
    if moneda is None:
        raise MonedaNotFoundError(data.id_moneda)

    cuenta = Cuenta(
        id_usuario=id_usuario,
        id_moneda=data.id_moneda,
        nombre=data.nombre,
        tipo_cuenta=data.tipo_cuenta,
        saldo_actual=data.saldo_actual,
        activa=True,
    )

    if data.tipo_cuenta == TipoCuenta.credito:
        detalle = data.cuenta_credito  # garantizado por la validación del schema
        assert detalle is not None
        cuenta.cuenta_credito = CuentaCredito(
            limite_credito=detalle.limite_credito,
            dia_corte=detalle.dia_corte,
            dia_pago_limite=detalle.dia_pago_limite,
        )

    session.add(cuenta)
    await session.commit()

    # Recarga con las relaciones precargadas para la respuesta.
    return await get_cuenta(session, id_usuario, cuenta.id_cuenta)


async def deactivate_cuenta(
    session: AsyncSession, id_usuario: int, id_cuenta: int
) -> Cuenta:
    """Borrado lógico: marca la cuenta como inactiva sin eliminarla.

    La fila se conserva para preservar la integridad referencial del histórico
    (``Detalle_Transaccion``). Es idempotente.

    Raises:
        CuentaNotFoundError: Si la cuenta no existe o no pertenece al usuario.
    """
    cuenta = await get_cuenta(session, id_usuario, id_cuenta)
    if cuenta.activa:
        cuenta.activa = False
        session.add(cuenta)
        await session.commit()
    return await get_cuenta(session, id_usuario, id_cuenta)


async def update_cuenta(
    session: AsyncSession, id_usuario: int, id_cuenta: int, data: CuentaUpdate
) -> Cuenta:
    """Edición parcial de una cuenta (nombre, moneda, tipo, saldo y crédito).

    Al convertir a ``credito`` se crea/actualiza ``Cuenta_Credito``; al pasar a
    otro tipo se elimina su detalle de crédito.

    Raises:
        CuentaNotFoundError: Si la cuenta no existe o es de otro usuario.
        MonedaNotFoundError: Si la moneda indicada no existe.
        CreditoDetalleRequeridoError / CreditoDetalleInvalidoError: Coherencia.
    """
    cuenta = await get_cuenta(session, id_usuario, id_cuenta)

    if data.id_moneda is not None:
        moneda = await session.get(Moneda, data.id_moneda)
        if moneda is None:
            raise MonedaNotFoundError(data.id_moneda)
        cuenta.id_moneda = data.id_moneda

    if data.nombre is not None:
        cuenta.nombre = data.nombre
    if data.saldo_actual is not None:
        cuenta.saldo_actual = data.saldo_actual

    nuevo_tipo = data.tipo_cuenta if data.tipo_cuenta is not None else cuenta.tipo_cuenta
    if nuevo_tipo != cuenta.tipo_cuenta:
        if nuevo_tipo == TipoCuenta.credito:
            # Convertir a crédito: se requiere el detalle (o conservar el existente).
            if data.cuenta_credito is not None:
                cuenta.cuenta_credito = CuentaCredito(
                    limite_credito=data.cuenta_credito.limite_credito,
                    dia_corte=data.cuenta_credito.dia_corte,
                    dia_pago_limite=data.cuenta_credito.dia_pago_limite,
                )
            elif cuenta.cuenta_credito is None:
                raise CreditoDetalleRequeridoError(id_cuenta)
        else:
            # Dejar de ser crédito: se elimina el detalle 1:1.
            cuenta.cuenta_credito = None
        cuenta.tipo_cuenta = nuevo_tipo
    elif data.cuenta_credito is not None:
        if cuenta.tipo_cuenta != TipoCuenta.credito:
            raise CreditoDetalleInvalidoError(id_cuenta)
        detalle = cuenta.cuenta_credito
        if detalle is None:
            cuenta.cuenta_credito = CuentaCredito(
                limite_credito=data.cuenta_credito.limite_credito,
                dia_corte=data.cuenta_credito.dia_corte,
                dia_pago_limite=data.cuenta_credito.dia_pago_limite,
            )
        else:
            detalle.limite_credito = data.cuenta_credito.limite_credito
            detalle.dia_corte = data.cuenta_credito.dia_corte
            detalle.dia_pago_limite = data.cuenta_credito.dia_pago_limite

    session.add(cuenta)
    await session.commit()
    await session.refresh(cuenta)
    return await get_cuenta(session, id_usuario, id_cuenta)
