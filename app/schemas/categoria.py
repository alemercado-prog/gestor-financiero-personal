"""Esquemas Pydantic v2 para Categorías jerárquicas y Tipos de Movimiento."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.enums import TipoCategoria


class CategoriaBase(BaseModel):
    """Atributos comunes de una categoría."""

    nombre: str = Field(..., min_length=1, max_length=50, examples=["Alimentación"])
    tipo: TipoCategoria = Field(..., examples=["gasto"])

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("tipo", mode="before")
    @classmethod
    def _normalizar_tipo(cls, value: object) -> object:
        """Acepta el tipo en mayúsculas (INGRESO / GASTO)."""
        return value.strip().lower() if isinstance(value, str) else value


class CategoriaCreate(CategoriaBase):
    """Datos para crear una categoría o subcategoría.

    Si se indica ``id_categoria_padre``, la nueva categoría se anida como
    subcategoría de esa categoría (siempre del mismo usuario y mismo tipo).
    """

    id_categoria_padre: Optional[int] = Field(default=None, gt=0, examples=[None])


class CategoriaOut(BaseModel):
    """Categoría con su lista anidada de subcategorías (árbol)."""

    model_config = ConfigDict(from_attributes=True)

    id_categoria: int
    id_usuario: int
    id_categoria_padre: Optional[int] = None
    nombre: str
    tipo: TipoCategoria
    subcategorias: list["CategoriaOut"] = Field(default_factory=list)


# Resuelve la autorreferencia de ``CategoriaOut`` (árbol recursivo).
CategoriaOut.model_rebuild()


class TipoMovimientoOut(BaseModel):
    """Elemento del catálogo de tipos de movimiento."""

    model_config = ConfigDict(from_attributes=True)

    id_tipo_movimiento: int
    nombre: str
    factor_multiplicador: int


class CategoriaUpdate(BaseModel):
    """Edición parcial de una categoría (todos los campos son opcionales)."""

    nombre: Optional[str] = Field(default=None, min_length=1, max_length=50)
    tipo: Optional[TipoCategoria] = None
    id_categoria_padre: Optional[int] = Field(default=None, gt=0)
    quitar_padre: bool = Field(
        default=False, description="Si es true, la categoría pasa a ser principal (raíz)."
    )

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("tipo", mode="before")
    @classmethod
    def _normalizar_tipo(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


class FrecuenciaRecurrenciaOut(BaseModel):
    """Elemento del catálogo de frecuencias de recurrencia."""

    model_config = ConfigDict(from_attributes=True)

    id_frecuencia: int
    nombre: str
    dias_intervalo: int


class CategoriaSugeridaOut(BaseModel):
    """Categoría sugerida por defecto, con los nombres de sus subcategorías."""

    nombre: str
    tipo: TipoCategoria
    subcategorias: list[str] = Field(default_factory=list)


class SugeridaItem(BaseModel):
    """Una categoría (o subcategoría) del set sugerido que se quiere crear."""

    nombre: str = Field(..., min_length=1, max_length=50)
    tipo: TipoCategoria

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("tipo", mode="before")
    @classmethod
    def _normalizar_tipo(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


class SugeridasRequest(BaseModel):
    """Selección de sugeridas a crear; sin ``seleccion`` se crean todas las que falten."""

    seleccion: Optional[list[SugeridaItem]] = Field(default=None, max_length=50)


class SugeridasResultado(BaseModel):
    """Resultado de la creación masiva de categorías sugeridas."""

    creadas: int = Field(..., description="Categorías nuevas (incluye padres creados por necesidad).")
    existentes: int = Field(..., description="Pedidas que el usuario ya tenía (se omiten).")
