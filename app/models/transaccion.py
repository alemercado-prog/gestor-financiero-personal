"""Modelo ``Transaccion`` (evento económico global)."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Numeric,
    String,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import EstadoTransaccion

if TYPE_CHECKING:
    from app.models.categoria import Categoria
    from app.models.detalle_transaccion import DetalleTransaccion
    from app.models.frecuencia_recurrencia import FrecuenciaRecurrencia
    from app.models.local import Local
    from app.models.tipo_movimiento import TipoMovimiento
    from app.models.usuario import Usuario


class Transaccion(Base):
    """Registro central de movimientos, deudas y recurrencias.

    - ``id_transaccion_padre`` (autorrelación) vincula un reintegro/cashback con
      su compra original.
    - ``id_frecuencia`` + ``es_recurrente`` habilitan las transacciones
      programadas.
    - ``monto_interes`` acumula recargos por mora sin alterar ``monto_total``.
    """

    __tablename__ = "Transaccion"

    id_transaccion: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    id_usuario: Mapped[int] = mapped_column(
        ForeignKey("Usuario.id_usuario", ondelete="CASCADE"), nullable=False
    )
    # Opcional: las transferencias y pagos de tarjeta no tienen categoría.
    id_categoria: Mapped[Optional[int]] = mapped_column(
        ForeignKey("Categoria.id_categoria"), nullable=True
    )
    id_transaccion_padre: Mapped[Optional[int]] = mapped_column(
        ForeignKey("Transaccion.id_transaccion", ondelete="SET NULL"), nullable=True
    )
    id_tipo_movimiento: Mapped[int] = mapped_column(
        ForeignKey("Tipo_Movimiento.id_tipo_movimiento"), nullable=False
    )
    id_frecuencia: Mapped[Optional[int]] = mapped_column(
        ForeignKey("Frecuencia_Recurrencia.id_frecuencia"), nullable=True
    )
    # Opcional: local/proveedor donde se hizo el gasto (ajeno a la categoría).
    id_local: Mapped[Optional[int]] = mapped_column(
        ForeignKey("Local.id_local", ondelete="SET NULL"), nullable=True
    )

    monto_total: Mapped[Decimal] = mapped_column(Numeric(15, 2), nullable=False)
    monto_interes: Mapped[Decimal] = mapped_column(
        Numeric(15, 2), nullable=True, default=Decimal("0.00"), server_default=text("0.00")
    )
    descripcion: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    fecha_movimiento: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    fecha_vencimiento: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    estado: Mapped[EstadoTransaccion] = mapped_column(
        Enum(EstadoTransaccion, name="estado_transaccion"),
        nullable=True,
        default=EstadoTransaccion.pendiente,
        server_default=EstadoTransaccion.pendiente.value,
    )

    es_recurrente: Mapped[bool] = mapped_column(
        Boolean, nullable=True, default=False, server_default=text("0")
    )
    fecha_creacion: Mapped[Optional[datetime]] = mapped_column(
        DateTime, server_default=func.current_timestamp()
    )

    # Relaciones N:1
    usuario: Mapped["Usuario"] = relationship(back_populates="transacciones")
    categoria: Mapped[Optional["Categoria"]] = relationship(back_populates="transacciones")
    local: Mapped[Optional["Local"]] = relationship(back_populates="transacciones")
    tipo_movimiento: Mapped["TipoMovimiento"] = relationship(back_populates="transacciones")
    frecuencia: Mapped[Optional["FrecuenciaRecurrencia"]] = relationship(
        back_populates="transacciones"
    )

    # Autorrelación 1:N (transacción original -> reintegros/cashbacks)
    transaccion_padre: Mapped[Optional["Transaccion"]] = relationship(
        back_populates="transacciones_hijas",
        remote_side="Transaccion.id_transaccion",
    )
    transacciones_hijas: Mapped[List["Transaccion"]] = relationship(
        back_populates="transaccion_padre", passive_deletes=True
    )

    # Relación 1:N -> Detalle_Transaccion (pagos divididos)
    detalles: Mapped[List["DetalleTransaccion"]] = relationship(
        back_populates="transaccion", cascade="all, delete-orphan", passive_deletes=True
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<Transaccion id={self.id_transaccion} "
            f"monto={self.monto_total} estado={self.estado}>"
        )
