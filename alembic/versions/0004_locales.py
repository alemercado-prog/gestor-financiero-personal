"""Locales/proveedores frecuentes: tabla 'Local' y 'Transaccion.id_local'.

Revision ID: 0004_locales
Revises: 0003_transferencias
Create Date: 2026-12-02
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0004_locales"
down_revision: Union[str, None] = "0003_transferencias"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "Local",
        sa.Column("id_local", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "id_usuario",
            sa.Integer(),
            sa.ForeignKey("Usuario.id_usuario", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("nombre", sa.String(length=100), nullable=False),
        sa.Column("limite_gasto", sa.Numeric(15, 2), nullable=True),
        sa.Column(
            "activo", sa.Boolean(), nullable=False, server_default=sa.text("1")
        ),
    )
    op.add_column(
        "Transaccion",
        sa.Column(
            "id_local",
            sa.Integer(),
            sa.ForeignKey("Local.id_local", ondelete="SET NULL"),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_column("Transaccion", "id_local")
    op.drop_table("Local")
