"""Esquemas Pydantic v2 para Locales/Proveedores frecuentes."""

from __future__ import annotations

from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class LocalBase(BaseModel):
    """Atributos comunes de un local/proveedor."""

    nombre: str = Field(..., min_length=1, max_length=100, examples=["Supermercado Stock"])
    limite_gasto: Optional[Decimal] = Field(
        default=None, ge=0, max_digits=15, decimal_places=2, examples=[500000.00]
    )

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class LocalCreate(LocalBase):
    """Datos para crear un local/proveedor."""


class LocalUpdate(BaseModel):
    """Edición parcial de un local/proveedor."""

    nombre: Optional[str] = Field(default=None, min_length=1, max_length=100)
    limite_gasto: Optional[Decimal] = Field(default=None, ge=0, max_digits=15, decimal_places=2)
    quitar_limite: bool = Field(
        default=False, description="Si es true, se quita el límite de gasto del local."
    )

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class LocalOut(BaseModel):
    """Representación de un local/proveedor con su consumo del mes en curso."""

    model_config = ConfigDict(from_attributes=True)

    id_local: int
    id_usuario: int
    nombre: str
    limite_gasto: Optional[Decimal] = None
    activo: bool
    gastado_mes_actual: Decimal = Decimal("0.00")
