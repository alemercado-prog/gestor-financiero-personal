"""Modelo ``Cuenta`` (tabla padre del subtipado de cuentas)."""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import Boolean, Enum, ForeignKey, Numeric, String, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import TipoCuenta

if TYPE_CHECKING:
    from app.models.cuenta_credito import CuentaCredito
    from app.models.detalle_transaccion import DetalleTransaccion
    from app.models.moneda import Moneda
    from app.models.usuario import Usuario


class Cuenta(Base):
    """Cuenta genérica (efectivo, débito, crédito o inversión).

    Los atributos específicos de las tarjetas de crédito viven en
    ``Cuenta_Credito`` mediante una relación 1:1.
    """

    __tablename__ = "Cuenta"

    id_cuenta: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    id_usuario: Mapped[int] = mapped_column(
        ForeignKey("Usuario.id_usuario", ondelete="CASCADE"), nullable=False
    )
    id_moneda: Mapped[int] = mapped_column(
        ForeignKey("Moneda.id_moneda"), nullable=False
    )
    nombre: Mapped[str] = mapped_column(String(100), nullable=False)
    tipo_cuenta: Mapped[TipoCuenta] = mapped_column(
        Enum(TipoCuenta, name="tipo_cuenta"), nullable=False
    )
    saldo_actual: Mapped[Decimal] = mapped_column(
        Numeric(15, 2), nullable=True, default=Decimal("0.00"), server_default=text("0.00")
    )
    # Borrado lógico: una cuenta inactiva se conserva para no romper el
    # histórico de movimientos (Detalle_Transaccion).
    activa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("1")
    )

    # Relaciones N:1
    usuario: Mapped["Usuario"] = relationship(back_populates="cuentas")
    moneda: Mapped["Moneda"] = relationship(back_populates="cuentas")

    # Relación 1:1 exclusiva con el subtipo Cuenta_Credito
    cuenta_credito: Mapped[Optional["CuentaCredito"]] = relationship(
        back_populates="cuenta",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    # Relación 1:N -> Detalle_Transaccion
    detalles: Mapped[List["DetalleTransaccion"]] = relationship(back_populates="cuenta")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Cuenta id={self.id_cuenta} nombre={self.nombre!r} tipo={self.tipo_cuenta}>"
