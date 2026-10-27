"""Utilidades de seguridad: hashing de contraseñas (bcrypt) y JWT (pyjwt)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional, Union

import bcrypt
import jwt

from app.core.config import settings

# bcrypt solo considera los primeros 72 bytes de la contraseña.
_BCRYPT_MAX_BYTES = 72
_BCRYPT_ROUNDS = 12


class TokenError(Exception):
    """Error base al generar/validar tokens JWT."""


class ExpiredTokenError(TokenError):
    """El token JWT expiró."""


class InvalidTokenError(TokenError):
    """El token JWT es inválido o está malformado."""


# --------------------------------------------------------------------------- #
# Contraseñas (bcrypt)
# --------------------------------------------------------------------------- #
def _to_bcrypt_bytes(password: str) -> bytes:
    """Codifica la contraseña y la recorta a 72 bytes (límite de bcrypt)."""
    return password.encode("utf-8")[:_BCRYPT_MAX_BYTES]


def _hash_password_sync(password: str) -> str:
    hashed = bcrypt.hashpw(_to_bcrypt_bytes(password), bcrypt.gensalt(rounds=_BCRYPT_ROUNDS))
    return hashed.decode("utf-8")


def _verify_password_sync(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(_to_bcrypt_bytes(plain_password), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        # Hash con formato inválido/corrupto -> credenciales inválidas.
        return False


async def hash_password(password: str) -> str:
    """Hashea una contraseña con bcrypt sin bloquear el event loop."""
    return await asyncio.to_thread(_hash_password_sync, password)


async def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verifica una contraseña contra su hash bcrypt."""
    return await asyncio.to_thread(_verify_password_sync, plain_password, password_hash)


# --------------------------------------------------------------------------- #
# Tokens JWT (access token)
# --------------------------------------------------------------------------- #
def _create_access_token_sync(
    subject: Union[str, int],
    expires_delta: Optional[timedelta] = None,
    extra_claims: Optional[Mapping[str, Any]] = None,
) -> str:
    now = datetime.now(timezone.utc)
    expire = now + (
        expires_delta
        if expires_delta is not None
        else timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )

    payload: dict[str, Any] = {
        "sub": str(subject),
        "iat": now,
        "exp": expire,
        "type": "access",
    }
    if extra_claims:
        payload.update(extra_claims)

    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


async def create_access_token(
    subject: Union[str, int],
    expires_delta: Optional[timedelta] = None,
    extra_claims: Optional[Mapping[str, Any]] = None,
) -> str:
    """Genera un Access Token JWT firmado.

    Args:
        subject: Identificador del usuario (se guarda en el claim ``sub``).
        expires_delta: Caducidad personalizada; por defecto usa la configuración.
        extra_claims: Claims adicionales a incluir en el payload.
    """
    return _create_access_token_sync(subject, expires_delta, extra_claims)


def _decode_access_token_sync(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise ExpiredTokenError("El token ha expirado.") from exc
    except jwt.PyJWTError as exc:
        raise InvalidTokenError("Token inválido o malformado.") from exc


async def decode_access_token(token: str) -> dict[str, Any]:
    """Decodifica y valida un Access Token JWT.

    Raises:
        ExpiredTokenError: Si el token expiró.
        InvalidTokenError: Si el token es inválido.
    """
    payload = await asyncio.to_thread(_decode_access_token_sync, token)
    if payload.get("type") != "access":
        raise InvalidTokenError("El token no es un access token.")
    return payload
