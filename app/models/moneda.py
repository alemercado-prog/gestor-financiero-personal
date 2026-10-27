"""Modelo ``Moneda``."""

from __future__ import annotations

from typing import TYPE_CHECKING, List

from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.cuenta import Cuenta


class Moneda(Base):
    """Catálogo de divisas (ej. Guaraníes, Dólares)."""

    __tablename__ = "Moneda"

    id_moneda: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    nombre: Mapped[str] = mapped_column(String(50), nullable=False)
    simbolo: Mapped[str] = mapped_column(String(5), nullable=False)

    # Relación 1:N
    cuentas: Mapped[List["Cuenta"]] = relationship(back_populates="moneda")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Moneda id={self.id_moneda} simbolo={self.simbolo!r}>"
