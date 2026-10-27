"""Edición de transferencias y pagos de tarjeta."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Cuenta, CuentaCredito, Transaccion
from app.models.enums import RolDetalle, TipoCuenta
from app.schemas.transaccion import (
    EdicionInfo,
    SaldoAfectado,
    TransaccionActualizadaOut,
    TransferenciaUpdate,
)
from app.services.transaccion_service import (
    CERO,
    CuentaInactivaError,
    CuentaMismaError,
    CuentaNoEncontradaError,
    EdicionBloqueadaError,
    MonedaDistintaError,
    SaldoInsuficienteError,
    TarjetaInvalidaError,
    TransaccionNoEncontradaError,
    TransaccionTipoInvalidaError,
    _aplicar_saldo,
    _q,
    get_transaccion,
)

CAMPOS_TODOS = [
    "id_cuenta_origen",
    "id_cuenta_destino",
    "monto",
    "descripcion",
    "fecha_movimiento",
]
MOTIVO_INACTIVA = (
    "Una de las cuentas de esta transferencia está desactivada: solo puedes "
    "editar la descripción."
)


def _detalles(transaccion: Transaccion):
    tipo = transaccion.tipo_movimiento
    if tipo is None or tipo.nombre != "transferencia":
        raise TransaccionTipoInvalidaError("Esta transacción no es una transferencia.")
    origen = next((d for d in transaccion.detalles if d.rol == RolDetalle.origen), None)
    destino = next((d for d in transaccion.detalles if d.rol == RolDetalle.destino), None)
    if origen is None or destino is None:
        raise TransaccionTipoInvalidaError(
            "La transferencia no tiene sus detalles de origen y destino."
        )
    return origen, destino


async def info_edicion(
    session: AsyncSession, id_usuario: int, id_transaccion: int
) -> EdicionInfo:
    transaccion = await get_transaccion(session, id_usuario, id_transaccion)
    origen, destino = _detalles(transaccion)
    activas = (
        await session.scalars(
            select(Cuenta.activa).where(
                Cuenta.id_usuario == id_usuario,
                Cuenta.id_cuenta.in_([origen.id_cuenta, destino.id_cuenta]),
            )
        )
    ).all()
    if all(activas):
        return EdicionInfo(transaccion=transaccion, campos=list(CAMPOS_TODOS), motivo=None)
    return EdicionInfo(
        transaccion=transaccion, campos=["descripcion"], motivo=MOTIVO_INACTIVA
    )


async def editar_transferencia(
    session: AsyncSession,
    id_usuario: int,
    id_transaccion: int,
    data: TransferenciaUpdate,
) -> TransaccionActualizadaOut:
    try:
        saldos = await _editar(session, id_usuario, id_transaccion, data)
        await session.commit()
    except BaseException:
        await session.rollback()
        raise
    transaccion = await get_transaccion(session, id_usuario, id_transaccion)
    return TransaccionActualizadaOut(transaccion=transaccion, saldos=saldos)


async def _editar(
    session: AsyncSession,
    id_usuario: int,
    id_transaccion: int,
    data: TransferenciaUpdate,
) -> list[SaldoAfectado]:
    campos = data.model_fields_set
    bloqueada = await session.scalar(
        select(Transaccion.id_transaccion)
        .where(
            Transaccion.id_transaccion == id_transaccion,
            Transaccion.id_usuario == id_usuario,
        )
        .with_for_update()
    )
    if bloqueada is None:
        raise TransaccionNoEncontradaError(id_transaccion)
    transaccion = await get_transaccion(session, id_usuario, id_transaccion)
    det_origen, det_destino = _detalles(transaccion)

    viejo = _q(transaccion.monto_total)
    nuevo_monto = _q(data.monto) if "monto" in campos else viejo
    nuevo_id_origen = (
        data.id_cuenta_origen if "id_cuenta_origen" in campos else det_origen.id_cuenta
    )
    nuevo_id_destino = (
        data.id_cuenta_destino if "id_cuenta_destino" in campos else det_destino.id_cuenta
    )

    ids = sorted(
        {det_origen.id_cuenta, det_destino.id_cuenta, nuevo_id_origen, nuevo_id_destino}
    )
    cuentas: dict[int, Cuenta] = {}
    for id_cuenta in ids:
        cuenta = await session.scalar(
            select(Cuenta)
            .where(Cuenta.id_cuenta == id_cuenta, Cuenta.id_usuario == id_usuario)
            .with_for_update()
        )
        if cuenta is None:
            raise CuentaNoEncontradaError(id_cuenta)
        cuentas[id_cuenta] = cuenta

    orig_origen = cuentas[det_origen.id_cuenta]
    orig_destino = cuentas[det_destino.id_cuenta]

    if not (orig_origen.activa and orig_destino.activa):
        cambia = (
            nuevo_id_origen != det_origen.id_cuenta
            or nuevo_id_destino != det_destino.id_cuenta
            or nuevo_monto != viejo
            or (
                "fecha_movimiento" in campos
                and data.fecha_movimiento != transaccion.fecha_movimiento
            )
        )
        if cambia:
            raise EdicionBloqueadaError(MOTIVO_INACTIVA)
        if "descripcion" in campos:
            transaccion.descripcion = data.descripcion
        await session.flush()
        return []

    if nuevo_id_origen == nuevo_id_destino:
        raise CuentaMismaError("La cuenta de origen y destino deben ser distintas.")

    nuevo_origen = cuentas[nuevo_id_origen]
    nuevo_destino = cuentas[nuevo_id_destino]
    if not (nuevo_origen.activa and nuevo_destino.activa):
        raise CuentaInactivaError("Alguna de las cuentas indicadas está desactivada.")

    if nuevo_origen.id_moneda != nuevo_destino.id_moneda:
        raise MonedaDistintaError(
            "Las cuentas de origen y destino deben usar la misma moneda. "
            "El sistema no tiene tipos de cambio, por lo que no se puede "
            "transferir entre monedas distintas."
        )
    if (
        orig_destino.tipo_cuenta == TipoCuenta.credito
        and nuevo_destino.tipo_cuenta != TipoCuenta.credito
    ):
        raise TarjetaInvalidaError(
            "Este es un pago de tarjeta: la cuenta de destino debe seguir siendo "
            "una tarjeta de crédito."
        )

    saldos_antes = {
        i: (c.saldo_actual if c.saldo_actual is not None else CERO)
        for i, c in cuentas.items()
    }

    _aplicar_saldo(orig_origen, viejo, 1)
    _aplicar_saldo(orig_destino, viejo, -1)
    _aplicar_saldo(nuevo_origen, nuevo_monto, -1)
    _aplicar_saldo(nuevo_destino, nuevo_monto, 1)

    limites = {
        r.id_cuenta: r.limite_credito
        for r in (
            await session.scalars(
                select(CuentaCredito).where(CuentaCredito.id_cuenta.in_(ids))
            )
        ).all()
    }
    for id_cuenta, cuenta in cuentas.items():
        if cuenta.saldo_actual >= saldos_antes[id_cuenta]:
            continue
        if cuenta.tipo_cuenta == TipoCuenta.credito:
            if cuenta.saldo_actual < -limites.get(id_cuenta, CERO):
                raise SaldoInsuficienteError(
                    f"La tarjeta '{cuenta.nombre}' superaría su límite de crédito "
                    "con este cambio."
                )
        elif cuenta.saldo_actual < CERO:
            raise SaldoInsuficienteError(
                f"La cuenta '{cuenta.nombre}' no tiene saldo suficiente para este cambio."
            )

    transaccion.monto_total = nuevo_monto
    det_origen.id_cuenta = nuevo_id_origen
    det_origen.monto_parcial = nuevo_monto
    det_destino.id_cuenta = nuevo_id_destino
    det_destino.monto_parcial = nuevo_monto
    if "fecha_movimiento" in campos:
        transaccion.fecha_movimiento = data.fecha_movimiento
    if "descripcion" in campos:
        transaccion.descripcion = data.descripcion
    await session.flush()

    return [
        SaldoAfectado(
            id_cuenta=i,
            nombre=c.nombre,
            saldo_anterior=saldos_antes[i],
            saldo_actual=c.saldo_actual,
        )
        for i, c in cuentas.items()
        if c.saldo_actual != saldos_antes[i]
    ]
