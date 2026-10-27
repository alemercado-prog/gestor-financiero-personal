"""Agrega la columna de borrado lógico 'activa' a la tabla Cuenta.

Revision ID: 0002_cuenta_activa
Revises: 0001_initial_schema
Create Date: 2026-09-22
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0002_cuenta_activa"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "Cuenta",
        sa.Column("activa", sa.Boolean(), server_default=sa.text("1"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("Cuenta", "activa")
