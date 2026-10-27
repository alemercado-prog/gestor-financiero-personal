"""Modelo ``FrecuenciaRecurrencia`` (catálogo de periodicidad)."""

from __future__ import annotations

from typing import TYPE_CHECKING, List

from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.transaccion import Transaccion


class FrecuenciaRecurrencia(Base):
    """Permite calcular la próxima fecha de cobro/pago mediante ``dias_intervalo``."""

    __tablename__ = "Frecuencia_Recurrencia"

    id_frecuencia: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    nombre: Mapped[str] = mapped_column(String(50), nullable=False)
    dias_intervalo: Mapped[int] = mapped_column(Integer, nullable=False)

    # Relación 1:N
    transacciones: Mapped[List["Transaccion"]] = relationship(back_populates="frecuencia")

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<FrecuenciaRecurrencia id={self.id_frecuencia} "
            f"nombre={self.nombre!r} dias={self.dias_intervalo}>"
        )
