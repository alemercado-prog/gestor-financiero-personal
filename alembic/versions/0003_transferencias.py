"""Transferencias: agrega 'rol' a Detalle_Transaccion y hace opcional id_categoria.

Revision ID: 0003_transferencias
Revises: 0002_cuenta_activa
Create Date: 2026-09-29
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003_transferencias"
down_revision: Union[str, None] = "0002_cuenta_activa"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Dirección del detalle para transferencias entre cuentas propias.
    op.add_column(
        "Detalle_Transaccion",
        sa.Column(
            "rol",
            sa.Enum("origen", "destino", name="rol_detalle"),
            nullable=True,
        ),
    )
    # Las transferencias/pagos de tarjeta no tienen categoría.
    op.alter_column(
        "Transaccion",
        "id_categoria",
        existing_type=sa.Integer(),
        nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        "Transaccion",
        "id_categoria",
        existing_type=sa.Integer(),
        nullable=False,
    )
    op.drop_column("Detalle_Transaccion", "rol")
