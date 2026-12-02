"""Modelo ``Local`` (locales/proveedores frecuentes donde se registran gastos)."""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import Boolean, ForeignKey, Numeric, String, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.models.transaccion import Transaccion
    from app.models.usuario import Usuario


class Local(Base):
    """Local o proveedor frecuente (tienda) donde el usuario registra gastos.

    ``limite_gasto`` es opcional: cuando está definido, se usa para avisar al
    usuario cuando sus gastos del mes en ese local alcanzan el 90% del límite.
    Borrado lógico (``activo``) para no romper el histórico de transacciones.
    """

    __tablename__ = "Local"

    id_local: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    id_usuario: Mapped[int] = mapped_column(
        ForeignKey("Usuario.id_usuario", ondelete="CASCADE"), nullable=False
    )
    nombre: Mapped[str] = mapped_column(String(100), nullable=False)
    limite_gasto: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(15, 2), nullable=True, default=None
    )
    activo: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("1")
    )

    usuario: Mapped["Usuario"] = relationship(back_populates="locales")
    transacciones: Mapped[List["Transaccion"]] = relationship(back_populates="local")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Local id={self.id_local} nombre={self.nombre!r}>"
