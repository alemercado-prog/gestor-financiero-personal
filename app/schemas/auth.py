"""Esquemas Pydantic v2 para autenticación y gestión de usuarios."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.models.enums import EstadoCuenta


class UserCreate(BaseModel):
    """Datos de entrada para el registro de un usuario."""

    nombre: str = Field(..., min_length=1, max_length=100, examples=["Ana Pérez"])
    correo: EmailStr = Field(..., examples=["ana@ejemplo.com"])
    password: str = Field(
        ...,
        min_length=8,
        max_length=72,
        description="Contraseña en texto plano (se almacena hasheada con bcrypt).",
        examples=["Secreta123"],
    )

    @field_validator("nombre", mode="before")
    @classmethod
    def _limpiar_nombre(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("correo", mode="before")
    @classmethod
    def _normalizar_correo(cls, value: object) -> object:
        """Normaliza el correo a minúsculas para garantizar unicidad."""
        return value.strip().lower() if isinstance(value, str) else value


class UserLogin(BaseModel):
    """Credenciales para iniciar sesión."""

    correo: EmailStr = Field(..., examples=["ana@ejemplo.com"])
    password: str = Field(..., min_length=1, max_length=72, examples=["Secreta123"])

    @field_validator("correo", mode="before")
    @classmethod
    def _normalizar_correo(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


class TokenResponse(BaseModel):
    """Respuesta con el Access Token JWT."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int = Field(..., description="Segundos de validez del token", examples=[3600])


class UserOut(BaseModel):
    """Representación pública del usuario (nunca expone ``password_hash``)."""

    model_config = ConfigDict(from_attributes=True)

    id_usuario: int
    nombre: str
    correo: EmailStr
    estado_cuenta: EstadoCuenta
    ultimo_acceso: Optional[datetime] = None
    fecha_registro: Optional[datetime] = None
