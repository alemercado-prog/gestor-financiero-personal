"""Lógica de negocio del módulo de Reportes."""

from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Categoria,
    Cuenta,
    CuentaCredito,
    DetalleTransaccion,
    Local,
    Moneda,
    TipoMovimiento,
    Transaccion,
)
from app.models.enums import EstadoTransaccion, RolDetalle, TipoCategoria, TipoCuenta
from app.schemas.reporte import (
    CategoriaItem,
    CategoriaNodo,
    CuentaSaldo,
    Insight,
    InsightAccion,
    InsightItem,
    KpiPeriodo,
    LocalItem,
    MesItem,
    MonedaResumen,
    MovimientoCategoria,
    ProyeccionGasto,
    PuntoAcumulado,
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
    TarjetaItem,
    TotalMoneda,
    Variacion,
    VariacionesKpi,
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
    id_moneda: int | None = None,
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
    if id_moneda is not None:
        stmt = stmt.where(Moneda.id_moneda == id_moneda)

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
# Gasto total por local/proveedor
# --------------------------------------------------------------------------- #
async def por_local(
    session: AsyncSession,
    id_usuario: int,
    desde: date | None = None,
    hasta: date | None = None,
) -> ReportePorLocal:
    """Total gastado por local/proveedor, con filtro por fecha (típicamente 'hasta').

    Incluye solo gastos (factor -1), excluye transacciones canceladas y no
    mezcla monedas: cada local se agrupa también por la moneda de la cuenta
    con la que se pagó.
    """
    fecha_ef = func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)
    total_col = func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0)

    stmt = (
        select(
            Local.id_local, Local.nombre, Local.limite_gasto, Moneda.simbolo, total_col.label("total")
        )
        .select_from(DetalleTransaccion)
        .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
        .join(TipoMovimiento, TipoMovimiento.id_tipo_movimiento == Transaccion.id_tipo_movimiento)
        .join(Local, Local.id_local == Transaccion.id_local)
        .join(Cuenta, Cuenta.id_cuenta == DetalleTransaccion.id_cuenta)
        .join(Moneda, Moneda.id_moneda == Cuenta.id_moneda)
        .where(
            Transaccion.id_usuario == id_usuario,
            TipoMovimiento.factor_multiplicador == -1,
            Transaccion.estado != EstadoTransaccion.cancelado,
        )
        .group_by(Local.id_local, Local.nombre, Local.limite_gasto, Moneda.simbolo)
        .order_by(total_col.desc())
    )
    stmt = _rango(stmt, fecha_ef, desde, hasta)

    filas = (await session.execute(stmt)).all()
    locales = [
        LocalItem(
            id_local=id_local,
            nombre=nombre,
            simbolo=simbolo,
            total=Decimal(total or 0),
            limite_gasto=Decimal(limite) if limite is not None else None,
        )
        for id_local, nombre, limite, simbolo, total in filas
    ]
    return ReportePorLocal(fecha_desde=desde, fecha_hasta=hasta, locales=locales)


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


# =========================================================================== #
# Reportes de decisión: KPIs, acumulado, jerarquía de categorías e insights
# Todos miden el dinero realmente movido (``Detalle_Transaccion``) de una sola
# moneda, sin transferencias ni transacciones canceladas: así los totales del
# resumen, del acumulado, del desglose y de los insights coinciden entre sí.
# =========================================================================== #
UMBRAL_SUBIDA_PCT = 20.0  # una categoría "subió" si crece más de este %...
RELEVANCIA_SUBIDA = Decimal("0.03")  # ...y el aumento pesa al menos este % del gasto total
UMBRAL_USO_TARJETA = 80.0
DIAS_VENCIMIENTO = 7
UMBRAL_AHORRO = 0.10
LIMITE_MOVIMIENTOS = 500


class ReporteError(ValueError):
    """Error de parámetros o de datos en un reporte."""


class MonedaNoEncontradaError(ReporteError):
    """La moneda indicada no existe."""


class RangoInvalidoError(ReporteError):
    """La fecha inicial es posterior a la final."""


class CategoriaNoEncontradaError(ReporteError):
    """La categoría no existe o no pertenece al usuario."""


def _fecha_efectiva():
    return func.coalesce(Transaccion.fecha_movimiento, Transaccion.fecha_creacion)


def periodo_anterior(desde: date, hasta: date) -> tuple[date, date]:
    """Período de igual largo que termina justo antes de que empiece el elegido."""
    dias = (hasta - desde).days + 1
    fin = desde - timedelta(days=1)
    return fin - timedelta(days=dias - 1), fin


def _detalles_stmt(
    columnas,
    id_usuario: int,
    id_moneda: int,
    desde: date,
    hasta: date,
    factor: int | None = None,
):
    """Consulta base sobre los pagos reales de una moneda en el rango (aislada por usuario)."""
    filtro_factor = (
        TipoMovimiento.factor_multiplicador != 0
        if factor is None
        else TipoMovimiento.factor_multiplicador == factor
    )
    stmt = (
        select(*columnas)
        .select_from(DetalleTransaccion)
        .join(Transaccion, Transaccion.id_transaccion == DetalleTransaccion.id_transaccion)
        .join(TipoMovimiento, TipoMovimiento.id_tipo_movimiento == Transaccion.id_tipo_movimiento)
        .join(Cuenta, Cuenta.id_cuenta == DetalleTransaccion.id_cuenta)
        .where(
            Transaccion.id_usuario == id_usuario,
            Cuenta.id_usuario == id_usuario,
            Cuenta.id_moneda == id_moneda,
            Transaccion.estado != EstadoTransaccion.cancelado,
            filtro_factor,
        )
    )
    return _rango(stmt, _fecha_efectiva(), desde, hasta)


async def _moneda(session: AsyncSession, id_moneda: int) -> Moneda:
    moneda = await session.get(Moneda, id_moneda)
    if moneda is None:
        raise MonedaNoEncontradaError(f"La moneda {id_moneda} no existe.")
    return moneda


def _validar_rango(desde: date, hasta: date) -> None:
    if desde > hasta:
        raise RangoInvalidoError("La fecha inicial no puede ser posterior a la final.")


async def _totales(
    session: AsyncSession, id_usuario: int, id_moneda: int, desde: date, hasta: date
) -> tuple[Decimal, Decimal]:
    monto = DetalleTransaccion.monto_parcial
    ingresos = func.coalesce(func.sum(case((TipoMovimiento.factor_multiplicador == 1, monto), else_=0)), 0)
    gastos = func.coalesce(func.sum(case((TipoMovimiento.factor_multiplicador == -1, monto), else_=0)), 0)
    fila = (
        await session.execute(_detalles_stmt([ingresos, gastos], id_usuario, id_moneda, desde, hasta))
    ).one()
    return Decimal(fila[0] or 0), Decimal(fila[1] or 0)


def _variacion(actual: Decimal, anterior: Decimal) -> Variacion:
    diferencia = actual - anterior
    porcentaje = float(diferencia / abs(anterior) * 100) if anterior != 0 else None
    return Variacion(diferencia=diferencia, porcentaje=porcentaje)


def _centavos(valor: Decimal) -> Decimal:
    return valor.quantize(Decimal("0.01"))


def _kpi_periodo(desde: date, hasta: date, ingresos: Decimal, gastos: Decimal, hoy: date) -> KpiPeriodo:
    dias = (hasta - desde).days + 1
    transcurridos = dias if hasta <= hoy else max(0, min(dias, (hoy - desde).days + 1))
    balance = ingresos - gastos
    return KpiPeriodo(
        desde=desde,
        hasta=hasta,
        dias=dias,
        dias_transcurridos=transcurridos,
        ingresos=ingresos,
        gastos=gastos,
        balance=balance,
        tasa_ahorro=float(balance / ingresos) if ingresos > 0 else None,
        gasto_promedio_diario=_centavos(gastos / transcurridos) if transcurridos else CERO,
    )


# --------------------------------------------------------------------------- #
# KPIs con comparación y proyección
# --------------------------------------------------------------------------- #
async def kpis(
    session: AsyncSession,
    id_usuario: int,
    desde: date,
    hasta: date,
    id_moneda: int,
    comparar: bool = True,
    hoy: date | None = None,
) -> ReporteKpis:
    """Ingresos, gastos, balance, ahorro y gasto diario del período (y del anterior)."""
    _validar_rango(desde, hasta)
    moneda = await _moneda(session, id_moneda)
    hoy = hoy or date.today()

    ing, gas = await _totales(session, id_usuario, id_moneda, desde, hasta)
    actual = _kpi_periodo(desde, hasta, ing, gas, hoy)

    anterior = variaciones = None
    if comparar:
        a_desde, a_hasta = periodo_anterior(desde, hasta)
        a_ing, a_gas = await _totales(session, id_usuario, id_moneda, a_desde, a_hasta)
        anterior = _kpi_periodo(a_desde, a_hasta, a_ing, a_gas, hoy)
        variaciones = VariacionesKpi(
            ingresos=_variacion(actual.ingresos, anterior.ingresos),
            gastos=_variacion(actual.gastos, anterior.gastos),
            balance=_variacion(actual.balance, anterior.balance),
        )

    # Proyección: solo si el rango incluye hoy (el mes en curso está en juego).
    proyeccion = None
    if desde <= hoy <= hasta:
        inicio_mes = hoy.replace(day=1)
        dias_mes = calendar.monthrange(hoy.year, hoy.month)[1]
        m_ing, m_gas = await _totales(session, id_usuario, id_moneda, inicio_mes, hoy)
        promedio = m_gas / hoy.day
        proyeccion = ProyeccionGasto(
            mes=hoy.strftime("%Y-%m"),
            dias_transcurridos=hoy.day,
            dias_mes=dias_mes,
            gasto_actual=m_gas,
            ingresos_mes=m_ing,
            promedio_diario=_centavos(promedio),
            proyeccion=_centavos(promedio * dias_mes),
        )

    return ReporteKpis(
        id_moneda=moneda.id_moneda,
        simbolo=moneda.simbolo,
        actual=actual,
        anterior=anterior,
        variaciones=variaciones,
        proyeccion=proyeccion,
    )


# --------------------------------------------------------------------------- #
# Gasto acumulado día a día
# --------------------------------------------------------------------------- #
async def _gasto_por_dia(
    session: AsyncSession, id_usuario: int, id_moneda: int, desde: date, hasta: date
) -> dict[date, Decimal]:
    dia = func.date(_fecha_efectiva())
    stmt = (
        _detalles_stmt(
            [dia.label("dia"), func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0)],
            id_usuario, id_moneda, desde, hasta, factor=-1,
        )
        .group_by(dia)
        .order_by(dia)
    )
    return {fila[0]: Decimal(fila[1] or 0) for fila in (await session.execute(stmt)).all()}


def _acumular(por_dia: dict[date, Decimal], desde: date, hasta: date) -> list[PuntoAcumulado]:
    puntos: list[PuntoAcumulado] = []
    corrido = CERO
    dia = desde
    while dia <= hasta:
        corrido += por_dia.get(dia, CERO)
        puntos.append(PuntoAcumulado(fecha=dia, acumulado=corrido))
        dia += timedelta(days=1)
    return puntos


async def acumulado(
    session: AsyncSession,
    id_usuario: int,
    desde: date,
    hasta: date,
    id_moneda: int,
    comparar: bool = True,
    hoy: date | None = None,
) -> ReporteAcumulado:
    """Gasto acumulado por día del período contra el del período anterior."""
    _validar_rango(desde, hasta)
    moneda = await _moneda(session, id_moneda)
    hoy = hoy or date.today()

    corte = min(hasta, hoy)  # no se dibuja el futuro
    actual: list[PuntoAcumulado] = []
    if corte >= desde:
        actual = _acumular(await _gasto_por_dia(session, id_usuario, id_moneda, desde, corte), desde, corte)

    anterior = a_desde = a_hasta = None
    if comparar:
        a_desde, a_hasta = periodo_anterior(desde, hasta)
        anterior = _acumular(await _gasto_por_dia(session, id_usuario, id_moneda, a_desde, a_hasta), a_desde, a_hasta)
    return ReporteAcumulado(
        id_moneda=moneda.id_moneda, simbolo=moneda.simbolo, desde=desde, hasta=hasta,
        actual=actual, anterior=anterior, anterior_desde=a_desde, anterior_hasta=a_hasta,
    )


# --------------------------------------------------------------------------- #
# Jerarquía de categorías con variación
# --------------------------------------------------------------------------- #
async def _arbol_categorias(session: AsyncSession, id_usuario: int) -> dict[int, tuple[str, int | None]]:
    filas = await session.execute(
        select(Categoria.id_categoria, Categoria.nombre, Categoria.id_categoria_padre).where(
            Categoria.id_usuario == id_usuario
        )
    )
    return {i: (nombre, padre) for i, nombre, padre in filas.all()}


async def _total_por_categoria(
    session: AsyncSession, id_usuario: int, id_moneda: int, desde: date, hasta: date, factor: int
) -> dict[int, Decimal]:
    cat = func.coalesce(Transaccion.id_categoria, 0)
    stmt = _detalles_stmt(
        [cat.label("cat"), func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0)],
        id_usuario, id_moneda, desde, hasta, factor=factor,
    ).group_by(cat)
    return {fila[0]: Decimal(fila[1] or 0) for fila in (await session.execute(stmt)).all()}


def _enrollar(
    totales: dict[int, Decimal], arbol: dict[int, tuple[str, int | None]]
) -> tuple[dict[int, Decimal], dict[int, dict[int, Decimal]]]:
    """Suma cada categoría a su raíz y, un nivel más abajo, a la subcategoría que la contiene."""
    raices: dict[int, Decimal] = defaultdict(lambda: CERO)
    hijas: dict[int, dict[int, Decimal]] = defaultdict(lambda: defaultdict(lambda: CERO))
    for id_cat, valor in totales.items():
        cadena = [id_cat] if id_cat in arbol else [0]
        while cadena[-1] in arbol and arbol[cadena[-1]][1] in arbol and len(cadena) < 20:
            cadena.append(arbol[cadena[-1]][1])
        raiz = cadena[-1]
        raices[raiz] += valor
        # Lo cargado directo a la raíz (sin subcategoría) queda con el id de la propia raíz.
        hijas[raiz][cadena[-2] if len(cadena) >= 2 else raiz] += valor
    return raices, hijas


async def categorias_jerarquia(
    session: AsyncSession,
    id_usuario: int,
    desde: date,
    hasta: date,
    id_moneda: int,
    tipo: TipoCategoria = TipoCategoria.gasto,
    comparar: bool = True,
) -> ReporteCategoriasJerarquia:
    """Categorías padre (con el total de sus hijas), sus subcategorías y variación vs. el período anterior."""
    _validar_rango(desde, hasta)
    moneda = await _moneda(session, id_moneda)
    factor = 1 if tipo == TipoCategoria.ingreso else -1
    arbol = await _arbol_categorias(session, id_usuario)

    actual = await _total_por_categoria(session, id_usuario, id_moneda, desde, hasta, factor)
    raices, hijas = _enrollar(actual, arbol)
    total = sum(raices.values(), CERO)

    ant_raices: dict[int, Decimal] = {}
    ant_hijas: dict[int, dict[int, Decimal]] = {}
    total_ant = None
    if comparar:
        a_desde, a_hasta = periodo_anterior(desde, hasta)
        ant = await _total_por_categoria(session, id_usuario, id_moneda, a_desde, a_hasta, factor)
        ant_raices, ant_hijas = _enrollar(ant, arbol)
        total_ant = sum(ant_raices.values(), CERO)

    def pct(valor: Decimal) -> float:
        return float(valor / total * 100) if total else 0.0

    def nombre_de(i: int) -> str:
        return arbol[i][0] if i in arbol else "Sin categoría"

    nodos: list[CategoriaNodo] = []
    for raiz, valor in sorted(raices.items(), key=lambda kv: kv[1], reverse=True):
        if valor <= 0:
            continue
        sub = hijas[raiz]
        lista_hijas: list[CategoriaNodo] = []
        # Una raíz sin subcategorías usadas no repite su propio detalle.
        if not (len(sub) == 1 and raiz in sub):
            for h, v in sorted(sub.items(), key=lambda kv: kv[1], reverse=True):
                anterior_h = ant_hijas.get(raiz, {}).get(h, CERO) if comparar else None
                lista_hijas.append(
                    CategoriaNodo(
                        id_categoria=h,
                        nombre=nombre_de(h) if h != raiz else f"{nombre_de(raiz)} (directo)",
                        total=v,
                        porcentaje=pct(v),
                        anterior=anterior_h,
                        variacion=_variacion(v, anterior_h) if comparar else None,
                        directo=h == raiz,
                    )
                )
        anterior_r = ant_raices.get(raiz, CERO) if comparar else None
        nodos.append(
            CategoriaNodo(
                id_categoria=raiz,
                nombre=nombre_de(raiz),
                total=valor,
                porcentaje=pct(valor),
                anterior=anterior_r,
                variacion=_variacion(valor, anterior_r) if comparar else None,
                hijas=lista_hijas,
            )
        )
    return ReporteCategoriasJerarquia(
        tipo=tipo.value, id_moneda=moneda.id_moneda, simbolo=moneda.simbolo,
        total=total, total_anterior=total_ant, categorias=nodos,
    )


# --------------------------------------------------------------------------- #
# Movimientos de una categoría
# --------------------------------------------------------------------------- #
def _descendientes(arbol: dict[int, tuple[str, int | None]], raiz: int) -> list[int]:
    ids = [raiz]
    pendientes = [raiz]
    while pendientes:
        actual = pendientes.pop()
        for i, (_, padre) in arbol.items():
            if padre == actual and i not in ids:
                ids.append(i)
                pendientes.append(i)
    return ids


async def movimientos_categoria(
    session: AsyncSession,
    id_usuario: int,
    id_categoria: int,
    desde: date,
    hasta: date,
    id_moneda: int,
    tipo: TipoCategoria = TipoCategoria.gasto,
    incluir_subcategorias: bool = True,
) -> ReporteMovimientosCategoria:
    """Pagos de una categoría (y sus subcategorías) en el rango; 0 = sin categoría."""
    _validar_rango(desde, hasta)
    moneda = await _moneda(session, id_moneda)
    arbol = await _arbol_categorias(session, id_usuario)
    if id_categoria != 0 and id_categoria not in arbol:
        raise CategoriaNoEncontradaError(f"La categoría {id_categoria} no existe.")
    factor = 1 if tipo == TipoCategoria.ingreso else -1

    if id_categoria == 0:
        condicion = Transaccion.id_categoria.is_(None)
        nombre = "Sin categoría"
    else:
        ids = _descendientes(arbol, id_categoria) if incluir_subcategorias else [id_categoria]
        condicion = Transaccion.id_categoria.in_(ids)
        nombre = arbol[id_categoria][0]

    monto = DetalleTransaccion.monto_parcial
    total = await session.scalar(
        _detalles_stmt([func.coalesce(func.sum(monto), 0)], id_usuario, id_moneda, desde, hasta, factor).where(condicion)
    )
    fecha = _fecha_efectiva()
    stmt = (
        _detalles_stmt(
            [Transaccion.id_transaccion, fecha.label("fecha"), Transaccion.descripcion, Cuenta.nombre, monto, Transaccion.estado],
            id_usuario, id_moneda, desde, hasta, factor,
        )
        .where(condicion)
        .order_by(fecha.desc(), Transaccion.id_transaccion.desc())
        .limit(LIMITE_MOVIMIENTOS + 1)
    )
    filas = (await session.execute(stmt)).all()
    return ReporteMovimientosCategoria(
        id_categoria=id_categoria,
        nombre=nombre,
        simbolo=moneda.simbolo,
        total=Decimal(total or 0),
        truncado=len(filas) > LIMITE_MOVIMIENTOS,
        movimientos=[
            MovimientoCategoria(
                id_transaccion=f[0], fecha=f[1], descripcion=f[2], cuenta=f[3],
                monto=Decimal(f[4] or 0), estado=f[5].value if f[5] is not None else None,
            )
            for f in filas[:LIMITE_MOVIMIENTOS]
        ],
    )


# --------------------------------------------------------------------------- #
# Insights automáticos (reglas, sin IA)
# --------------------------------------------------------------------------- #
def _fmt(valor: Decimal, simbolo: str) -> str:
    """Monto con miles con punto y coma decimal (es-PY): ₲ 1.234.567 / US$ 1.234,50."""
    valor = Decimal(valor)
    texto = f"{valor:,.0f}" if valor == valor.to_integral_value() else f"{valor:,.2f}"
    return f"{simbolo} {texto.replace(',', '_').replace('.', ',').replace('_', '.')}"


def _proxima(dia: int, desde: date) -> date:
    def en(anio: int, mes: int) -> date:
        anio += (mes - 1) // 12
        mes = (mes - 1) % 12 + 1
        return date(anio, mes, min(dia, calendar.monthrange(anio, mes)[1]))

    f = en(desde.year, desde.month)
    return f if f >= desde else en(desde.year, desde.month + 1)


async def insights(
    session: AsyncSession,
    id_usuario: int,
    desde: date,
    hasta: date,
    id_moneda: int,
    hoy: date | None = None,
) -> ReporteInsights:
    """Señales calculadas por reglas, ordenadas por impacto; solo las que aplican."""
    hoy = hoy or date.today()
    k = await kpis(session, id_usuario, desde, hasta, id_moneda, comparar=True, hoy=hoy)
    cats = await categorias_jerarquia(session, id_usuario, desde, hasta, id_moneda, TipoCategoria.gasto, True)
    simbolo = k.simbolo
    gastos, ingresos = k.actual.gastos, k.actual.ingresos
    rango = {"desde": desde.isoformat(), "hasta": hasta.isoformat()}
    lista: list[Insight] = []

    def mov(etiqueta: str, **extra: str) -> InsightAccion:
        return InsightAccion(etiqueta=etiqueta, vista="movimientos", params={**rango, **extra})

    # 1) Categorías que más subieron.
    if cats.total_anterior:
        subidas = [
            c for c in cats.categorias
            if c.variacion and c.variacion.porcentaje is not None
            and c.variacion.porcentaje > UMBRAL_SUBIDA_PCT
            and gastos > 0 and c.variacion.diferencia >= gastos * RELEVANCIA_SUBIDA
        ]
        subidas.sort(key=lambda c: c.variacion.diferencia, reverse=True)
        if subidas:
            aumento = sum((c.variacion.diferencia for c in subidas), CERO)
            lista.append(Insight(
                id="subidas", tipo="categorias_suben", severidad="alta",
                impacto=min(1.4, 0.5 + float(aumento / gastos)),
                titulo="Gastos que más subieron",
                texto=f"{subidas[0].nombre} subió {subidas[0].variacion.porcentaje:.0f}% contra el período anterior"
                      + (f" y otras {len(subidas) - 1} categorías también suben." if len(subidas) > 1 else "."),
                items=[InsightItem(etiqueta=c.nombre, valor=c.variacion.diferencia, porcentaje=c.variacion.porcentaje) for c in subidas[:5]],
                accion=mov(f"Ver {subidas[0].nombre}", categoria=str(subidas[0].id_categoria), sub="1"),
            ))

    # 2) Concentración: las 3 categorías con más gasto.
    if gastos > 0 and cats.categorias:
        top = cats.categorias[:3]
        peso = sum(c.porcentaje for c in top)
        lista.append(Insight(
            id="concentracion", tipo="concentracion", severidad="media" if peso >= 60 else "info",
            impacto=0.8 * peso / 100,
            titulo="Dónde se concentra tu gasto",
            texto=f"{len(top)} categorías explican el {peso:.0f}% de tus gastos ({_fmt(sum((c.total for c in top), CERO), simbolo)}).",
            items=[InsightItem(etiqueta=c.nombre, valor=c.total, porcentaje=c.porcentaje) for c in top],
            accion=mov(f"Ver {top[0].nombre}", categoria=str(top[0].id_categoria), sub="1"),
        ))

    # 3) Los 5 gastos individuales más grandes.
    suma = func.sum(DetalleTransaccion.monto_parcial)
    grandes = (await session.execute(
        _detalles_stmt([Transaccion.id_transaccion, Transaccion.descripcion, suma.label("m")], id_usuario, id_moneda, desde, hasta, factor=-1)
        .group_by(Transaccion.id_transaccion, Transaccion.descripcion)
        .order_by(suma.desc())
        .limit(5)
    )).all()
    if grandes:
        lista.append(Insight(
            id="grandes", tipo="gastos_grandes", severidad="info", impacto=0.4,
            titulo="Tus gastos más grandes",
            texto=f"El mayor fue {_fmt(Decimal(grandes[0][2]), simbolo)}" + (f" en «{grandes[0][1]}»." if grandes[0][1] else "."),
            items=[
                InsightItem(
                    etiqueta=g[1] or f"Movimiento #{g[0]}", valor=Decimal(g[2]),
                    porcentaje=float(Decimal(g[2]) / gastos * 100) if gastos else None,
                )
                for g in grandes
            ],
            accion=mov("Ver movimientos"),
        ))

    # 4) Peso de los gastos recurrentes sobre los ingresos.
    recurrentes = await session.scalar(
        _detalles_stmt([func.coalesce(func.sum(DetalleTransaccion.monto_parcial), 0)], id_usuario, id_moneda, desde, hasta, factor=-1)
        .where(Transaccion.es_recurrente.is_(True))
    )
    recurrentes = Decimal(recurrentes or 0)
    if recurrentes > 0 and ingresos > 0:
        ratio = float(recurrentes / ingresos * 100)
        lista.append(Insight(
            id="recurrentes", tipo="recurrentes", severidad="media" if ratio >= 30 else "info",
            impacto=min(1.2, ratio / 50),
            titulo="Peso de tus gastos recurrentes",
            texto=f"Los pagos recurrentes suman {_fmt(recurrentes, simbolo)}, el {ratio:.0f}% de tus ingresos.",
            items=[InsightItem(etiqueta="Gastos recurrentes", valor=recurrentes, porcentaje=ratio)],
            accion=InsightAccion(etiqueta="Revisar recurrentes", vista="recurrentes"),
        ))

    # 5) Tarjetas con uso alto o vencimiento próximo.
    filas = (await session.execute(
        select(Cuenta, CuentaCredito)
        .join(CuentaCredito, CuentaCredito.id_cuenta == Cuenta.id_cuenta)
        .where(
            Cuenta.id_usuario == id_usuario, Cuenta.id_moneda == id_moneda,
            Cuenta.tipo_cuenta == TipoCuenta.credito, Cuenta.activa.is_(True),
        )
    )).all()
    avisos: list[InsightItem] = []
    peor = 0.0
    for cuenta, credito in filas:
        saldo = Decimal(cuenta.saldo_actual or 0)
        deuda = -saldo if saldo < 0 else CERO
        limite = Decimal(credito.limite_credito or 0)
        uso = float(deuda / limite * 100) if limite > 0 else 0.0
        dias = (_proxima(credito.dia_pago_limite, hoy) - hoy).days
        notas = []
        if uso > UMBRAL_USO_TARJETA:
            notas.append(f"usa el {uso:.0f}% del límite")
            peor = max(peor, 1.2 if uso > 90 else 0.9)
        if deuda > 0 and dias <= DIAS_VENCIMIENTO:
            notas.append("vence hoy" if dias == 0 else "vence mañana" if dias == 1 else f"vence en {dias} días")
            peor = max(peor, 1.1)
        if notas:
            avisos.append(InsightItem(etiqueta=cuenta.nombre, valor=deuda, porcentaje=uso, nota=", ".join(notas)))
    if avisos:
        lista.append(Insight(
            id="tarjetas", tipo="tarjetas", severidad="alta", impacto=peor,
            titulo="Tarjetas que requieren atención",
            texto=f"{avisos[0].etiqueta} {avisos[0].nota}" + (f" y {len(avisos) - 1} más." if len(avisos) > 1 else "."),
            items=avisos, accion=InsightAccion(etiqueta="Ir a Tarjetas", vista="tarjetas"),
        ))

    # 6) Ahorro bajo o negativo y proyección que supera los ingresos.
    tasa = k.actual.tasa_ahorro
    if tasa is not None and tasa < UMBRAL_AHORRO:
        negativa = tasa < 0
        lista.append(Insight(
            id="ahorro", tipo="tasa_ahorro", severidad="alta" if negativa else "media",
            impacto=1.5 if negativa else 1.0,
            titulo="Gastas más de lo que ingresa" if negativa else "Tu tasa de ahorro es baja",
            texto=(f"Gastaste {_fmt(gastos - ingresos, simbolo)} más de lo que ingresó." if negativa
                   else f"Ahorras el {tasa * 100:.0f}% de tus ingresos; conviene apuntar a 10% o más."),
            items=[InsightItem(etiqueta="Tasa de ahorro", porcentaje=tasa * 100, valor=k.actual.balance)],
            accion=mov("Revisar gastos"),
        ))
    elif tasa is None and gastos > 0:
        lista.append(Insight(
            id="ahorro", tipo="tasa_ahorro", severidad="media", impacto=1.0,
            titulo="Sin ingresos en el período",
            texto=f"Registraste gastos por {_fmt(gastos, simbolo)} pero ningún ingreso.",
            accion=mov("Revisar movimientos"),
        ))
    p = k.proyeccion
    if p and p.gasto_actual > 0 and p.ingresos_mes > 0 and p.proyeccion > p.ingresos_mes:
        lista.append(Insight(
            id="proyeccion", tipo="proyeccion", severidad="alta", impacto=1.3,
            titulo="El mes cerraría en rojo",
            texto=f"Al ritmo actual gastarías {_fmt(p.proyeccion, simbolo)} este mes, más que tus ingresos ({_fmt(p.ingresos_mes, simbolo)}).",
            items=[
                InsightItem(etiqueta="Proyección de gasto", valor=p.proyeccion),
                InsightItem(etiqueta="Ingresos del mes", valor=p.ingresos_mes),
            ],
            accion=mov("Ver gastos del mes"),
        ))

    # 7) Intereses o mora pagados.
    con_pago = (
        select(DetalleTransaccion.id_transaccion)
        .join(Cuenta, Cuenta.id_cuenta == DetalleTransaccion.id_cuenta)
        .where(DetalleTransaccion.id_transaccion == Transaccion.id_transaccion, Cuenta.id_moneda == id_moneda)
        .exists()
    )
    intereses = await session.scalar(
        _rango(
            select(func.coalesce(func.sum(Transaccion.monto_interes), 0)).where(
                Transaccion.id_usuario == id_usuario,
                Transaccion.estado != EstadoTransaccion.cancelado,
                con_pago,
            ),
            _fecha_efectiva(), desde, hasta,
        )
    )
    intereses = Decimal(intereses or 0)
    if intereses > 0:
        lista.append(Insight(
            id="intereses", tipo="intereses", severidad="alta", impacto=1.3,
            titulo="Pagaste intereses por mora",
            texto=f"Los intereses del período suman {_fmt(intereses, simbolo)}: pagar a tiempo los evita.",
            items=[InsightItem(etiqueta="Intereses", valor=intereses)],
            accion=mov("Ver movimientos"),
        ))

    lista.sort(key=lambda i: i.impacto, reverse=True)
    return ReporteInsights(id_moneda=id_moneda, simbolo=simbolo, desde=desde, hasta=hasta, insights=lista)
