"""Esquemas Pydantic v2 para el módulo de Reportes."""

from __future__ import annotations

from datetime import date, datetime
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


class LocalItem(BaseModel):
    """Total gastado en un local/proveedor."""

    id_local: int
    nombre: str
    simbolo: str
    total: Decimal
    limite_gasto: Optional[Decimal] = None


class ReportePorLocal(BaseModel):
    """Gasto total por local/proveedor hasta una fecha (sin fecha_desde: acumulado histórico)."""

    fecha_desde: Optional[date] = None
    fecha_hasta: Optional[date] = None
    locales: list[LocalItem] = Field(default_factory=list)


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


# --------------------------------------------------------------------------- #
# Reportes de decisión (KPIs, acumulado, jerarquía de categorías, insights)
# --------------------------------------------------------------------------- #
class Variacion(BaseModel):
    """Diferencia absoluta y porcentual contra el período anterior."""

    diferencia: Decimal
    porcentaje: Optional[float] = Field(
        default=None, description="None si el período anterior es 0 (no hay base de comparación)"
    )


class KpiPeriodo(BaseModel):
    """Métricas de un período en una moneda."""

    desde: date
    hasta: date
    dias: int = Field(..., description="Días del período (completo)")
    dias_transcurridos: int = Field(..., description="Días ya vividos (hasta hoy si el rango llega al futuro)")
    ingresos: Decimal
    gastos: Decimal
    balance: Decimal
    tasa_ahorro: Optional[float] = Field(default=None, description="balance / ingresos (None sin ingresos)")
    gasto_promedio_diario: Decimal


class VariacionesKpi(BaseModel):
    ingresos: Variacion
    gastos: Variacion
    balance: Variacion


class ProyeccionGasto(BaseModel):
    """Proyección de gasto a fin del mes en curso según el ritmo diario actual."""

    mes: str = Field(..., examples=["2026-10"])
    dias_transcurridos: int
    dias_mes: int
    gasto_actual: Decimal
    ingresos_mes: Decimal
    promedio_diario: Decimal
    proyeccion: Decimal


class ReporteKpis(BaseModel):
    id_moneda: int
    simbolo: str
    actual: KpiPeriodo
    anterior: Optional[KpiPeriodo] = None
    variaciones: Optional[VariacionesKpi] = None
    proyeccion: Optional[ProyeccionGasto] = None


class PuntoAcumulado(BaseModel):
    fecha: date
    acumulado: Decimal


class ReporteAcumulado(BaseModel):
    """Gasto acumulado día a día del período y del período anterior."""

    id_moneda: int
    simbolo: str
    desde: date
    hasta: date
    actual: list[PuntoAcumulado] = Field(default_factory=list)
    anterior: Optional[list[PuntoAcumulado]] = None
    anterior_desde: Optional[date] = None
    anterior_hasta: Optional[date] = None


class CategoriaNodo(BaseModel):
    """Categoría con su total, peso y variación; las padre traen sus hijas."""

    id_categoria: int = Field(..., description="0 = movimientos sin categoría")
    nombre: str
    total: Decimal
    porcentaje: float
    anterior: Optional[Decimal] = None
    variacion: Optional[Variacion] = None
    directo: bool = Field(default=False, description="True en la fila que agrupa lo cargado directo a la categoría padre")
    hijas: list["CategoriaNodo"] = Field(default_factory=list)


class ReporteCategoriasJerarquia(BaseModel):
    tipo: str
    id_moneda: int
    simbolo: str
    total: Decimal
    total_anterior: Optional[Decimal] = None
    categorias: list[CategoriaNodo] = Field(default_factory=list)


class MovimientoCategoria(BaseModel):
    id_transaccion: int
    fecha: Optional[datetime] = None
    descripcion: Optional[str] = None
    cuenta: str
    monto: Decimal
    estado: Optional[str] = None


class ReporteMovimientosCategoria(BaseModel):
    id_categoria: int
    nombre: str
    simbolo: str
    total: Decimal
    movimientos: list[MovimientoCategoria] = Field(default_factory=list)
    truncado: bool = False


class InsightItem(BaseModel):
    etiqueta: str
    valor: Optional[Decimal] = None
    porcentaje: Optional[float] = None
    nota: Optional[str] = None


class InsightAccion(BaseModel):
    etiqueta: str
    vista: str = Field(..., description="Pantalla de destino (movimientos, recurrentes, tarjetas, ...)")
    params: dict[str, str] = Field(default_factory=dict)


class Insight(BaseModel):
    id: str
    tipo: str
    severidad: str = Field(..., description="alta | media | info")
    impacto: float = Field(..., description="Puntaje para ordenar (mayor = más relevante)")
    titulo: str
    texto: str
    items: list[InsightItem] = Field(default_factory=list)
    accion: Optional[InsightAccion] = None


class ReporteInsights(BaseModel):
    id_moneda: int
    simbolo: str
    desde: date
    hasta: date
    insights: list[Insight] = Field(default_factory=list)
