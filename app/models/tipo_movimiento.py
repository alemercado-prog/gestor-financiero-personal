"""Modelo ``TipoMovimiento`` (catálogo normalizado de flujos)."""

from __future__ import annotations

from typing import TYPE_CHECKING, List

from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.transaccion import Transaccion


class TipoMovimiento(Base):
    """Estandariza el flujo: ingreso (1), gasto (-1), transferencia (0)."""

    __tablename__ = "Tipo_Movimiento"

    id_tipo_movimiento: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    nombre: Mapped[str] = mapped_column(String(50), nullable=False)
    factor_multiplicador: Mapped[int] = mapped_column(Integer, nullable=False)

    # Relación 1:N
    transacciones: Mapped[List["Transaccion"]] = relationship(back_populates="tipo_movimiento")

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<TipoMovimiento id={self.id_tipo_movimiento} "
            f"nombre={self.nombre!r} factor={self.factor_multiplicador}>"
        )
