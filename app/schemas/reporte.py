"""Esquemas Pydantic v2 para el módulo de Reportes."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, Field


class MonedaResumen(BaseModel):
    """Ingresos, gastos y balance de una moneda en el período."""

    id_moneda: int
    nombre: str
    simbolo: str
    ingresos: Decimal
    gastos: Decimal
    balance: Decimal


class ResumenReporte(BaseModel):
    """Reporte de ingresos vs gastos agrupado por moneda."""

    fecha_desde: Optional[date] = None
    fecha_hasta: Optional[date] = None
    monedas: list[MonedaResumen] = Field(default_factory=list)


class MesItem(BaseModel):
    """Ingresos y gastos de un mes en una moneda."""

    mes: str = Field(..., description="Formato AAAA-MM", examples=["2026-10"])
    id_moneda: int
    simbolo: str
    ingresos: Decimal
    gastos: Decimal
    balance: Decimal


class ReporteMensual(BaseModel):
    """Serie mensual de ingresos vs gastos agrupada por moneda."""

    fecha_desde: Optional[date] = None
    fecha_hasta: Optional[date] = None
    meses: list[MesItem] = Field(default_factory=list)


class CategoriaItem(BaseModel):
    """Total movido por una categoría."""

    id_categoria: int
    nombre: str
    total: Decimal
    porcentaje: float


class ReporteCategorias(BaseModel):
    """Desglose de movimientos agrupado por categoría."""

    tipo: str
    total: Decimal
    categorias: list[CategoriaItem] = Field(default_factory=list)


class CuentaSaldo(BaseModel):
    """Saldo actual de una cuenta."""

    id_cuenta: int
    nombre: str
    tipo_cuenta: str
    activa: bool
    id_moneda: int
    simbolo: str
    saldo_actual: Decimal


class TotalMoneda(BaseModel):
    """Total consolidado de una moneda."""

    id_moneda: int
    nombre: str
    simbolo: str
    total: Decimal


class ReporteSaldos(BaseModel):
    """Saldos por cuenta y totales por moneda."""

    cuentas: list[CuentaSaldo] = Field(default_factory=list)
    totales_por_moneda: list[TotalMoneda] = Field(default_factory=list)


class TarjetaItem(BaseModel):
    """Situación y consumo de una tarjeta de crédito."""

    id_cuenta: int
    nombre: str
    simbolo: str
    limite_credito: Decimal
    saldo_actual: Decimal
    deuda: Decimal
    disponible: Decimal
    consumo_periodo: Decimal
    pagos_periodo: Decimal
    dia_corte: int
    dia_pago_limite: int


class ReporteTarjetas(BaseModel):
    """Consumo por tarjeta de crédito en el período."""

    fecha_desde: Optional[date] = None
    fecha_hasta: Optional[date] = None
    tarjetas: list[TarjetaItem] = Field(default_factory=list)
