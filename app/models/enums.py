"""Enumeraciones de dominio.

Los nombres de los miembros coinciden con los valores almacenados en MariaDB
(minúsculas), por lo que el ``ENUM`` nativo guarda exactamente lo definido en
``modelo.sql``.
"""

from __future__ import annotations

import enum


class EstadoCuenta(str, enum.Enum):
    """Estados posibles de una cuenta de usuario (borrado lógico)."""

    activo = "activo"
    inactivo = "inactivo"
    bloqueado = "bloqueado"


class TipoCategoria(str, enum.Enum):
    """Naturaleza de una categoría."""

    ingreso = "ingreso"
    gasto = "gasto"


class TipoCuenta(str, enum.Enum):
    """Tipos de cuenta soportados por la tabla ``Cuenta``."""

    efectivo = "efectivo"
    debito = "debito"
    credito = "credito"
    inversion = "inversion"


class EstadoTransaccion(str, enum.Enum):
    """Ciclo de vida de una transacción."""

    completado = "completado"
    pendiente = "pendiente"
    cancelado = "cancelado"
    pago_parcial = "pago_parcial"


class RolDetalle(str, enum.Enum):
    """Dirección de un detalle en una transferencia entre cuentas."""

    origen = "origen"
    destino = "destino"
