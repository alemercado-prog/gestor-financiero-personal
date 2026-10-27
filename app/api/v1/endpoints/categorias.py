"""Endpoints HTTP para Categorías jerárquicas y Tipos de Movimiento (JWT)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Usuario
from app.schemas.categoria import (
    CategoriaCreate,
    CategoriaOut,
    CategoriaSugeridaOut,
    CategoriaUpdate,
    FrecuenciaRecurrenciaOut,
    SugeridasRequest,
    SugeridasResultado,
    TipoMovimientoOut,
)
from app.services import categoria_service, transaccion_service
from app.services.categoria_service import (
    CategoriaConHijasError,
    CategoriaNotFoundError,
    CategoriaPadreInvalidoError,
    CategoriaPadreNotFoundError,
    CategoriaSugeridaDesconocidaError,
)

categorias_router = APIRouter(prefix="/categorias", tags=["Categorías"])
tipos_movimiento_router = APIRouter(
    prefix="/tipos-movimiento", tags=["Tipos de Movimiento"]
)
frecuencias_router = APIRouter(prefix="/frecuencias", tags=["Frecuencias"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUserDep = Annotated[Usuario, Depends(get_current_user)]


# --------------------------------------------------------------------------- #
# Categorías
# --------------------------------------------------------------------------- #
@categorias_router.get(
    "",
    response_model=list[CategoriaOut],
    summary="Listar categorías (árbol)",
    description=(
        "Devuelve las categorías del usuario autenticado estructuradas como "
        "árbol: categorías principales con sus subcategorías hijas anidadas."
    ),
)
async def listar_categorias(
    session: SessionDep,
    current_user: CurrentUserDep,
) -> list[CategoriaOut]:
    return await categoria_service.listar_arbol_categorias(
        session, current_user.id_usuario
    )


@categorias_router.post(
    "",
    response_model=CategoriaOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear una categoría",
    description=(
        "Crea una categoría verificando que 'tipo' sea 'ingreso' o 'gasto'. "
        "Si se indica 'id_categoria_padre', se anida como subcategoría."
    ),
)
async def crear_categoria(
    payload: CategoriaCreate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> CategoriaOut:
    try:
        return await categoria_service.crear_categoria(
            session, current_user.id_usuario, payload
        )
    except CategoriaPadreNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La categoría padre indicada no existe.",
        )
    except CategoriaPadreInvalidoError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )


@categorias_router.get(
    "/sugeridas",
    response_model=list[CategoriaSugeridaOut],
    summary="Listar categorías sugeridas",
    description="Set por defecto de categorías y subcategorías que se pueden agregar con un clic.",
)
async def listar_sugeridas(_current_user: CurrentUserDep) -> list[CategoriaSugeridaOut]:
    return categoria_service.listar_sugeridas()


@categorias_router.post(
    "/sugeridas",
    response_model=SugeridasResultado,
    status_code=status.HTTP_201_CREATED,
    summary="Crear categorías sugeridas",
    description=(
        "Crea de una vez las sugeridas que el usuario todavía no tiene. Sin 'seleccion' "
        "crea todas las que falten; con 'seleccion' solo esas (y su padre si hace falta). "
        "Compara por nombre y tipo sin distinguir mayúsculas, así que no duplica."
    ),
)
async def crear_sugeridas(
    payload: SugeridasRequest,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> SugeridasResultado:
    try:
        return await categoria_service.crear_sugeridas(
            session, current_user.id_usuario, payload.seleccion
        )
    except CategoriaSugeridaDesconocidaError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"'{exc}' no está en las categorías sugeridas.",
        )


@categorias_router.patch(
    "/{id_categoria}",
    response_model=CategoriaOut,
    summary="Editar una categoría",
    description=(
        "Edición parcial: nombre, tipo y categoría padre. Para dejar una "
        "categoría como principal, usa 'quitar_padre: true'."
    ),
)
async def editar_categoria(
    id_categoria: int,
    payload: CategoriaUpdate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> CategoriaOut:
    try:
        return await categoria_service.update_categoria(
            session, current_user.id_usuario, id_categoria, payload
        )
    except CategoriaNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La categoría no existe.",
        )
    except CategoriaPadreNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La categoría padre indicada no existe.",
        )
    except (CategoriaPadreInvalidoError, CategoriaConHijasError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )


# --------------------------------------------------------------------------- #
# Tipos de Movimiento
# --------------------------------------------------------------------------- #
@tipos_movimiento_router.get(
    "",
    response_model=list[TipoMovimientoOut],
    summary="Listar tipos de movimiento",
    description=(
        "Devuelve el catálogo de Tipo_Movimiento (ingreso, gasto, "
        "transferencia) con su factor_multiplicador (1 o -1)."
    ),
)
async def listar_tipos_movimiento(
    session: SessionDep,
    _current_user: CurrentUserDep,
) -> list[TipoMovimientoOut]:
    return await categoria_service.list_tipos_movimiento(session)


# --------------------------------------------------------------------------- #
# Frecuencias de recurrencia
# --------------------------------------------------------------------------- #
@frecuencias_router.get(
    "",
    response_model=list[FrecuenciaRecurrenciaOut],
    summary="Listar frecuencias de recurrencia",
    description=(
        "Catálogo de periodicidades (diario, semanal, quincenal, mensual, anual) "
        "con su 'dias_intervalo', usado por las transacciones recurrentes."
    ),
)
async def listar_frecuencias(
    session: SessionDep,
    _current_user: CurrentUserDep,
) -> list[FrecuenciaRecurrenciaOut]:
    return await transaccion_service.list_frecuencias(session)
