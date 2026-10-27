"""Modelo ``Categoria`` (clasificación jerárquica con autorrelación)."""

from __future__ import annotations

from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import Enum, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import TipoCategoria

if TYPE_CHECKING:
    from app.models.transaccion import Transaccion
    from app.models.usuario import Usuario


class Categoria(Base):
    """Categoría / subcategoría de un usuario.

    La autorrelación ``id_categoria_padre`` construye la estructura en árbol:
    una categoría puede tener muchas subcategorías.
    """

    __tablename__ = "Categoria"

    id_categoria: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    id_usuario: Mapped[int] = mapped_column(
        ForeignKey("Usuario.id_usuario", ondelete="CASCADE"), nullable=False
    )
    id_categoria_padre: Mapped[Optional[int]] = mapped_column(
        ForeignKey("Categoria.id_categoria", ondelete="SET NULL"), nullable=True
    )
    nombre: Mapped[str] = mapped_column(String(50), nullable=False)
    tipo: Mapped[TipoCategoria] = mapped_column(
        Enum(TipoCategoria, name="tipo_categoria"), nullable=False
    )

    # Relación N:1 -> Usuario
    usuario: Mapped["Usuario"] = relationship(back_populates="categorias")

    # Autorrelación 1:N (categoría -> subcategorías)
    categoria_padre: Mapped[Optional["Categoria"]] = relationship(
        back_populates="subcategorias",
        remote_side="Categoria.id_categoria",
    )
    subcategorias: Mapped[List["Categoria"]] = relationship(back_populates="categoria_padre")

    # Relación 1:N -> Transaccion
    transacciones: Mapped[List["Transaccion"]] = relationship(back_populates="categoria")

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Categoria id={self.id_categoria} nombre={self.nombre!r} tipo={self.tipo}>"
