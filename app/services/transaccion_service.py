"""Lógica de negocio de Transacciones: pagos divididos, saldos, cashback y abonos."""

from __future__ import annotations

import calendar
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import (
    Categoria,
    Cuenta,
    CuentaCredito,
    DetalleTransaccion,
    FrecuenciaRecurrencia,
    Local,
    Moneda,
    TipoMovimiento,
    Transaccion,
)
from app.models.enums import EstadoTransaccion, RolDetalle, TipoCategoria, TipoCuenta
from app.schemas.transaccion import (
    AbonoCreate,
    EdicionInfo,
    PagoTarjetaCreate,
    SaldoAfectado,
    TransaccionActualizadaOut,
    TransaccionCreate,
    TransaccionOut,
    TransaccionUpdate,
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


class LocalNoEncontradoError(TransaccionServiceError):
    """El local/proveedor no existe o no pertenece al usuario."""


class LocalInactivoError(TransaccionServiceError):
    """El local/proveedor está desactivado."""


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


class SaldoInsuficienteError(TransaccionServiceError):
    """La edición dejaría una cuenta sin fondos suficientes."""


class EdicionBloqueadaError(TransaccionServiceError):
    """La edición pide cambiar campos que las reglas de integridad bloquean."""


class TransaccionTipoInvalidaError(TransaccionServiceError):
    """La transacción no corresponde a este endpoint (p. ej. transferencia vs. movimiento)."""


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


async def _obtener_local(session: AsyncSession, id_usuario: int, id_local: int) -> Local:
    local = await session.get(Local, id_local)
    if local is None or local.id_usuario != id_usuario:
        raise LocalNoEncontradoError(id_local)
    if not local.activo:
        raise LocalInactivoError(id_local)
    return local


async def _gastado_local_mes(
    session: AsyncSession, id_usuario: int, id_local: int, hoy: date | None = None
) -> Decimal:
    """Total gastado (sin cancelar) en un local durante el mes en curso."""
    hoy = hoy or date.today()
    ultimo = calendar.monthrange(hoy.year, hoy.month)[1]
    desde, hasta = hoy.replace(day=1), hoy.replace(day=ultimo)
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


def _fmt_monto(valor: Decimal, simbolo: str = "") -> str:
    """Monto con miles con punto y coma decimal (es-PY): ₲ 1.234.567 / US$ 1.234,50."""
    valor = Decimal(valor)
    texto = f"{valor:,.0f}" if valor == valor.to_integral_value() else f"{valor:,.2f}"
    texto = texto.replace(",", "_").replace(".", ",").replace("_", ".")
    return f"{simbolo} {texto}".strip()


async def _simbolo_cuenta(session: AsyncSession, cuenta: Cuenta) -> str:
    moneda = await session.get(Moneda, cuenta.id_moneda)
    return moneda.simbolo if moneda is not None else ""


async def _aviso_limite_local(
    session: AsyncSession, id_usuario: int, local: Local, simbolo: str = ""
) -> str | None:
    """Si el gasto acumulado del mes llega al 90% del límite del local, devuelve el aviso."""
    if local.limite_gasto is None or local.limite_gasto <= CERO:
        return None
    gastado = await _gastado_local_mes(session, id_usuario, local.id_local)
    limite = Decimal(local.limite_gasto)
    if gastado < limite * Decimal("0.9"):
        return None
    g, l = _fmt_monto(gastado, simbolo), _fmt_monto(limite, simbolo)
    if gastado >= limite:
        return f"Superaste el límite de gasto en '{local.nombre}': llevas {g} de {l} este mes."
    return f"Estás llegando al límite de gasto en '{local.nombre}': llevas {g} de {l} este mes."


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
        selectinload(Transaccion.local),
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
    local = None
    if data.id_local is not None:
        local = await _obtener_local(session, id_usuario, data.id_local)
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
        id_local=data.id_local,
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
    fresca = await get_transaccion(session, id_usuario, transaccion.id_transaccion)
    if local is not None and tipo.factor_multiplicador < 0:
        primera_cuenta = cuentas[data.detalles[0].id_cuenta] if data.detalles else None
        simbolo = await _simbolo_cuenta(session, primera_cuenta) if primera_cuenta else ""
        fresca.aviso_local = await _aviso_limite_local(session, id_usuario, local, simbolo)
    return fresca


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
    incluir_subcategorias: bool = False,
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
        ids = [id_categoria]
        if incluir_subcategorias:
            # Recorre el árbol de categorías del usuario (padre -> hijas -> nietas...).
            filas = (await session.execute(
                select(Categoria.id_categoria, Categoria.id_categoria_padre).where(
                    Categoria.id_usuario == id_usuario
                )
            )).all()
            pendientes = [id_categoria]
            while pendientes:
                actual = pendientes.pop()
                for i, padre in filas:
                    if padre == actual and i not in ids:
                        ids.append(i)
                        pendientes.append(i)
        stmt = stmt.where(Transaccion.id_categoria.in_(ids))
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


# --------------------------------------------------------------------------- #
# Edición de movimientos (ingreso/gasto)
# --------------------------------------------------------------------------- #
_CAMPOS_EDITABLES = (
    "descripcion",
    "id_categoria",
    "id_local",
    "fecha_movimiento",
    "fecha_vencimiento",
    "id_tipo_movimiento",
    "monto_total",
    "detalles",
)
_CAMPOS_BASICOS = ("descripcion", "id_categoria", "id_local")
_CAMPOS_SIN_FINANZAS = (
    "descripcion", "id_categoria", "id_local", "fecha_movimiento", "fecha_vencimiento",
)
_TOLERANCIA_ABONO = timedelta(seconds=2)


def _hay_abonos(t: Transaccion) -> bool:
    fechas = [d.fecha_pago for d in t.detalles if d.fecha_pago is not None]
    if len(fechas) > 1 and (max(fechas) - min(fechas)) > _TOLERANCIA_ABONO:
        return True
    if (
        t.estado in (EstadoTransaccion.completado, EstadoTransaccion.pago_parcial)
        and t.fecha_creacion is not None
    ):
        return any(f > t.fecha_creacion + _TOLERANCIA_ABONO for f in fechas)
    return False


def _calcular_permitidos(
    t: Transaccion, tiene_hijas: bool, cuentas: dict[int, Cuenta]
) -> tuple[list[str], str | None]:
    """Devuelve los campos editables y el motivo del bloqueo (None si todo es editable)."""
    if t.estado == EstadoTransaccion.cancelado:
        return list(_CAMPOS_BASICOS), (
            "Está cancelada, solo puedes editar descripción y categoría."
        )
    if any(not cuentas[d.id_cuenta].activa for d in t.detalles if d.id_cuenta in cuentas):
        return list(_CAMPOS_BASICOS), (
            "Usa una cuenta desactivada, solo puedes editar descripción y categoría."
        )
    motivo = None
    if t.estado == EstadoTransaccion.pago_parcial:
        motivo = "Tiene pagos parciales, solo puedes editar descripción, categoría y fecha."
    elif (t.monto_interes or CERO) > CERO:
        motivo = "Tiene intereses registrados, solo puedes editar descripción, categoría y fecha."
    elif _hay_abonos(t):
        motivo = "Tiene abonos asociados, solo puedes editar descripción, categoría y fecha."
    elif tiene_hijas:
        motivo = (
            "Tiene cashback o reintegros asociados, solo puedes editar descripción, "
            "categoría y fecha."
        )
    if motivo:
        return list(_CAMPOS_SIN_FINANZAS), motivo
    return list(_CAMPOS_EDITABLES), None


async def _tiene_hijas(session: AsyncSession, id_transaccion: int) -> bool:
    return bool(
        await session.scalar(
            select(Transaccion.id_transaccion)
            .where(Transaccion.id_transaccion_padre == id_transaccion)
            .limit(1)
        )
    )


async def _cuentas_por_id(
    session: AsyncSession, id_usuario: int, ids: set[int], bloquear: bool = False
) -> dict[int, Cuenta]:
    if not ids:
        return {}
    stmt = (
        select(Cuenta)
        .where(Cuenta.id_cuenta.in_(sorted(ids)), Cuenta.id_usuario == id_usuario)
        .order_by(Cuenta.id_cuenta)
    )
    if bloquear:
        stmt = stmt.with_for_update()
    return {c.id_cuenta: c for c in (await session.scalars(stmt)).all()}


async def _cargar_transaccion_edicion(
    session: AsyncSession, id_usuario: int, id_transaccion: int, bloquear: bool = False
) -> Transaccion:
    stmt = _transaccion_query().where(
        Transaccion.id_transaccion == id_transaccion,
        Transaccion.id_usuario == id_usuario,
    )
    stmt = stmt.execution_options(populate_existing=True)
    if bloquear:
        stmt = stmt.with_for_update(of=Transaccion)
    t = await session.scalar(stmt)
    if t is None:
        raise TransaccionNoEncontradaError(id_transaccion)
    if t.tipo_movimiento.nombre not in (
        TipoCategoria.ingreso.value,
        TipoCategoria.gasto.value,
    ):
        raise TransaccionTipoInvalidaError("Las transferencias se editan en /transferencias")
    return t


async def get_edicion_info(
    session: AsyncSession, id_usuario: int, id_transaccion: int
) -> EdicionInfo:
    """Indica qué campos de la transacción se pueden editar hoy y por qué no el resto."""
    t = await _cargar_transaccion_edicion(session, id_usuario, id_transaccion)
    cuentas = await _cuentas_por_id(session, id_usuario, {d.id_cuenta for d in t.detalles})
    campos, motivo = _calcular_permitidos(t, await _tiene_hijas(session, t.id_transaccion), cuentas)
    return EdicionInfo(
        transaccion=TransaccionOut.model_validate(t), campos=campos, motivo=motivo
    )


def _violacion_saldo(cuenta: Cuenta, limite: Decimal | None, antes: Decimal) -> bool:
    despues = cuenta.saldo_actual if cuenta.saldo_actual is not None else CERO
    if despues >= antes:
        return False
    if limite is not None:
        return despues < -limite
    return despues < CERO


async def actualizar_transaccion(
    session: AsyncSession, id_usuario: int, id_transaccion: int, data: TransaccionUpdate
) -> TransaccionActualizadaOut:
    """Edita un movimiento reajustando saldos de forma atómica (rollback ante error)."""
    try:
        return await _actualizar_transaccion(session, id_usuario, id_transaccion, data)
    except BaseException:
        await session.rollback()
        raise


async def _actualizar_transaccion(
    session: AsyncSession, id_usuario: int, id_transaccion: int, data: TransaccionUpdate
) -> TransaccionActualizadaOut:
    t = await _cargar_transaccion_edicion(session, id_usuario, id_transaccion, bloquear=True)
    enviados = set(data.model_fields_set)

    ids_viejos = {d.id_cuenta for d in t.detalles}
    ids_nuevos = {d.id_cuenta for d in data.detalles} if data.detalles else set()
    cuentas = await _cuentas_por_id(session, id_usuario, ids_viejos | ids_nuevos, bloquear=True)
    if ids_nuevos - set(cuentas):
        raise CuentaNoEncontradaError(sorted(ids_nuevos - set(cuentas)))
    saldos_antes = {
        i: (c.saldo_actual if c.saldo_actual is not None else CERO) for i, c in cuentas.items()
    }

    permitidos, motivo = _calcular_permitidos(
        t, await _tiene_hijas(session, t.id_transaccion), cuentas
    )

    tipo_actual = t.tipo_movimiento
    # Ignora campos financieros enviados sin cambios reales.
    if "id_tipo_movimiento" in enviados and data.id_tipo_movimiento == t.id_tipo_movimiento:
        enviados.discard("id_tipo_movimiento")
    if "monto_total" in enviados and _q(data.monto_total) == _q(t.monto_total):
        enviados.discard("monto_total")
    if "detalles" in enviados:
        actuales = sorted((d.id_cuenta, _q(d.monto_parcial)) for d in t.detalles)
        pedidos = sorted((d.id_cuenta, _q(d.monto_parcial)) for d in data.detalles)
        if actuales == pedidos:
            enviados.discard("detalles")

    if enviados - set(permitidos):
        raise EdicionBloqueadaError(motivo or "No se pueden editar esos campos.")

    tipo_nuevo = tipo_actual
    if "id_tipo_movimiento" in enviados:
        tipo_nuevo = await _obtener_tipo_movimiento(session, data.id_tipo_movimiento)
        if tipo_nuevo.nombre not in (TipoCategoria.ingreso.value, TipoCategoria.gasto.value):
            raise TransaccionTipoInvalidaError(
                "Para registrar una transferencia usa /transferencias."
            )

    categoria = t.categoria
    if "id_categoria" in enviados:
        categoria = await _obtener_categoria(session, id_usuario, data.id_categoria)
    if categoria is not None and (
        "id_categoria" in enviados
        or tipo_nuevo.id_tipo_movimiento != tipo_actual.id_tipo_movimiento
    ):
        if categoria.tipo.value != tipo_nuevo.nombre:
            raise CategoriaTipoIncompatibleError(
                f"La categoría es de tipo '{categoria.tipo.value}' pero el tipo de "
                f"movimiento es '{tipo_nuevo.nombre}'."
            )

    monto_nuevo = _q(data.monto_total) if "monto_total" in enviados else t.monto_total
    financiero = bool(enviados & {"id_tipo_movimiento", "monto_total", "detalles"})
    if financiero and t.detalles:
        if "detalles" in enviados:
            nuevos = [(d.id_cuenta, _q(d.monto_parcial), d.fecha_pago) for d in data.detalles]
        elif "monto_total" in enviados:
            if len(t.detalles) != 1:
                raise MontosInvalidosError(
                    "El movimiento está dividido entre varias cuentas: envía las partes "
                    "('detalles') que sumen el nuevo monto."
                )
            unico = t.detalles[0]
            nuevos = [(unico.id_cuenta, monto_nuevo, unico.fecha_pago)]
        else:
            nuevos = [(d.id_cuenta, _q(d.monto_parcial), d.fecha_pago) for d in t.detalles]

        if sum((n[1] for n in nuevos), CERO) != _q(monto_nuevo):
            raise MontosInvalidosError("La suma de las partes debe ser igual al monto total.")
        if any(n[1] <= CERO for n in nuevos):
            raise MontosInvalidosError("Cada parte debe ser mayor a 0.")
        if any(not cuentas[i].activa for i in ids_nuevos):
            raise CuentaInactivaError(sorted(ids_nuevos))

        for d in t.detalles:
            _aplicar_saldo(cuentas[d.id_cuenta], d.monto_parcial, -tipo_actual.factor_multiplicador)
        fecha_base = min(
            (d.fecha_pago for d in t.detalles if d.fecha_pago is not None), default=None
        ) or datetime.now()
        t.detalles.clear()
        await session.flush()
        for id_cuenta, monto, fecha in nuevos:
            t.detalles.append(
                DetalleTransaccion(
                    id_cuenta=id_cuenta, monto_parcial=monto, fecha_pago=fecha or fecha_base
                )
            )
            _aplicar_saldo(cuentas[id_cuenta], monto, tipo_nuevo.factor_multiplicador)
    elif financiero and "detalles" in enviados:
        raise MontosInvalidosError("No se pueden agregar pagos desde la edición; usa un abono.")

    if "id_tipo_movimiento" in enviados:
        t.id_tipo_movimiento = tipo_nuevo.id_tipo_movimiento
    if "monto_total" in enviados:
        t.monto_total = monto_nuevo
    if "id_categoria" in enviados:
        t.id_categoria = categoria.id_categoria
    if data.quitar_local:
        t.id_local = None
    elif "id_local" in enviados:
        await _obtener_local(session, id_usuario, data.id_local)
        t.id_local = data.id_local
    if "descripcion" in enviados:
        texto = (data.descripcion or "").strip()
        t.descripcion = texto or None
    if "fecha_movimiento" in enviados:
        t.fecha_movimiento = data.fecha_movimiento
    if "fecha_vencimiento" in enviados:
        t.fecha_vencimiento = data.fecha_vencimiento

    cambiadas = [
        c for i, c in cuentas.items() if (c.saldo_actual or CERO) != saldos_antes[i]
    ]
    if cambiadas:
        filas = await session.execute(
            select(CuentaCredito.id_cuenta, CuentaCredito.limite_credito).where(
                CuentaCredito.id_cuenta.in_([c.id_cuenta for c in cambiadas])
            )
        )
        limites = {i: lim for i, lim in filas.all()}
        for c in cambiadas:
            limite = limites.get(c.id_cuenta) if c.tipo_cuenta == TipoCuenta.credito else None
            if _violacion_saldo(c, limite, saldos_antes[c.id_cuenta]):
                raise SaldoInsuficienteError(
                    f"La cuenta '{c.nombre}' no tiene saldo suficiente para este cambio."
                )

    saldos = [
        SaldoAfectado(
            id_cuenta=c.id_cuenta,
            nombre=c.nombre,
            saldo_anterior=saldos_antes[c.id_cuenta],
            saldo_actual=c.saldo_actual,
        )
        for c in cambiadas
    ]
    await session.commit()
    fresca = await _cargar_transaccion_edicion(session, id_usuario, id_transaccion)
    return TransaccionActualizadaOut(
        transaccion=TransaccionOut.model_validate(fresca), saldos=saldos
    )
