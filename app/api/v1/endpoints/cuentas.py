"""Endpoints HTTP para administrar Monedas y Cuentas (protegidos con JWT)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Usuario
from app.schemas.cuenta import (
    CuentaCreate,
    CuentaOut,
    CuentaUpdate,
    MonedaCreate,
    MonedaOut,
)
from app.services import cuenta_service
from app.services.cuenta_service import (
    CreditoDetalleInvalidoError,
    CreditoDetalleRequeridoError,
    CuentaNotFoundError,
    MonedaAlreadyExistsError,
    MonedaNotFoundError,
)

monedas_router = APIRouter(prefix="/monedas", tags=["Monedas"])
cuentas_router = APIRouter(prefix="/cuentas", tags=["Cuentas"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUserDep = Annotated[Usuario, Depends(get_current_user)]


# --------------------------------------------------------------------------- #
# Monedas
# --------------------------------------------------------------------------- #
@monedas_router.get(
    "",
    response_model=list[MonedaOut],
    summary="Listar monedas",
    description="Devuelve el catálogo completo de monedas.",
)
async def listar_monedas(
    session: SessionDep,
    _current_user: CurrentUserDep,
) -> list[MonedaOut]:
    return await cuenta_service.list_monedas(session)


@monedas_router.post(
    "",
    response_model=MonedaOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear una moneda",
    description="Registra una nueva moneda en el catálogo.",
)
async def crear_moneda(
    payload: MonedaCreate,
    session: SessionDep,
    _current_user: CurrentUserDep,
) -> MonedaOut:
    try:
        return await cuenta_service.create_moneda(session, payload)
    except MonedaAlreadyExistsError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una moneda con ese nombre.",
        )


# --------------------------------------------------------------------------- #
# Cuentas
# --------------------------------------------------------------------------- #
@cuentas_router.post(
    "",
    response_model=CuentaOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear una cuenta",
    description=(
        "Crea una cuenta vinculada a una moneda y al usuario autenticado. "
        "Si 'tipo_cuenta' es 'credito', crea también el registro 1:1 en "
        "Cuenta_Credito (límite, día de corte y día de pago)."
    ),
)
async def crear_cuenta(
    payload: CuentaCreate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> CuentaOut:
    try:
        return await cuenta_service.create_cuenta(session, current_user.id_usuario, payload)
    except MonedaNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La moneda indicada no existe.",
        )


@cuentas_router.get(
    "",
    response_model=list[CuentaOut],
    summary="Listar mis cuentas",
    description=(
        "Lista las cuentas del usuario autenticado con su saldo y, si es una "
        "tarjeta de crédito, su detalle (límite, corte y pago)."
    ),
)
async def listar_cuentas(
    session: SessionDep,
    current_user: CurrentUserDep,
    incluir_inactivas: Annotated[bool, Query(description="Incluir cuentas desactivadas")] = False,
) -> list[CuentaOut]:
    return await cuenta_service.list_cuentas(
        session, current_user.id_usuario, incluir_inactivas=incluir_inactivas
    )


@cuentas_router.delete(
    "/{id_cuenta}",
    response_model=CuentaOut,
    summary="Desactivar (borrado lógico) una cuenta",
    description=(
        "No elimina la fila físicamente: marca la cuenta como inactiva para "
        "preservar la integridad del histórico de movimientos."
    ),
)
async def desactivar_cuenta(
    id_cuenta: int,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> CuentaOut:
    try:
        return await cuenta_service.deactivate_cuenta(
            session, current_user.id_usuario, id_cuenta
        )
    except CuentaNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La cuenta no existe.",
        )


@cuentas_router.patch(
    "/{id_cuenta}",
    response_model=CuentaOut,
    summary="Editar una cuenta",
    description=(
        "Edición parcial: nombre, moneda, tipo, saldo y detalle de crédito "
        "(límite, corte y pago). Al pasar a 'credito' se crea/actualiza "
        "Cuenta_Credito; al cambiar a otro tipo se elimina."
    ),
)
async def editar_cuenta(
    id_cuenta: int,
    payload: CuentaUpdate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> CuentaOut:
    try:
        return await cuenta_service.update_cuenta(
            session, current_user.id_usuario, id_cuenta, payload
        )
    except CuentaNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La cuenta no existe.",
        )
    except MonedaNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La moneda indicada no existe.",
        )
    except (CreditoDetalleRequeridoError, CreditoDetalleInvalidoError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )
