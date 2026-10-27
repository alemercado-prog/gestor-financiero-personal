"""Lógica de negocio del módulo de Reportes."""

from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Categoria,
    Cuenta,
    CuentaCredito,
    DetalleTransaccion,
    Moneda,
    TipoMovimiento,
    Transaccion,
)
from app.models.enums import EstadoTransaccion, RolDetalle, TipoCategoria, TipoCuenta
from app.schemas.reporte import (
    CategoriaItem,
    CuentaSaldo,
    MesItem,
    MonedaResumen,
    ReporteCategorias,
    ReporteMensual,
    ReporteSaldos,
    ReporteTarjetas,
    ResumenReporte,
    TarjetaItem,
    TotalMoneda,
)

CERO = Decimal("0.00")


def _rango(stmt, columna, desde: date | None, hasta: date | None):
    """Aplica el rango de fechas (inclusive) a una consulta."""
    if desde is not None:
        stmt = stmt.where(columna >= datetime.combine(desde, time.min))
    if hasta is not None:
        stmt = stmt.where(columna <= datetime.combine(hasta, time.max))
    return stmt


# --------------------------------------------------------------------------- #
# Ingresos vs gastos por moneda
# --------------------------------------------------------------------------- #
async def resumen(
    session: AsyncSession,
    id_usuario: int,
    desde: date | None = None,
    hasta: date | None = None,
) -> ResumenReporte:
    """Totales de ingresos, gastos y balance agrupados por moneda.

    Se basa en el dinero realmente movido (``Detalle_Transaccion``) y excluye
    transferencias (factor 0) y transacciones canceladas.
    """
    fecha_ef = func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)
    ingresos = func.coalesce(
        func.sum(
            case((TipoMovimiento.factor_multiplicador == 1, DetalleTransaccion.monto_parcial), else_=0)
        ),
        0,
    )
    gastos = func.coalesce(
        func.sum(
            case((TipoMovimiento.factor_multiplicador == -1, DetalleTransaccion.monto_parcial), else_=0)
        ),
        0,
    )

    stmt = (
        select(Moneda.id_moneda, Moneda.nombre, Moneda.simbolo, ingresos, gastos)
        .select_from(DetalleTransaccion)
        .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
        .join(TipoMovimiento, TipoMovimiento.id_tipo_movimiento == Transaccion.id_tipo_movimiento)
        .join(Cuenta, Cuenta.id_cuenta == DetalleTransaccion.id_cuenta)
        .join(Moneda, Moneda.id_moneda == Cuenta.id_moneda)
        .where(
            Transaccion.id_usuario == id_usuario,
            Transaccion.estado != EstadoTransaccion.cancelado,
            TipoMovimiento.factor_multiplicador != 0,
        )
        .group_by(Moneda.id_moneda, Moneda.nombre, Moneda.simbolo)
        .order_by(Moneda.id_moneda)
    )
    stmt = _rango(stmt, fecha_ef, desde, hasta)

    monedas: list[MonedaResumen] = []
    for id_moneda, nombre, simbolo, ing, gas in (await session.execute(stmt)).all():
        ingreso = Decimal(ing or 0)
        gasto = Decimal(gas or 0)
        monedas.append(
            MonedaResumen(
                id_moneda=id_moneda,
                nombre=nombre,
                simbolo=simbolo,
                ingresos=ingreso,
                gastos=gasto,
                balance=ingreso - gasto,
            )
        )
    return ResumenReporte(fecha_desde=desde, fecha_hasta=hasta, monedas=monedas)


# --------------------------------------------------------------------------- #
# Ingresos vs gastos por mes
# --------------------------------------------------------------------------- #
async def mensual(
    session: AsyncSession,
    id_usuario: int,
    desde: date | None = None,
    hasta: date | None = None,
) -> ReporteMensual:
    """Serie mensual de ingresos y gastos por moneda.

    Mismo criterio que ``resumen``: dinero realmente movido, sin transferencias
    ni transacciones canceladas.
    """
    fecha_ef = func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)
    mes = func.date_format(fecha_ef, "%Y-%m")
    ingresos = func.coalesce(
        func.sum(
            case((TipoMovimiento.factor_multiplicador == 1, DetalleTransaccion.monto_parcial), else_=0)
        ),
        0,
    )
    gastos = func.coalesce(
        func.sum(
            case((TipoMovimiento.factor_multiplicador == -1, DetalleTransaccion.monto_parcial), else_=0)
        ),
        0,
    )

    stmt = (
        select(mes.label("mes"), Moneda.id_moneda, Moneda.simbolo, ingresos, gastos)
        .select_from(DetalleTransaccion)
        .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
        .join(TipoMovimiento, TipoMovimiento.id_tipo_movimiento == Transaccion.id_tipo_movimiento)
        .join(Cuenta, Cuenta.id_cuenta == DetalleTransaccion.id_cuenta)
        .join(Moneda, Moneda.id_moneda == Cuenta.id_moneda)
        .where(
            Transaccion.id_usuario == id_usuario,
            Transaccion.estado != EstadoTransaccion.cancelado,
            TipoMovimiento.factor_multiplicador != 0,
        )
        .group_by(mes, Moneda.id_moneda, Moneda.simbolo)
        .order_by(mes, Moneda.id_moneda)
    )
    stmt = _rango(stmt, fecha_ef, desde, hasta)

    meses: list[MesItem] = []
    for etiqueta, id_moneda, simbolo, ing, gas in (await session.execute(stmt)).all():
        ingreso = Decimal(ing or 0)
        gasto = Decimal(gas or 0)
        meses.append(
            MesItem(
                mes=etiqueta,
                id_moneda=id_moneda,
                simbolo=simbolo,
                ingresos=ingreso,
                gastos=gasto,
                balance=ingreso - gasto,
            )
        )
    return ReporteMensual(fecha_desde=desde, fecha_hasta=hasta, meses=meses)


# --------------------------------------------------------------------------- #
# Desglose por categoría
# --------------------------------------------------------------------------- #
async def por_categoria(
    session: AsyncSession,
    id_usuario: int,
    desde: date | None = None,
    hasta: date | None = None,
    tipo: TipoCategoria = TipoCategoria.gasto,
) -> ReporteCategorias:
    """Totales por categoría (y su porcentaje) para ingresos o gastos."""
    fecha_ef = func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)
    total_col = func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0)

    stmt = (
        select(Categoria.id_categoria, Categoria.nombre, total_col.label("total"))
        .select_from(DetalleTransaccion)
        .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
        .join(Categoria, Categoria.id_categoria == Transaccion.id_categoria)
        .where(
            Transaccion.id_usuario == id_usuario,
            Categoria.tipo == tipo,
            Transaccion.estado != EstadoTransaccion.cancelado,
        )
        .group_by(Categoria.id_categoria, Categoria.nombre)
        .order_by(total_col.desc())
    )
    stmt = _rango(stmt, fecha_ef, desde, hasta)

    filas = (await session.execute(stmt)).all()
    gran_total = sum((Decimal(t or 0) for _, _, t in filas), CERO)
    categorias = [
        CategoriaItem(
            id_categoria=id_cat,
            nombre=nombre,
            total=Decimal(total or 0),
            porcentaje=float((Decimal(total or 0) / gran_total * 100) if gran_total else 0),
        )
        for id_cat, nombre, total in filas
    ]
    return ReporteCategorias(tipo=tipo.value, total=gran_total, categorias=categorias)


# --------------------------------------------------------------------------- #
# Saldos por cuenta y moneda
# --------------------------------------------------------------------------- #
async def saldos(session: AsyncSession, id_usuario: int) -> ReporteSaldos:
    """Saldo actual de cada cuenta y total consolidado de las cuentas activas."""
    stmt = (
        select(Cuenta, Moneda)
        .join(Moneda, Moneda.id_moneda == Cuenta.id_moneda)
        .where(Cuenta.id_usuario == id_usuario)
        .order_by(Cuenta.id_cuenta)
    )
    cuentas: list[CuentaSaldo] = []
    totales: dict[int, TotalMoneda] = {}
    for cuenta, moneda in (await session.execute(stmt)).all():
        saldo = Decimal(cuenta.saldo_actual or 0)
        cuentas.append(
            CuentaSaldo(
                id_cuenta=cuenta.id_cuenta,
                nombre=cuenta.nombre,
                tipo_cuenta=cuenta.tipo_cuenta.value,
                activa=bool(cuenta.activa),
                id_moneda=moneda.id_moneda,
                simbolo=moneda.simbolo,
                saldo_actual=saldo,
            )
        )
        if cuenta.activa:
            acumulado = totales.get(moneda.id_moneda)
            if acumulado is None:
                totales[moneda.id_moneda] = TotalMoneda(
                    id_moneda=moneda.id_moneda,
                    nombre=moneda.nombre,
                    simbolo=moneda.simbolo,
                    total=saldo,
                )
            else:
                acumulado.total += saldo
    return ReporteSaldos(cuentas=cuentas, totales_por_moneda=list(totales.values()))


# --------------------------------------------------------------------------- #
# Consumo por tarjeta de crédito
# --------------------------------------------------------------------------- #
async def tarjetas(
    session: AsyncSession,
    id_usuario: int,
    desde: date | None = None,
    hasta: date | None = None,
) -> ReporteTarjetas:
    """Consumo y pagos del período por cada tarjeta, con deuda y disponible."""
    tipo_gasto = await session.scalar(
        select(TipoMovimiento).where(TipoMovimiento.nombre == TipoCategoria.gasto.value)
    )
    fecha_ef = func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)

    consumos: dict[int, Decimal] = {}
    if tipo_gasto is not None:
        stmt_consumo = (
            select(
                DetalleTransaccion.id_cuenta,
                func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0),
            )
            .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
            .where(
                Transaccion.id_usuario == id_usuario,
                Transaccion.estado != EstadoTransaccion.cancelado,
                Transaccion.id_tipo_movimiento == tipo_gasto.id_tipo_movimiento,
            )
            .group_by(DetalleTransaccion.id_cuenta)
        )
        stmt_consumo = _rango(stmt_consumo, fecha_ef, desde, hasta)
        consumos = {
            fila[0]: Decimal(fila[1] or 0)
            for fila in (await session.execute(stmt_consumo)).all()
        }

    stmt_pagos = (
        select(
            DetalleTransaccion.id_cuenta,
            func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0),
        )
        .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
        .where(
            Transaccion.id_usuario == id_usuario,
            DetalleTransaccion.rol == RolDetalle.destino,
        )
        .group_by(DetalleTransaccion.id_cuenta)
    )
    stmt_pagos = _rango(stmt_pagos, fecha_ef, desde, hasta)
    pagos = {
        fila[0]: Decimal(fila[1] or 0)
        for fila in (await session.execute(stmt_pagos)).all()
    }

    stmt = (
        select(Cuenta, CuentaCredito, Moneda)
        .join(CuentaCredito, CuentaCredito.id_cuenta == Cuenta.id_cuenta)
        .join(Moneda, Moneda.id_moneda == Cuenta.id_moneda)
        .where(
            Cuenta.id_usuario == id_usuario,
            Cuenta.tipo_cuenta == TipoCuenta.credito,
        )
        .order_by(Cuenta.id_cuenta)
    )

    items: list[TarjetaItem] = []
    for cuenta, credito, moneda in (await session.execute(stmt)).all():
        saldo = Decimal(cuenta.saldo_actual or 0)
        deuda = -saldo if saldo < CERO else CERO
        limite = Decimal(credito.limite_credito or 0)
        items.append(
            TarjetaItem(
                id_cuenta=cuenta.id_cuenta,
                nombre=cuenta.nombre,
                simbolo=moneda.simbolo,
                limite_credito=limite,
                saldo_actual=saldo,
                deuda=deuda,
                disponible=limite - deuda,
                consumo_periodo=consumos.get(cuenta.id_cuenta, CERO),
                pagos_periodo=pagos.get(cuenta.id_cuenta, CERO),
                dia_corte=credito.dia_corte,
                dia_pago_limite=credito.dia_pago_limite,
            )
        )
    return ReporteTarjetas(fecha_desde=desde, fecha_hasta=hasta, tarjetas=items)
