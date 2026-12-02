"""Endpoints HTTP para Locales/Proveedores frecuentes (protegidos con JWT)."""

from __future__ import annotations

from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Usuario
from app.schemas.local import LocalCreate, LocalOut, LocalUpdate
from app.services import local_service
from app.services.local_service import LocalNotFoundError

router = APIRouter(prefix="/locales", tags=["Locales"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUserDep = Annotated[Usuario, Depends(get_current_user)]


@router.get(
    "",
    response_model=list[LocalOut],
    summary="Listar locales/proveedores",
    description=(
        "Lista los locales/proveedores del usuario autenticado, con el total "
        "gastado en cada uno durante el mes en curso. Admite filtro por nombre."
    ),
)
async def listar_locales(
    session: SessionDep,
    current_user: CurrentUserDep,
    incluir_inactivos: Annotated[bool, Query(description="Incluir locales desactivados")] = False,
    q: Annotated[Optional[str], Query(description="Filtrar por nombre")] = None,
) -> list[LocalOut]:
    return await local_service.list_locales(
        session, current_user.id_usuario, incluir_inactivos=incluir_inactivos, q=q
    )


@router.post(
    "",
    response_model=LocalOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear un local/proveedor",
    description="Registra un nuevo local/proveedor frecuente, con un límite de gasto opcional.",
)
async def crear_local(
    payload: LocalCreate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> LocalOut:
    return await local_service.create_local(session, current_user.id_usuario, payload)


@router.patch(
    "/{id_local}",
    response_model=LocalOut,
    summary="Editar un local/proveedor",
    description=(
        "Edición parcial: nombre y límite de gasto. Usa 'quitar_limite: true' "
        "para dejar el local sin límite."
    ),
)
async def editar_local(
    id_local: int,
    payload: LocalUpdate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> LocalOut:
    try:
        return await local_service.update_local(
            session, current_user.id_usuario, id_local, payload
        )
    except LocalNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El local no existe.",
        )


@router.delete(
    "/{id_local}",
    response_model=LocalOut,
    summary="Desactivar (borrado lógico) un local/proveedor",
    description="No elimina la fila físicamente: conserva el histórico de transacciones.",
)
async def desactivar_local(
    id_local: int,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> LocalOut:
    try:
        return await local_service.deactivate_local(session, current_user.id_usuario, id_local)
    except LocalNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El local no existe.",
        )


@router.post(
    "/{id_local}/reactivar",
    response_model=LocalOut,
    summary="Reactivar un local/proveedor",
    description="Vuelve a marcar como activo un local/proveedor previamente desactivado.",
)
async def reactivar_local(
    id_local: int,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> LocalOut:
    try:
        return await local_service.reactivate_local(session, current_user.id_usuario, id_local)
    except LocalNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El local no existe.",
        )
