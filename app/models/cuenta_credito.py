"""Modelo ``CuentaCredito`` (tabla hija del subtipado, relación 1:1)."""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, Integer, Numeric
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.cuenta import Cuenta


class CuentaCredito(Base):
    """Datos específicos de una tarjeta de crédito.

    Comparte la misma clave primaria y foránea ``id_cuenta`` que ``Cuenta``
    (relación 1:1 exclusiva), evitando columnas nulas en cuentas estándar.
    """

    __tablename__ = "Cuenta_Credito"

    id_cuenta: Mapped[int] = mapped_column(
        ForeignKey("Cuenta.id_cuenta", ondelete="CASCADE"), primary_key=True
    )
    limite_credito: Mapped[Decimal] = mapped_column(Numeric(15, 2), nullable=False)
    dia_corte: Mapped[int] = mapped_column(Integer, nullable=False)
    dia_pago_limite: Mapped[int] = mapped_column(Integer, nullable=False)

    # Lado inverso de la relación 1:1
    cuenta: Mapped["Cuenta"] = relationship(back_populates="cuenta_credito")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<CuentaCredito id_cuenta={self.id_cuenta} limite={self.limite_credito}>"
