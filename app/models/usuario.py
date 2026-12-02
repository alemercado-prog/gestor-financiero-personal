"""Modelo ``Usuario``."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import DateTime, Enum, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import EstadoCuenta

if TYPE_CHECKING:
    from app.models.categoria import Categoria
    from app.models.cuenta import Cuenta
    from app.models.local import Local
    from app.models.transaccion import Transaccion


class Usuario(Base):
    """Perfil de acceso al sistema.

    El borrado es lógico mediante ``estado_cuenta`` para preservar la
    integridad referencial del histórico financiero.
    """

    __tablename__ = "Usuario"

    id_usuario: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    nombre: Mapped[str] = mapped_column(String(100), nullable=False)
    correo: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    estado_cuenta: Mapped[EstadoCuenta] = mapped_column(
        Enum(EstadoCuenta, name="estado_cuenta"),
        nullable=True,
        default=EstadoCuenta.activo,
        server_default=EstadoCuenta.activo.value,
    )
    ultimo_acceso: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    fecha_registro: Mapped[Optional[datetime]] = mapped_column(
        DateTime, server_default=func.current_timestamp()
    )

    # Relaciones 1:N
    categorias: Mapped[List["Categoria"]] = relationship(
        back_populates="usuario", cascade="all, delete-orphan", passive_deletes=True
    )
    cuentas: Mapped[List["Cuenta"]] = relationship(
        back_populates="usuario", cascade="all, delete-orphan", passive_deletes=True
    )
    transacciones: Mapped[List["Transaccion"]] = relationship(
        back_populates="usuario", cascade="all, delete-orphan", passive_deletes=True
    )
    locales: Mapped[List["Local"]] = relationship(
        back_populates="usuario", cascade="all, delete-orphan", passive_deletes=True
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Usuario id={self.id_usuario} correo={self.correo!r}>"
