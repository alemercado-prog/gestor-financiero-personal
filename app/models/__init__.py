"""Modelos SQLAlchemy del Gestor de Finanzas Personales.

Se importan todos los modelos para que queden registrados en
``Base.metadata`` (necesario para Alembic).
"""

from __future__ import annotations

from app.db.base import Base
from app.models.categoria import Categoria
from app.models.cuenta import Cuenta
from app.models.cuenta_credito import CuentaCredito
from app.models.detalle_transaccion import DetalleTransaccion
from app.models.enums import (
    EstadoCuenta,
    EstadoTransaccion,
    TipoCategoria,
    TipoCuenta,
)
from app.models.frecuencia_recurrencia import FrecuenciaRecurrencia
from app.models.local import Local
from app.models.moneda import Moneda
from app.models.tipo_movimiento import TipoMovimiento
from app.models.transaccion import Transaccion
from app.models.usuario import Usuario

__all__ = [
    "Base",
    "Usuario",
    "Moneda",
    "Cuenta",
    "CuentaCredito",
    "Categoria",
    "TipoMovimiento",
    "FrecuenciaRecurrencia",
    "Local",
    "Transaccion",
    "DetalleTransaccion",
    "EstadoCuenta",
    "TipoCategoria",
    "TipoCuenta",
    "EstadoTransaccion",
]
