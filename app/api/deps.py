"""Dependencias compartidas de la API (autenticación, sesión de BD, etc.)."""

from __future__ import annotations

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    ExpiredTokenError,
    InvalidTokenError,
    TokenError,
    decode_access_token,
)
from app.db.session import get_db
from app.models import Usuario
from app.models.enums import EstadoCuenta
from app.services import auth_service

# Extrae la cabecera ``Authorization: Bearer <token>`` sin lanzar error
# automático, para poder devolver nuestro propio mensaje 401.
bearer_scheme = HTTPBearer(
    auto_error=False,
    description="Token JWT en la cabecera Authorization: Bearer <token>",
)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    session: AsyncSession = Depends(get_db),
) -> Usuario:
    """Extrae y valida el JWT y devuelve el usuario autenticado.

    Raises:
        HTTPException 401: Si faltan credenciales o el token es inválido/expirado.
        HTTPException 403: Si la cuenta del usuario no está activa.
    """
    if credentials is None or not credentials.credentials:
        raise _unauthorized("No se proporcionaron credenciales de autenticación.")
    if credentials.scheme.lower() != "bearer":
        raise _unauthorized("Esquema de autenticación inválido. Use 'Bearer'.")

    try:
        payload = await decode_access_token(credentials.credentials)
    except ExpiredTokenError:
        raise _unauthorized("El token ha expirado.")
    except (InvalidTokenError, TokenError):
        raise _unauthorized("Token inválido o malformado.")

    subject = payload.get("sub")
    if subject is None:
        raise _unauthorized("Token inválido: no contiene el sujeto (sub).")

    try:
        id_usuario = int(subject)
    except (TypeError, ValueError):
        raise _unauthorized("Token inválido: el sujeto no es válido.")

    usuario = await auth_service.get_user_by_id(session, id_usuario)
    if usuario is None:
        raise _unauthorized("El usuario asociado al token ya no existe.")

    if usuario.estado_cuenta != EstadoCuenta.activo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La cuenta del usuario no está activa.",
        )

    return usuario
