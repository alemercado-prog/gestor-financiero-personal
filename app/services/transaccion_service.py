"""Lógica de negocio de Transacciones: pagos divididos, saldos, cashback y abonos."""

from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import (
    Categoria,
    Cuenta,
    DetalleTransaccion,
    FrecuenciaRecurrencia,
    TipoMovimiento,
    Transaccion,
)
from app.models.enums import EstadoTransaccion, RolDetalle, TipoCategoria, TipoCuenta
from app.schemas.transaccion import (
    AbonoCreate,
    PagoTarjetaCreate,
    TransaccionCreate,
    TransferenciaCreate,
)

CERO = Decimal("0.00")
CENTAVO = Decimal("0.01")


def _q(valor: Decimal) -> Decimal:
    """Normaliza un monto a 2 decimales."""
    return Decimal(valor).quantize(CENTAVO)


# --------------------------------------------------------------------------- #
# Excepciones de dominio
# --------------------------------------------------------------------------- #
class TransaccionServiceError(Exception):
    """Error base del servicio de transacciones."""


class CategoriaNoEncontradaError(TransaccionServiceError):
    """La categoría no existe o no pertenece al usuario."""


class TipoMovimientoNoEncontradoError(TransaccionServiceError):
    """El tipo de movimiento no existe."""


class FrecuenciaNoEncontradaError(TransaccionServiceError):
    """La frecuencia de recurrencia no existe."""


class TransaccionPadreNoEncontradaError(TransaccionServiceError):
    """La transacción padre (cashback/reintegro) no existe o es de otro usuario."""


class CuentaNoEncontradaError(TransaccionServiceError):
    """La cuenta no existe o no pertenece al usuario."""


class CuentaInactivaError(TransaccionServiceError):
    """La cuenta está desactivada."""


class CategoriaTipoIncompatibleError(TransaccionServiceError):
    """El tipo de la categoría no concuerda con el tipo de movimiento."""


class MontosInvalidosError(TransaccionServiceError):
    """Los montos de los detalles no son válidos."""


class TransaccionNoEncontradaError(TransaccionServiceError):
    """La transacción no existe o no pertenece al usuario."""


class EstadoTransaccionInvalidoError(TransaccionServiceError):
    """La transacción no admite abonos en su estado actual."""


class MontoExcedePendienteError(TransaccionServiceError):
    """El abono supera el saldo pendiente de la transacción."""


class CuentaMismaError(TransaccionServiceError):
    """La cuenta de origen y destino no pueden ser la misma."""


class MonedaDistintaError(TransaccionServiceError):
    """Las cuentas de una transferencia deben compartir la misma moneda."""


class TarjetaInvalidaError(TransaccionServiceError):
    """La cuenta indicada no es una tarjeta de crédito."""


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
async def _obtener_categoria(
    session: AsyncSession, id_usuario: int, id_categoria: int
) -> Categoria:
    categoria = await session.scalar(
        select(Categoria).where(
            Categoria.id_categoria == id_categoria, Categoria.id_usuario == id_usuario
        )
    )
    if categoria is None:
        raise CategoriaNoEncontradaError(id_categoria)
    return categoria


async def _obtener_tipo_movimiento(
    session: AsyncSession, id_tipo_movimiento: int
) -> TipoMovimiento:
    tipo = await session.get(TipoMovimiento, id_tipo_movimiento)
    if tipo is None:
        raise TipoMovimientoNoEncontradoError(id_tipo_movimiento)
    return tipo


async def _obtener_frecuencia(
    session: AsyncSession, id_frecuencia: int
) -> FrecuenciaRecurrencia:
    frecuencia = await session.get(FrecuenciaRecurrencia, id_frecuencia)
    if frecuencia is None:
        raise FrecuenciaNoEncontradaError(id_frecuencia)
    return frecuencia


async def _obtener_tipo_por_nombre(session: AsyncSession, nombre: str) -> TipoMovimiento:
    tipo = await session.scalar(
        select(TipoMovimiento).where(TipoMovimiento.nombre == nombre)
    )
    if tipo is None:
        raise TipoMovimientoNoEncontradoError(nombre)
    return tipo


async def list_frecuencias(session: AsyncSession) -> list[FrecuenciaRecurrencia]:
    """Devuelve el catálogo de frecuencias de recurrencia."""
    stmt = select(FrecuenciaRecurrencia).order_by(
        FrecuenciaRecurrencia.dias_intervalo, FrecuenciaRecurrencia.id_frecuencia
    )
    return list((await session.scalars(stmt)).all())


async def _obtener_cuenta_bloqueada(
    session: AsyncSession, id_usuario: int, id_cuenta: int
) -> Cuenta:
    """Obtiene y bloquea (FOR UPDATE) una cuenta activa del usuario."""
    cuenta = await session.scalar(
        select(Cuenta)
        .where(Cuenta.id_cuenta == id_cuenta, Cuenta.id_usuario == id_usuario)
        .with_for_update()
    )
    if cuenta is None:
        raise CuentaNoEncontradaError(id_cuenta)
    if not cuenta.activa:
        raise CuentaInactivaError(id_cuenta)
    return cuenta


def _aplicar_saldo(cuenta: Cuenta, monto: Decimal, factor: int) -> None:
    """Aplica ``monto * factor_multiplicador`` al saldo de la cuenta."""
    saldo = cuenta.saldo_actual if cuenta.saldo_actual is not None else CERO
    cuenta.saldo_actual = saldo + (monto * Decimal(factor))


async def _suma_detalles(session: AsyncSession, id_transaccion: int) -> Decimal:
    total = await session.scalar(
        select(func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0)).where(
            DetalleTransaccion.id_transaccion == id_transaccion
        )
    )
    return Decimal(total or 0)


def _transaccion_query():
    return select(Transaccion).options(
        selectinload(Transaccion.tipo_movimiento),
        selectinload(Transaccion.categoria),
        selectinload(Transaccion.detalles),
    )


async def get_transaccion(
    session: AsyncSession, id_usuario: int, id_transaccion: int
) -> Transaccion:
    """Obtiene una transacción del usuario con sus relaciones precargadas."""
    stmt = _transaccion_query().where(
        Transaccion.id_transaccion == id_transaccion,
        Transaccion.id_usuario == id_usuario,
    )
    transaccion = await session.scalar(stmt)
    if transaccion is None:
        raise TransaccionNoEncontradaError(id_transaccion)
    return transaccion


# --------------------------------------------------------------------------- #
# Crear transacción con pagos divididos
# --------------------------------------------------------------------------- #
async def crear_transaccion(
    session: AsyncSession, id_usuario: int, data: TransaccionCreate
) -> Transaccion:
    """Registra la transacción, divide el monto en detalles y actualiza saldos.

    Reglas:
    * Cada ``Detalle_Transaccion`` representa un pago real: se aplica al saldo
      de su cuenta ``monto_parcial * factor_multiplicador`` del tipo de movimiento.
    * ``estado`` se deriva: sin detalles -> ``pendiente``; cobertura total ->
      ``completado``; cobertura parcial -> ``pago_parcial``.
    * Si viene ``id_transaccion_padre`` (cashback/reintegro) se valida que exista.
    """
    categoria = None
    if data.id_categoria is not None:
        categoria = await _obtener_categoria(session, id_usuario, data.id_categoria)
    tipo = await _obtener_tipo_movimiento(session, data.id_tipo_movimiento)

    # Coherencia categoría <-> tipo de movimiento (ingreso/gasto).
    if (
        categoria is not None
        and tipo.nombre in (TipoCategoria.ingreso.value, TipoCategoria.gasto.value)
    ):
        if categoria.tipo.value != tipo.nombre:
            raise CategoriaTipoIncompatibleError(
                f"La categoría es de tipo '{categoria.tipo.value}' pero el tipo de "
                f"movimiento es '{tipo.nombre}'."
            )

    if data.id_frecuencia is not None:
        await _obtener_frecuencia(session, data.id_frecuencia)

    if data.id_transaccion_padre is not None:
        padre = await session.scalar(
            select(Transaccion).where(
                Transaccion.id_transaccion == data.id_transaccion_padre,
                Transaccion.id_usuario == id_usuario,
            )
        )
        if padre is None:
            raise TransaccionPadreNoEncontradaError(data.id_transaccion_padre)

    # Bloquea todas las cuentas afectadas antes de mutar saldos.
    cuentas: dict[int, Cuenta] = {}
    for detalle in data.detalles:
        if detalle.id_cuenta not in cuentas:
            cuentas[detalle.id_cuenta] = await _obtener_cuenta_bloqueada(
                session, id_usuario, detalle.id_cuenta
            )

    suma = sum((d.monto_parcial for d in data.detalles), CERO)
    if data.detalles and (suma <= CERO or suma > data.monto_total):
        raise MontosInvalidosError(
            "La suma de los 'monto_parcial' debe ser mayor a 0 y no superar 'monto_total'."
        )

    if not data.detalles:
        estado = EstadoTransaccion.pendiente
    elif suma == data.monto_total:
        estado = EstadoTransaccion.completado
    else:
        estado = EstadoTransaccion.pago_parcial

    transaccion = Transaccion(
        id_usuario=id_usuario,
        id_categoria=data.id_categoria,
        id_transaccion_padre=data.id_transaccion_padre,
        id_tipo_movimiento=data.id_tipo_movimiento,
        id_frecuencia=data.id_frecuencia,
        monto_total=data.monto_total,
        monto_interes=CERO,
        descripcion=data.descripcion,
        fecha_movimiento=data.fecha_movimiento,
        fecha_vencimiento=data.fecha_vencimiento,
        estado=estado,
        es_recurrente=data.es_recurrente,
    )
    session.add(transaccion)

    factor = tipo.factor_multiplicador
    ahora = datetime.now()
    for detalle in data.detalles:
        cuenta = cuentas[detalle.id_cuenta]
        transaccion.detalles.append(
            DetalleTransaccion(
                id_cuenta=cuenta.id_cuenta,
                monto_parcial=detalle.monto_parcial,
                fecha_pago=detalle.fecha_pago or ahora,
            )
        )
        _aplicar_saldo(cuenta, detalle.monto_parcial, factor)

    await session.commit()
    return await get_transaccion(session, id_usuario, transaccion.id_transaccion)


# --------------------------------------------------------------------------- #
# Transferencias entre cuentas propias y pago de tarjeta
# --------------------------------------------------------------------------- #
async def _registrar_transferencia(
    session: AsyncSession,
    *,
    id_usuario: int,
    origen: Cuenta,
    destino: Cuenta,
    monto: Decimal,
    descripcion: str | None,
    fecha_movimiento: datetime | None,
) -> Transaccion:
    """Crea la transacción de transferencia con sus dos detalles y ajusta saldos."""
    tipo = await _obtener_tipo_por_nombre(session, "transferencia")
    monto = _q(monto)
    ahora = datetime.now()

    transaccion = Transaccion(
        id_usuario=id_usuario,
        id_categoria=None,
        id_tipo_movimiento=tipo.id_tipo_movimiento,
        monto_total=monto,
        monto_interes=CERO,
        descripcion=descripcion,
        fecha_movimiento=fecha_movimiento,
        estado=EstadoTransaccion.completado,
        es_recurrente=False,
    )
    session.add(transaccion)
    transaccion.detalles.append(
        DetalleTransaccion(
            id_cuenta=origen.id_cuenta,
            monto_parcial=monto,
            rol=RolDetalle.origen,
            fecha_pago=ahora,
        )
    )
    transaccion.detalles.append(
        DetalleTransaccion(
            id_cuenta=destino.id_cuenta,
            monto_parcial=monto,
            rol=RolDetalle.destino,
            fecha_pago=ahora,
        )
    )
    _aplicar_saldo(origen, monto, -1)
    _aplicar_saldo(destino, monto, 1)
    return transaccion


async def crear_transferencia(
    session: AsyncSession, id_usuario: int, data: TransferenciaCreate
) -> Transaccion:
    """Transfiere fondos entre dos cuentas propias de la misma moneda.

    Descuenta ``monto`` del origen y lo acredita en el destino, dejando una
    transacción de tipo ``transferencia`` con dos detalles (``origen``/``destino``).
    """
    if data.id_cuenta_origen == data.id_cuenta_destino:
        raise CuentaMismaError("La cuenta de origen y destino deben ser distintas.")

    origen = await _obtener_cuenta_bloqueada(session, id_usuario, data.id_cuenta_origen)
    destino = await _obtener_cuenta_bloqueada(session, id_usuario, data.id_cuenta_destino)
    if origen.id_moneda != destino.id_moneda:
        raise MonedaDistintaError(
            "Las cuentas de origen y destino deben usar la misma moneda."
        )

    transaccion = await _registrar_transferencia(
        session,
        id_usuario=id_usuario,
        origen=origen,
        destino=destino,
        monto=data.monto,
        descripcion=data.descripcion or f"Transferencia {origen.nombre} → {destino.nombre}",
        fecha_movimiento=data.fecha_movimiento,
    )
    await session.commit()
    return await get_transaccion(session, id_usuario, transaccion.id_transaccion)

async def crear_pago_tarjeta(
    session: AsyncSession,
    id_usuario: int,
    id_cuenta_tarjeta: int,
    data: PagoTarjetaCreate,
) -> Transaccion:
    """Paga el saldo de una tarjeta de crédito desde otra cuenta del usuario.

    Es una transferencia cuyo destino es la tarjeta (aumenta su saldo y reduce
    la deuda) y cuyo origen es la cuenta pagadora.
    """
    tarjeta = await _obtener_cuenta_bloqueada(session, id_usuario, id_cuenta_tarjeta)
    if tarjeta.tipo_cuenta != TipoCuenta.credito:
        raise TarjetaInvalidaError(id_cuenta_tarjeta)
    if data.id_cuenta_origen == id_cuenta_tarjeta:
        raise CuentaMismaError("La cuenta de origen no puede ser la propia tarjeta.")

    origen = await _obtener_cuenta_bloqueada(session, id_usuario, data.id_cuenta_origen)
    if origen.id_moneda != tarjeta.id_moneda:
        raise MonedaDistintaError(
            "La cuenta de origen y la tarjeta deben usar la misma moneda."
        )

    transaccion = await _registrar_transferencia(
        session,
        id_usuario=id_usuario,
        origen=origen,
        destino=tarjeta,
        monto=data.monto,
        descripcion=data.descripcion or f"Pago tarjeta {tarjeta.nombre}",
        fecha_movimiento=data.fecha_movimiento,
    )
    await session.commit()
    return await get_transaccion(session, id_usuario, transaccion.id_transaccion)


# --------------------------------------------------------------------------- #
# Abono parcial (con interés por mora opcional)
# --------------------------------------------------------------------------- #
async def abonar_transaccion(
    session: AsyncSession, id_usuario: int, id_transaccion: int, data: AbonoCreate
) -> Transaccion:
    """Registra un abono parcial sobre una transacción pendiente.

    * Suma el abono a los detalles y actualiza el saldo de la cuenta.
    * Si ``monto_interes`` viene informado, se acumula en ``monto_interes``
      **sin modificar** ``monto_total``.
    * El estado pasa a ``pago_parcial`` o ``completado`` según cobertura.
    """
    transaccion = await session.scalar(
        select(Transaccion)
        .where(
            Transaccion.id_transaccion == id_transaccion,
            Transaccion.id_usuario == id_usuario,
        )
        .with_for_update()
    )
    if transaccion is None:
        raise TransaccionNoEncontradaError(id_transaccion)

    if transaccion.estado in (
        EstadoTransaccion.completado,
        EstadoTransaccion.cancelado,
    ):
        raise EstadoTransaccionInvalidoError(
            f"No se puede abonar una transacción en estado '{transaccion.estado.value}'."
        )

    tipo = await _obtener_tipo_movimiento(session, transaccion.id_tipo_movimiento)
    cuenta = await _obtener_cuenta_bloqueada(session, id_usuario, data.id_cuenta)

    pagado = await _suma_detalles(session, id_transaccion)
    pendiente = transaccion.monto_total - pagado
    if data.monto_parcial > pendiente:
        raise MontoExcedePendienteError(
            f"El abono ({data.monto_parcial}) supera el saldo pendiente ({pendiente})."
        )

    session.add(
        DetalleTransaccion(
            id_transaccion=transaccion.id_transaccion,
            id_cuenta=cuenta.id_cuenta,
            monto_parcial=data.monto_parcial,
            fecha_pago=data.fecha_pago or datetime.now(),
        )
    )
    _aplicar_saldo(cuenta, data.monto_parcial, tipo.factor_multiplicador)

    if data.monto_interes is not None and data.monto_interes > CERO:
        interes_actual = transaccion.monto_interes or CERO
        transaccion.monto_interes = interes_actual + data.monto_interes

    pagado_total = pagado + data.monto_parcial
    transaccion.estado = (
        EstadoTransaccion.completado
        if pagado_total >= transaccion.monto_total
        else EstadoTransaccion.pago_parcial
    )

    await session.commit()
    return await get_transaccion(session, id_usuario, transaccion.id_transaccion)


# --------------------------------------------------------------------------- #
# Consulta filtrada
# --------------------------------------------------------------------------- #
async def listar_transacciones(
    session: AsyncSession,
    id_usuario: int,
    fecha_desde: date | None = None,
    fecha_hasta: date | None = None,
    id_categoria: int | None = None,
    id_cuenta: int | None = None,
    id_tipo_movimiento: int | None = None,
    es_recurrente: bool | None = None,
    skip: int = 0,
    limit: int = 100,
) -> list[Transaccion]:
    """Lista las transacciones del usuario aplicando filtros opcionales."""
    stmt = _transaccion_query().where(Transaccion.id_usuario == id_usuario)

    # Se filtra por fecha_movimiento y, si es nula, por fecha_creacion.
    fecha_efectiva = func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)
    if fecha_desde is not None:
        stmt = stmt.where(fecha_efectiva >= datetime.combine(fecha_desde, time.min))
    if fecha_hasta is not None:
        stmt = stmt.where(fecha_efectiva <= datetime.combine(fecha_hasta, time.max))

    if id_categoria is not None:
        stmt = stmt.where(Transaccion.id_categoria == id_categoria)
    if id_cuenta is not None:
        stmt = stmt.where(
            Transaccion.detalles.any(DetalleTransaccion.id_cuenta == id_cuenta)
        )
    if id_tipo_movimiento is not None:
        stmt = stmt.where(Transaccion.id_tipo_movimiento == id_tipo_movimiento)
    if es_recurrente is not None:
        stmt = stmt.where(Transaccion.es_recurrente.is_(es_recurrente))

    stmt = (
        stmt.order_by(Transaccion.id_transaccion.desc()).offset(skip).limit(limit)
    )
    return list((await session.scalars(stmt)).all())
