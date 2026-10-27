"""Endpoints de Transferencias entre cuentas propias y pagos de tarjeta (JWT)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models import Usuario
from app.schemas.transaccion import (
    EdicionInfo,
    PagoTarjetaCreate,
    TransaccionActualizadaOut,
    TransaccionOut,
    TransferenciaCreate,
    TransferenciaUpdate,
)
from app.services import transaccion_service, transferencia_service
from app.services.transaccion_service import (
    CuentaInactivaError,
    CuentaMismaError,
    CuentaNoEncontradaError,
    EdicionBloqueadaError,
    MonedaDistintaError,
    SaldoInsuficienteError,
    TarjetaInvalidaError,
    TransaccionNoEncontradaError,
    TransaccionTipoInvalidaError,
)

router = APIRouter(prefix="/transferencias", tags=["Transferencias"])
tarjetas_router = APIRouter(prefix="/tarjetas", tags=["Tarjetas de crédito"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUserDep = Annotated[Usuario, Depends(get_current_user)]


@router.post(
    "",
    response_model=TransaccionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Transferir entre cuentas propias",
    description=(
        "Transfiere fondos de una cuenta propia a otra (misma moneda). Descuenta "
        "el monto del origen y lo acredita en el destino, creando una transacción "
        "de tipo 'transferencia' con dos detalles (origen/destino)."
    ),
)
async def crear_transferencia(
    payload: TransferenciaCreate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> TransaccionOut:
    try:
        return await transaccion_service.crear_transferencia(
            session, current_user.id_usuario, payload
        )
    except CuentaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Alguna de las cuentas indicadas no existe.",
        )
    except (CuentaInactivaError, CuentaMismaError, MonedaDistintaError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc) if isinstance(exc, (CuentaMismaError, MonedaDistintaError))
            else "Alguna de las cuentas indicadas está desactivada.",
        )


@router.get(
    "/{id_transaccion}/edicion",
    response_model=EdicionInfo,
    summary="Qué se puede editar de una transferencia",
)
async def info_edicion(
    id_transaccion: int, session: SessionDep, current_user: CurrentUserDep
) -> EdicionInfo:
    try:
        return await transferencia_service.info_edicion(
            session, current_user.id_usuario, id_transaccion
        )
    except TransaccionNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La transferencia no existe.",
        )
    except TransaccionTipoInvalidaError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.patch(
    "/{id_transaccion}",
    response_model=TransaccionActualizadaOut,
    summary="Editar una transferencia o pago de tarjeta",
    description=(
        "Revierte el efecto original sobre los saldos y aplica el nuevo en una "
        "sola transacción. Devuelve la transferencia y los saldos que cambiaron."
    ),
)
async def editar_transferencia(
    id_transaccion: int,
    payload: TransferenciaUpdate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> TransaccionActualizadaOut:
    try:
        return await transferencia_service.editar_transferencia(
            session, current_user.id_usuario, id_transaccion, payload
        )
    except TransaccionNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La transferencia no existe.",
        )
    except CuentaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Alguna de las cuentas indicadas no existe.",
        )
    except EdicionBloqueadaError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except CuentaInactivaError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except (
        CuentaMismaError,
        MonedaDistintaError,
        TarjetaInvalidaError,
        SaldoInsuficienteError,
        TransaccionTipoInvalidaError,
    ) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@tarjetas_router.post(
    "/{id_cuenta}/pagos",
    response_model=TransaccionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Pagar una tarjeta de crédito",
    description=(
        "Registra el pago del saldo de una tarjeta de crédito desde otra cuenta "
        "del usuario (misma moneda). Se modela como una transferencia cuyo destino "
        "es la tarjeta."
    ),
)
async def pagar_tarjeta(
    id_cuenta: int,
    payload: PagoTarjetaCreate,
    session: SessionDep,
    current_user: CurrentUserDep,
) -> TransaccionOut:
    try:
        return await transaccion_service.crear_pago_tarjeta(
            session, current_user.id_usuario, id_cuenta, payload
        )
    except CuentaNoEncontradaError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La cuenta o la tarjeta indicada no existe.",
        )
    except TarjetaInvalidaError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La cuenta indicada no es una tarjeta de crédito.",
        )
    except (CuentaInactivaError, CuentaMismaError, MonedaDistintaError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc) if isinstance(exc, (CuentaMismaError, MonedaDistintaError))
            else "Alguna de las cuentas indicadas está desactivada.",
        )
