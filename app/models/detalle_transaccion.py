"""Modelo ``DetalleTransaccion`` (pagos divididos / abonos)."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Optional

from sqlalchemy import DateTime, Enum, ForeignKey, Numeric, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import RolDetalle

if TYPE_CHECKING:
    from app.models.cuenta import Cuenta
    from app.models.transaccion import Transaccion


class DetalleTransaccion(Base):
    """Porción de una transacción saldada desde una cuenta concreta.

    Permite dividir ``monto_total`` en varios ``monto_parcial`` y registrar la
    ``fecha_pago`` de cada abono.
    """

    __tablename__ = "Detalle_Transaccion"

    id_detalle: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    id_transaccion: Mapped[int] = mapped_column(
        ForeignKey("Transaccion.id_transaccion", ondelete="CASCADE"), nullable=False
    )
    id_cuenta: Mapped[int] = mapped_column(
        ForeignKey("Cuenta.id_cuenta"), nullable=False
    )

    monto_parcial: Mapped[Decimal] = mapped_column(Numeric(15, 2), nullable=False)
    # En transferencias: 'origen' (se descuenta) o 'destino' (se acredita).
    # En ingresos/gastos normales queda NULL (el signo lo da el tipo de movimiento).
    rol: Mapped[Optional[RolDetalle]] = mapped_column(
        Enum(RolDetalle, name="rol_detalle"), nullable=True
    )
    fecha_pago: Mapped[Optional[datetime]] = mapped_column(
        DateTime, server_default=func.current_timestamp()
    )

    # Relaciones N:1
    transaccion: Mapped["Transaccion"] = relationship(back_populates="detalles")
    cuenta: Mapped["Cuenta"] = relationship(back_populates="detalles")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<DetalleTransaccion id={self.id_detalle} monto={self.monto_parcial}>"
