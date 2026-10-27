"""Endpoints HTTP de autenticación y gestión de usuarios."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.security import create_access_token
from app.db.session import get_db
from app.models import Usuario
from app.schemas.auth import TokenResponse, UserCreate, UserLogin, UserOut
from app.services import auth_service
from app.services.auth_service import (
    EmailAlreadyRegisteredError,
    InactiveAccountError,
    InvalidCredentialsError,
)

router = APIRouter(prefix="/auth", tags=["Autenticación"])


@router.post(
    "/register",
    response_model=UserOut,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar un usuario nuevo",
    description=(
        "Valida que el correo sea único, hashea la contraseña con bcrypt y "
        "crea el usuario con estado de cuenta activo."
    ),
)
async def register(
    payload: UserCreate,
    session: AsyncSession = Depends(get_db),
) -> Usuario:
    try:
        return await auth_service.register_user(session, payload)
    except EmailAlreadyRegisteredError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="El correo ya está registrado.",
        )


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Iniciar sesión",
    description="Valida las credenciales, actualiza 'ultimo_acceso' y devuelve un Access Token JWT.",
)
async def login(
    payload: UserLogin,
    session: AsyncSession = Depends(get_db),
) -> TokenResponse:
    try:
        usuario = await auth_service.authenticate_user(
            session, payload.correo, payload.password
        )
    except InvalidCredentialsError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Correo o contraseña incorrectos.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except InactiveAccountError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La cuenta no está activa.",
        )

    await auth_service.update_last_access(session, usuario)
    access_token = await create_access_token(
        subject=usuario.id_usuario,
        extra_claims={"correo": usuario.correo},
    )

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


@router.get(
    "/me",
    response_model=UserOut,
    summary="Perfil del usuario autenticado",
    description="Extrae y valida el JWT desde 'Authorization: Bearer' y devuelve el usuario autenticado.",
)
async def read_me(current_user: Usuario = Depends(get_current_user)) -> Usuario:
    return current_user
