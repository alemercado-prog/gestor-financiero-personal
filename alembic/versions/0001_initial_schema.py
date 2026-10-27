"""Esquema inicial del Gestor de Finanzas Personales.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-09-22

Crea las tablas definidas en ``modelo.sql`` y carga los catálogos básicos
de ``Tipo_Movimiento`` y ``Frecuencia_Recurrencia``.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# Identificadores de la revisión.
revision: str = "0001_initial_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Opciones comunes para tablas MariaDB/InnoDB.
TABLE_KWARGS = {
    "mysql_engine": "InnoDB",
    "mysql_charset": "utf8mb4",
    "mysql_collate": "utf8mb4_unicode_ci",
}


def upgrade() -> None:
    # ------------------------------------------------------------------ #
    # 1. Tablas maestras y catálogos normalizados
    # ------------------------------------------------------------------ #
    op.create_table(
        "Usuario",
        sa.Column("id_usuario", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("nombre", sa.String(length=100), nullable=False),
        sa.Column("correo", sa.String(length=100), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column(
            "estado_cuenta",
            sa.Enum("activo", "inactivo", "bloqueado", name="estado_cuenta"),
            server_default="activo",
            nullable=True,
        ),
        sa.Column("ultimo_acceso", sa.DateTime(), nullable=True),
        sa.Column(
            "fecha_registro",
            sa.DateTime(),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=True,
        ),
        sa.PrimaryKeyConstraint("id_usuario"),
        sa.UniqueConstraint("correo"),
        **TABLE_KWARGS,
    )

    op.create_table(
        "Moneda",
        sa.Column("id_moneda", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("nombre", sa.String(length=50), nullable=False),
        sa.Column("simbolo", sa.String(length=5), nullable=False),
        sa.PrimaryKeyConstraint("id_moneda"),
        **TABLE_KWARGS,
    )

    tipo_movimiento = op.create_table(
        "Tipo_Movimiento",
        sa.Column("id_tipo_movimiento", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("nombre", sa.String(length=50), nullable=False),
        sa.Column("factor_multiplicador", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id_tipo_movimiento"),
        **TABLE_KWARGS,
    )

    frecuencia = op.create_table(
        "Frecuencia_Recurrencia",
        sa.Column("id_frecuencia", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("nombre", sa.String(length=50), nullable=False),
        sa.Column("dias_intervalo", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id_frecuencia"),
        **TABLE_KWARGS,
    )

    # Datos básicos de los catálogos.
    op.bulk_insert(
        tipo_movimiento,
        [
            {"nombre": "ingreso", "factor_multiplicador": 1},
            {"nombre": "gasto", "factor_multiplicador": -1},
            {"nombre": "transferencia", "factor_multiplicador": 0},
        ],
    )
    op.bulk_insert(
        frecuencia,
        [
            {"nombre": "diario", "dias_intervalo": 1},
            {"nombre": "semanal", "dias_intervalo": 7},
            {"nombre": "quincenal", "dias_intervalo": 15},
            {"nombre": "mensual", "dias_intervalo": 30},
            {"nombre": "anual", "dias_intervalo": 365},
        ],
    )

    # ------------------------------------------------------------------ #
    # 2. Tablas de gestión (con subtipado de cuentas)
    # ------------------------------------------------------------------ #
    op.create_table(
        "Categoria",
        sa.Column("id_categoria", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("id_usuario", sa.Integer(), nullable=False),
        sa.Column("id_categoria_padre", sa.Integer(), nullable=True),
        sa.Column("nombre", sa.String(length=50), nullable=False),
        sa.Column(
            "tipo",
            sa.Enum("ingreso", "gasto", name="tipo_categoria"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["id_usuario"], ["Usuario.id_usuario"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["id_categoria_padre"], ["Categoria.id_categoria"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id_categoria"),
        **TABLE_KWARGS,
    )

    op.create_table(
        "Cuenta",
        sa.Column("id_cuenta", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("id_usuario", sa.Integer(), nullable=False),
        sa.Column("id_moneda", sa.Integer(), nullable=False),
        sa.Column("nombre", sa.String(length=100), nullable=False),
        sa.Column(
            "tipo_cuenta",
            sa.Enum("efectivo", "debito", "credito", "inversion", name="tipo_cuenta"),
            nullable=False,
        ),
        sa.Column(
            "saldo_actual",
            sa.Numeric(precision=15, scale=2),
            server_default=sa.text("0.00"),
            nullable=True,
        ),
        sa.ForeignKeyConstraint(["id_usuario"], ["Usuario.id_usuario"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["id_moneda"], ["Moneda.id_moneda"]),
        sa.PrimaryKeyConstraint("id_cuenta"),
        **TABLE_KWARGS,
    )

    op.create_table(
        "Cuenta_Credito",
        sa.Column("id_cuenta", sa.Integer(), nullable=False),
        sa.Column("limite_credito", sa.Numeric(precision=15, scale=2), nullable=False),
        sa.Column("dia_corte", sa.Integer(), nullable=False),
        sa.Column("dia_pago_limite", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["id_cuenta"], ["Cuenta.id_cuenta"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id_cuenta"),
        **TABLE_KWARGS,
    )

    # ------------------------------------------------------------------ #
    # 3. Tablas transaccionales
    # ------------------------------------------------------------------ #
    op.create_table(
        "Transaccion",
        sa.Column("id_transaccion", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("id_usuario", sa.Integer(), nullable=False),
        sa.Column("id_categoria", sa.Integer(), nullable=False),
        sa.Column("id_transaccion_padre", sa.Integer(), nullable=True),
        sa.Column("id_tipo_movimiento", sa.Integer(), nullable=False),
        sa.Column("id_frecuencia", sa.Integer(), nullable=True),
        sa.Column("monto_total", sa.Numeric(precision=15, scale=2), nullable=False),
        sa.Column(
            "monto_interes",
            sa.Numeric(precision=15, scale=2),
            server_default=sa.text("0.00"),
            nullable=True,
        ),
        sa.Column("descripcion", sa.String(length=255), nullable=True),
        sa.Column("fecha_movimiento", sa.DateTime(), nullable=True),
        sa.Column("fecha_vencimiento", sa.Date(), nullable=True),
        sa.Column(
            "estado",
            sa.Enum(
                "completado",
                "pendiente",
                "cancelado",
                "pago_parcial",
                name="estado_transaccion",
            ),
            server_default="pendiente",
            nullable=True,
        ),
        sa.Column(
            "es_recurrente",
            sa.Boolean(),
            server_default=sa.text("0"),
            nullable=True,
        ),
        sa.Column(
            "fecha_creacion",
            sa.DateTime(),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=True,
        ),
        sa.ForeignKeyConstraint(["id_usuario"], ["Usuario.id_usuario"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["id_categoria"], ["Categoria.id_categoria"]),
        sa.ForeignKeyConstraint(
            ["id_transaccion_padre"], ["Transaccion.id_transaccion"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["id_tipo_movimiento"], ["Tipo_Movimiento.id_tipo_movimiento"]
        ),
        sa.ForeignKeyConstraint(
            ["id_frecuencia"], ["Frecuencia_Recurrencia.id_frecuencia"]
        ),
        sa.PrimaryKeyConstraint("id_transaccion"),
        **TABLE_KWARGS,
    )

    op.create_table(
        "Detalle_Transaccion",
        sa.Column("id_detalle", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("id_transaccion", sa.Integer(), nullable=False),
        sa.Column("id_cuenta", sa.Integer(), nullable=False),
        sa.Column("monto_parcial", sa.Numeric(precision=15, scale=2), nullable=False),
        sa.Column(
            "fecha_pago",
            sa.DateTime(),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=True,
        ),
        sa.ForeignKeyConstraint(
            ["id_transaccion"], ["Transaccion.id_transaccion"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["id_cuenta"], ["Cuenta.id_cuenta"]),
        sa.PrimaryKeyConstraint("id_detalle"),
        **TABLE_KWARGS,
    )


def downgrade() -> None:
    # Orden inverso para respetar las restricciones de clave foránea.
    op.drop_table("Detalle_Transaccion")
    op.drop_table("Transaccion")
    op.drop_table("Cuenta_Credito")
    op.drop_table("Cuenta")
    op.drop_table("Categoria")
    op.drop_table("Frecuencia_Recurrencia")
    op.drop_table("Tipo_Movimiento")
    op.drop_table("Moneda")
    op.drop_table("Usuario")
