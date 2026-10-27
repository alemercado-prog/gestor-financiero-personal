"""Lógica de negocio de autenticación y gestión de usuarios."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password, verify_password
from app.models import Usuario
from app.models.enums import EstadoCuenta
from app.schemas.auth import UserCreate


class AuthServiceError(Exception):
    """Error base del servicio de autenticación."""


class EmailAlreadyRegisteredError(AuthServiceError):
    """El correo ya está registrado."""


class InvalidCredentialsError(AuthServiceError):
    """Correo o contraseña incorrectos."""


class InactiveAccountError(AuthServiceError):
    """La cuenta no está activa."""


async def get_user_by_email(session: AsyncSession, correo: str) -> Usuario | None:
    """Busca un usuario por su correo (normalizado a minúsculas)."""
    stmt = select(Usuario).where(Usuario.correo == correo.strip().lower())
    return await session.scalar(stmt)


async def get_user_by_id(session: AsyncSession, id_usuario: int) -> Usuario | None:
    """Busca un usuario por su clave primaria."""
    return await session.get(Usuario, id_usuario)


async def email_exists(session: AsyncSession, correo: str) -> bool:
    """Indica si ya existe un usuario con ese correo."""
    stmt = select(Usuario.id_usuario).where(Usuario.correo == correo.strip().lower()).limit(1)
    return await session.scalar(stmt) is not None


async def register_user(session: AsyncSession, payload: UserCreate) -> Usuario:
    """Registra un usuario nuevo.

    Valida que el correo sea único, hashea la contraseña con bcrypt y lo
    persiste con ``estado_cuenta = 'activo'`` (borrado lógico).

    Raises:
        EmailAlreadyRegisteredError: Si el correo ya existe.
    """
    correo = payload.correo.strip().lower()
    if await email_exists(session, correo):
        raise EmailAlreadyRegisteredError(correo)

    usuario = Usuario(
        nombre=payload.nombre.strip(),
        correo=correo,
        password_hash=await hash_password(payload.password),
        estado_cuenta=EstadoCuenta.activo,
    )
    session.add(usuario)
    try:
        await session.commit()
    except IntegrityError as exc:
        # Condición de carrera: la restricción UNIQUE de la BD protege igualmente.
        await session.rollback()
        raise EmailAlreadyRegisteredError(correo) from exc

    await session.refresh(usuario)
    return usuario


async def authenticate_user(session: AsyncSession, correo: str, password: str) -> Usuario:
    """Valida las credenciales de un usuario.

    Raises:
        InvalidCredentialsError: Si el usuario no existe o la contraseña no coincide.
        InactiveAccountError: Si la cuenta no está activa.
    """
    usuario = await get_user_by_email(session, correo)
    if usuario is None or not await verify_password(password, usuario.password_hash):
        raise InvalidCredentialsError()

    if usuario.estado_cuenta != EstadoCuenta.activo:
        raise InactiveAccountError()

    return usuario


async def update_last_access(session: AsyncSession, usuario: Usuario) -> datetime:
    """Actualiza ``ultimo_acceso`` con la fecha/hora actual y persiste el cambio."""
    ahora = datetime.now()
    usuario.ultimo_acceso = ahora
    session.add(usuario)
    await session.commit()
    return ahora
