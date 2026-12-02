"""Endpoints HTTP de Transacciones (protegidos con JWT)."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Usuario
from app.schemas.transaccion import (
    AbonoCreate,
    EdicionInfo,
    TransaccionActualizadaOut,
    TransaccionCreate,
    TransaccionOut,
    TransaccionUpdate,
)
from app.services import transaccion_service
from app.services.transaccion_service import (
    CategoriaNoEncontradaError,
    CategoriaTipoIncompatibleError,
    CuentaInactivaError,
    CuentaNoEncontradaError,
    EdicionBloqueadaError,
    EstadoTransaccionInvalidoError,
    FrecuenciaNoEncontradaError,
    LocalInactivoError,
    LocalNoEncontradoError,
    MontoExcedePendienteError,
    MontosInvalidosError,
    SaldoInsuficienteError,
    TipoMovimientoNoEncontradoError,
    TransaccionNoEncontradaError,
    TransaccionTipoInvalidaError,
    TransaccionPadreNoEncontradaError,
)

router = APIRouter(prefix="/transacciones", tags=["Transacciones"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUserDep = Annotated[Usuario, Depends(get_current_user)]


@router.post(
    "",
    response_model=TransaccionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar una transacción",
    description=(
        "Registra la transacción y divide 'monto_total' en uno o varios "
        "Detalle_Transaccion (pagos divididos entre cuentas). Actualiza el "
        "'saldo_actual' de cada cuenta según el 'factor_multiplicador' del tipo "
        "de movimiento. Si viene 'id_transaccion_padre', valida que exista para "
        "registrar el cashback/reintegro."
    ),
)
async def crear_transaccion(
    payload: TransaccionCreate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> TransaccionOut:
    try:
        return await transaccion_service.crear_transaccion(
            session, current_user.id_usuario, payload
        )
    except CategoriaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La categoría indicada no existe.",
        )
    except TipoMovimientoNoEncontradoError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El tipo de movimiento indicado no existe.",
        )
    except FrecuenciaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La frecuencia de recurrencia indicada no existe.",
        )
    except TransaccionPadreNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La transacción padre (cashback/reintegro) no existe.",
        )
    except CuentaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Alguna de las cuentas indicadas no existe.",
        )
    except CuentaInactivaError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Alguna de las cuentas indicadas está desactivada.",
        )
    except LocalNoEncontradoError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El local/proveedor indicado no existe.",
        )
    except LocalInactivoError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El local/proveedor indicado está desactivado.",
        )
    except (CategoriaTipoIncompatibleError, MontosInvalidosError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )


@router.get(
    "",
    response_model=list[TransaccionOut],
    summary="Listar transacciones",
    description=(
        "Consulta las transacciones del usuario autenticado, filtrable por "
        "rango de fechas (fecha_desde/fecha_hasta), categoría y cuenta."
    ),
)
async def listar_transacciones(
    session: SessionDep,
    current_user: CurrentUserDep,
    fecha_desde: Annotated[Optional[date], Query(description="Fecha inicial (inclusive)")] = None,
    fecha_hasta: Annotated[Optional[date], Query(description="Fecha final (inclusive)")] = None,
    id_categoria: Annotated[Optional[int], Query(gt=0, description="Filtrar por categoría")] = None,
    incluir_subcategorias: Annotated[bool, Query(description="Con id_categoria, incluir también sus subcategorías")] = False,
    id_cuenta: Annotated[Optional[int], Query(gt=0, description="Filtrar por cuenta")] = None,
    id_tipo_movimiento: Annotated[Optional[int], Query(gt=0, description="Filtrar por tipo de movimiento")] = None,
    es_recurrente: Annotated[Optional[bool], Query(description="Filtrar por recurrencia")] = None,
    skip: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[TransaccionOut]:
    return await transaccion_service.listar_transacciones(
        session,
        current_user.id_usuario,
        fecha_desde=fecha_desde,
        fecha_hasta=fecha_hasta,
        id_categoria=id_categoria,
        incluir_subcategorias=incluir_subcategorias,
        id_cuenta=id_cuenta,
        id_tipo_movimiento=id_tipo_movimiento,
        es_recurrente=es_recurrente,
        skip=skip,
        limit=limit,
    )


@router.post(
    "/{id_transaccion}/abonos",
    response_model=TransaccionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar un abono parcial",
    description=(
        "Añade un Detalle_Transaccion (abono), actualiza el saldo de la cuenta "
        "y pasa el estado a 'pago_parcial' o 'completado'. 'monto_interes' se "
        "acumula por mora sin modificar 'monto_total'."
    ),
)
async def abonar_transaccion(
    id_transaccion: int,
    payload: AbonoCreate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> TransaccionOut:
    try:
        return await transaccion_service.abonar_transaccion(
            session, current_user.id_usuario, id_transaccion, payload
        )
    except TransaccionNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La transacción no existe.",
        )
    except CuentaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La cuenta indicada no existe.",
        )
    except CuentaInactivaError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La cuenta indicada está desactivada.",
        )
    except EstadoTransaccionInvalidoError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        )
    except MontoExcedePendienteError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )
    except TipoMovimientoNoEncontradoError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El tipo de movimiento de la transacción no existe.",
        )


@router.get(
    "/{id_transaccion}/edicion",
    response_model=EdicionInfo,
    summary="Qué campos se pueden editar",
    description="Devuelve la transacción fresca, los campos editables y el motivo del bloqueo.",
)
async def info_edicion(
    id_transaccion: int,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> EdicionInfo:
    try:
        return await transaccion_service.get_edicion_info(
            session, current_user.id_usuario, id_transaccion
        )
    except TransaccionNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La transacción no existe.",
        )
    except TransaccionTipoInvalidaError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.patch(
    "/{id_transaccion}",
    response_model=TransaccionActualizadaOut,
    summary="Editar un movimiento",
    description=(
        "Aplica solo los campos enviados y reajusta los saldos de las cuentas "
        "afectadas en una única transacción."
    ),
)
async def actualizar_transaccion(
    id_transaccion: int,
    payload: TransaccionUpdate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> TransaccionActualizadaOut:
    try:
        return await transaccion_service.actualizar_transaccion(
            session, current_user.id_usuario, id_transaccion, payload
        )
    except TransaccionNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La transacción no existe.",
        )
    except CategoriaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La categoría indicada no existe.",
        )
    except TipoMovimientoNoEncontradoError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El tipo de movimiento indicado no existe.",
        )
    except CuentaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Alguna de las cuentas indicadas no existe.",
        )
    except CuentaInactivaError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Alguna de las cuentas indicadas está desactivada.",
        )
    except LocalNoEncontradoError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El local/proveedor indicado no existe.",
        )
    except LocalInactivoError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El local/proveedor indicado está desactivado.",
        )
    except EdicionBloqueadaError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except (
        SaldoInsuficienteError,
        MontosInvalidosError,
        CategoriaTipoIncompatibleError,
        TransaccionTipoInvalidaError,
    ) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
