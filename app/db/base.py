"""Clase base declarativa de SQLAlchemy 2.0."""

from __future__ import annotations

from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Base declarativa común a todos los modelos del proyecto."""

    pass
