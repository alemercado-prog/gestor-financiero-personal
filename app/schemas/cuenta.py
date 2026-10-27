"""Esquemas Pydantic v2 para Monedas, Cuentas y Cuenta_Credito."""

from __future__ import annotations

from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.enums import TipoCuenta


# --------------------------------------------------------------------------- #
# Moneda
# --------------------------------------------------------------------------- #
class MonedaBase(BaseModel):
    """Atributos comunes de una moneda."""

    nombre: str = Field(..., min_length=1, max_length=50, examples=["Guaraní"])
    simbolo: str = Field(..., min_length=1, max_length=5, examples=["₲"])

    @field_validator("nombre", "simbolo", mode="before")
    @classmethod
    def _limpiar_texto(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class MonedaCreate(MonedaBase):
    """Datos para crear una moneda."""


class MonedaOut(BaseModel):
    """Representación pública de una moneda."""

    model_config = ConfigDict(from_attributes=True)

    id_moneda: int
    nombre: str
    simbolo: str


# --------------------------------------------------------------------------- #
# Cuenta_Credito (subtipado 1:1)
# --------------------------------------------------------------------------- #
class CuentaCreditoCreate(BaseModel):
    """Datos específicos de una tarjeta de crédito."""

    limite_credito: Decimal = Field(
        ..., gt=0, max_digits=15, decimal_places=2, examples=[5000000.00]
    )
    dia_corte: int = Field(..., ge=1, le=31, examples=[15])
    dia_pago_limite: int = Field(..., ge=1, le=31, examples=[25])


class CuentaCreditoOut(BaseModel):
    """Detalle de una tarjeta de crédito."""

    model_config = ConfigDict(from_attributes=True)

    id_cuenta: int
    limite_credito: Decimal
    dia_corte: int
    dia_pago_limite: int


# --------------------------------------------------------------------------- #
# Cuenta
# --------------------------------------------------------------------------- #
class CuentaCreate(BaseModel):
    """Datos para crear una cuenta.

    Si ``tipo_cuenta`` es ``credito`` se exige el detalle ``cuenta_credito``
    (límite, día de corte y día de pago); en cualquier otro tipo se prohíbe.
    """

    id_moneda: int = Field(..., gt=0, examples=[1])
    nombre: str = Field(..., min_length=1, max_length=100, examples=["Visa Itaú"])
    tipo_cuenta: TipoCuenta = Field(..., examples=["credito"])
    saldo_actual: Decimal = Field(
        default=Decimal("0.00"), max_digits=15, decimal_places=2, examples=[0.00]
    )
    cuenta_credito: Optional[CuentaCreditoCreate] = None

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("tipo_cuenta", mode="before")
    @classmethod
    def _normalizar_tipo(cls, value: object) -> object:
        """Permite enviar el tipo en mayúsculas (ej. 'CREDITO')."""
        return value.strip().lower() if isinstance(value, str) else value

    @model_validator(mode="after")
    def _validar_detalle_credito(self) -> "CuentaCreate":
        if self.tipo_cuenta == TipoCuenta.credito and self.cuenta_credito is None:
            raise ValueError(
                "Para tipo_cuenta 'credito' se requiere el detalle 'cuenta_credito' "
                "(limite_credito, dia_corte, dia_pago_limite)."
            )
        if self.tipo_cuenta != TipoCuenta.credito and self.cuenta_credito is not None:
            raise ValueError(
                "El detalle 'cuenta_credito' solo aplica a cuentas de tipo 'credito'."
            )
        return self


class CuentaOut(BaseModel):
    """Representación de una cuenta con su saldo y, si aplica, su detalle de crédito."""

    model_config = ConfigDict(from_attributes=True)

    id_cuenta: int
    id_usuario: int
    id_moneda: int
    nombre: str
    tipo_cuenta: TipoCuenta
    saldo_actual: Optional[Decimal] = None
    activa: bool
    moneda: Optional[MonedaOut] = None
    cuenta_credito: Optional[CuentaCreditoOut] = None


class CuentaUpdate(BaseModel):
    """Edición parcial de una cuenta (todos los campos son opcionales)."""

    nombre: Optional[str] = Field(default=None, min_length=1, max_length=100)
    id_moneda: Optional[int] = Field(default=None, gt=0)
    tipo_cuenta: Optional[TipoCuenta] = None
    saldo_actual: Optional[Decimal] = Field(default=None, max_digits=15, decimal_places=2)
    cuenta_credito: Optional[CuentaCreditoCreate] = None

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("tipo_cuenta", mode="before")
    @classmethod
    def _normalizar_tipo(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value
