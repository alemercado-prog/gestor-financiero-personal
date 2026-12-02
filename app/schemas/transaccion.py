"""Esquemas Pydantic v2 para Transaccion y Detalle_Transaccion."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models.enums import EstadoTransaccion, RolDetalle, TipoCategoria
from app.schemas.categoria import TipoMovimientoOut


# --------------------------------------------------------------------------- #
# Detalle_Transaccion (pagos divididos / abonos)
# --------------------------------------------------------------------------- #
class DetalleTransaccionCreate(BaseModel):
    """Porción de una transacción que se salda desde una cuenta."""

    id_cuenta: int = Field(..., gt=0, examples=[1])
    monto_parcial: Decimal = Field(..., gt=0, max_digits=15, decimal_places=2, examples=[50000.00])
    fecha_pago: Optional[datetime] = Field(default=None, description="Por defecto, ahora")


class DetalleTransaccionOut(BaseModel):
    """Representación de un detalle de transacción."""

    model_config = ConfigDict(from_attributes=True)

    id_detalle: int
    id_transaccion: int
    id_cuenta: int
    monto_parcial: Decimal
    rol: Optional[RolDetalle] = None
    fecha_pago: Optional[datetime] = None


# --------------------------------------------------------------------------- #
# Transaccion
# --------------------------------------------------------------------------- #
class TransaccionCreate(BaseModel):
    """Datos para registrar una transacción y dividir su monto entre cuentas."""

    id_categoria: int = Field(..., gt=0, examples=[1])
    id_local: Optional[int] = Field(
        default=None, gt=0, description="Local/proveedor donde se hizo el gasto (opcional)"
    )
    id_tipo_movimiento: int = Field(..., gt=0, examples=[2])
    monto_total: Decimal = Field(..., gt=0, max_digits=15, decimal_places=2, examples=[150000.00])
    descripcion: Optional[str] = Field(default=None, max_length=255, examples=["Compra semanal"])
    fecha_movimiento: Optional[datetime] = None
    fecha_vencimiento: Optional[date] = None
    id_frecuencia: Optional[int] = Field(default=None, gt=0)
    es_recurrente: bool = False
    id_transaccion_padre: Optional[int] = Field(
        default=None, gt=0, description="Transacción original para cashback/reintegro"
    )
    detalles: list[DetalleTransaccionCreate] = Field(
        default_factory=list,
        description="Uno o varios pagos parciales. La suma no puede superar 'monto_total'.",
    )

    @model_validator(mode="after")
    def _validar(self) -> "TransaccionCreate":
        if self.es_recurrente and self.id_frecuencia is None:
            raise ValueError("Una transacción recurrente requiere 'id_frecuencia'.")
        if not self.es_recurrente and self.id_frecuencia is not None:
            raise ValueError("'id_frecuencia' solo aplica si 'es_recurrente' es true.")
        if self.detalles:
            suma = sum((d.monto_parcial for d in self.detalles), Decimal("0.00"))
            if suma > self.monto_total:
                raise ValueError(
                    "La suma de los 'monto_parcial' no puede superar 'monto_total'."
                )
        return self


class AbonoCreate(BaseModel):
    """Abono parcial de una transacción pendiente."""

    id_cuenta: int = Field(..., gt=0)
    monto_parcial: Decimal = Field(..., gt=0, max_digits=15, decimal_places=2, examples=[40000.00])
    monto_interes: Optional[Decimal] = Field(
        default=None,
        ge=0,
        max_digits=15,
        decimal_places=2,
        description="Recargo por mora; se acumula sin alterar 'monto_total'.",
    )
    fecha_pago: Optional[datetime] = None


class CategoriaResumen(BaseModel):
    """Datos mínimos de la categoría asociada."""

    model_config = ConfigDict(from_attributes=True)

    id_categoria: int
    nombre: str
    tipo: TipoCategoria


class LocalResumen(BaseModel):
    """Datos mínimos del local/proveedor asociado."""

    model_config = ConfigDict(from_attributes=True)

    id_local: int
    nombre: str


# --------------------------------------------------------------------------- #
# Transferencias entre cuentas propias / pago de tarjeta
# --------------------------------------------------------------------------- #
class TransferenciaCreate(BaseModel):
    """Transferencia de fondos entre dos cuentas propias."""

    id_cuenta_origen: int = Field(..., gt=0, description="Cuenta que se descuenta")
    id_cuenta_destino: int = Field(..., gt=0, description="Cuenta que se acredita")
    monto: Decimal = Field(..., gt=0, max_digits=15, decimal_places=2, examples=[100000.00])
    descripcion: Optional[str] = Field(default=None, max_length=255)
    fecha_movimiento: Optional[datetime] = None


class PagoTarjetaCreate(BaseModel):
    """Pago del saldo de una tarjeta de crédito desde una cuenta."""

    id_cuenta_origen: int = Field(..., gt=0, description="Cuenta desde la que se paga")
    monto: Decimal = Field(..., gt=0, max_digits=15, decimal_places=2, examples=[500000.00])
    descripcion: Optional[str] = Field(default=None, max_length=255)
    fecha_movimiento: Optional[datetime] = None


class TransaccionOut(BaseModel):
    """Transacción con su categoría, tipo de movimiento y detalles."""

    model_config = ConfigDict(from_attributes=True)

    id_transaccion: int
    id_usuario: int
    id_categoria: Optional[int] = None
    id_local: Optional[int] = None
    id_transaccion_padre: Optional[int] = None
    id_tipo_movimiento: int
    id_frecuencia: Optional[int] = None
    monto_total: Decimal
    monto_interes: Optional[Decimal] = None
    descripcion: Optional[str] = None
    fecha_movimiento: Optional[datetime] = None
    fecha_vencimiento: Optional[date] = None
    estado: Optional[EstadoTransaccion] = None
    es_recurrente: Optional[bool] = None
    fecha_creacion: Optional[datetime] = None
    tipo_movimiento: Optional[TipoMovimientoOut] = None
    categoria: Optional[CategoriaResumen] = None
    local: Optional[LocalResumen] = None
    detalles: list[DetalleTransaccionOut] = Field(default_factory=list)
    aviso_local: Optional[str] = Field(
        default=None,
        description="Aviso de que el gasto llegó al 90% o más del límite del local (solo al crear).",
    )


# --------------------------------------------------------------------------- #
# Edición de transacciones y transferencias
# --------------------------------------------------------------------------- #
class TransaccionUpdate(BaseModel):
    """Edición parcial: solo se aplican los campos enviados (``model_fields_set``).

    ``detalles`` reemplaza el conjunto completo de partes (atómico). Para borrar
    ``fecha_vencimiento`` o ``descripcion`` se envía el campo con ``null``.
    """

    id_categoria: Optional[int] = Field(default=None, gt=0)
    id_local: Optional[int] = Field(default=None, gt=0)
    quitar_local: bool = Field(default=False, description="Si es true, quita el local/proveedor asociado.")
    id_tipo_movimiento: Optional[int] = Field(default=None, gt=0)
    monto_total: Optional[Decimal] = Field(default=None, gt=0, max_digits=15, decimal_places=2)
    descripcion: Optional[str] = Field(default=None, max_length=255)
    fecha_movimiento: Optional[datetime] = None
    fecha_vencimiento: Optional[date] = None
    detalles: Optional[list[DetalleTransaccionCreate]] = Field(default=None, min_length=1)

    @model_validator(mode="after")
    def _algo_que_cambiar(self) -> "TransaccionUpdate":
        if not self.model_fields_set:
            raise ValueError("Envía al menos un campo para modificar.")
        for campo in ("id_categoria", "id_tipo_movimiento", "monto_total", "detalles"):
            if campo in self.model_fields_set and getattr(self, campo) is None:
                raise ValueError(f"'{campo}' no admite null.")
        return self


class TransferenciaUpdate(BaseModel):
    """Edición parcial de una transferencia o pago de tarjeta."""

    id_cuenta_origen: Optional[int] = Field(default=None, gt=0)
    id_cuenta_destino: Optional[int] = Field(default=None, gt=0)
    monto: Optional[Decimal] = Field(default=None, gt=0, max_digits=15, decimal_places=2)
    descripcion: Optional[str] = Field(default=None, max_length=255)
    fecha_movimiento: Optional[datetime] = None

    @model_validator(mode="after")
    def _algo_que_cambiar(self) -> "TransferenciaUpdate":
        if not self.model_fields_set:
            raise ValueError("Envía al menos un campo para modificar.")
        for campo in ("id_cuenta_origen", "id_cuenta_destino", "monto"):
            if campo in self.model_fields_set and getattr(self, campo) is None:
                raise ValueError(f"'{campo}' no admite null.")
        return self


class SaldoAfectado(BaseModel):
    """Saldo de una cuenta antes y después de la edición (solo las que cambiaron)."""

    id_cuenta: int
    nombre: str
    saldo_anterior: Decimal
    saldo_actual: Decimal


class TransaccionActualizadaOut(BaseModel):
    transaccion: TransaccionOut
    saldos: list[SaldoAfectado] = Field(default_factory=list)


class EdicionInfo(BaseModel):
    """Qué se puede editar hoy de una transacción/transferencia.

    ``campos`` usa los nombres de los payloads ``TransaccionUpdate`` /
    ``TransferenciaUpdate``. ``motivo`` es un texto listo para mostrar cuando hay
    campos bloqueados (None si se puede editar todo).
    """

    transaccion: TransaccionOut
    campos: list[str]
    motivo: Optional[str] = None
