"""Automatización de transacciones recurrentes con APScheduler.

Cada día se buscan las transacciones recurrentes cuya ``fecha_vencimiento``
es la fecha actual; por cada una se calcula la siguiente fecha sumando los
``dias_intervalo`` de ``Frecuencia_Recurrencia`` y se genera una nueva
transacción en estado ``pendiente``.
"""

from __future__ import annotations

import logging
from datetime import date, timedelta
from decimal import Decimal

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.session import AsyncSessionLocal
from app.models import FrecuenciaRecurrencia, Transaccion
from app.models.enums import EstadoTransaccion

logger = logging.getLogger(__name__)

JOB_ID = "transacciones_recurrentes_diarias"
CERO = Decimal("0.00")

# Scheduler asíncrono (se enlaza al event loop al llamar a ``start()``)..
scheduler = AsyncIOScheduler()


async def generar_siguiente_ocurrencia(
    session: AsyncSession, transaccion: Transaccion
) -> Transaccion | None:
    """Genera la siguiente transacción pendiente de una recurrencia.

    Calcula ``fecha_vencimiento + dias_intervalo`` y crea una nueva
    transacción ``pendiente``. Marca la original como no recurrente para no
    volver a procesarla (idempotencia). Devuelve ``None`` si no se puede.
    """
    if transaccion.id_frecuencia is None:
        logger.warning(
            "Transacción %s es recurrente pero no tiene id_frecuencia; se omite.",
            transaccion.id_transaccion,
        )
        return None

    frecuencia = await session.get(FrecuenciaRecurrencia, transaccion.id_frecuencia)
    if frecuencia is None:
        logger.warning(
            "Frecuencia %s de la transacción %s no existe; se omite.",
            transaccion.id_frecuencia,
            transaccion.id_transaccion,
        )
        return None

    base = transaccion.fecha_vencimiento or date.today()
    siguiente_fecha = base + timedelta(days=frecuencia.dias_intervalo)

    nueva = Transaccion(
        id_usuario=transaccion.id_usuario,
        id_categoria=transaccion.id_categoria,
        id_transaccion_padre=transaccion.id_transaccion_padre,
        id_tipo_movimiento=transaccion.id_tipo_movimiento,
        id_frecuencia=transaccion.id_frecuencia,
        monto_total=transaccion.monto_total,
        monto_interes=CERO,
        descripcion=transaccion.descripcion,
        fecha_movimiento=None,
        fecha_vencimiento=siguiente_fecha,
        estado=EstadoTransaccion.pendiente,
        es_recurrente=True,
    )
    session.add(nueva)

    # La ocurrencia ya cumplida deja de ser recurrente (evita duplicados).
    transaccion.es_recurrente = False

    logger.info(
        "Recurrencia %s vencida -> nueva transacción pendiente con vencimiento %s.",
        transaccion.id_transaccion,
        siguiente_fecha,
    )
    return nueva


async def procesar_transacciones_recurrentes(hoy: date | None = None) -> int:
    """Job diario: genera las ocurrencias de las recurrencias vencidas.

    Args:
        hoy: Fecha a procesar (por defecto, la actual). Útil para pruebas.

    Returns:
        Cantidad de transacciones nuevas generadas.
    """
    fecha = hoy or date.today()
    generadas = 0
    vencidas = 0

    async with AsyncSessionLocal() as session:
        try:
            stmt = (
                select(Transaccion)
                .where(
                    Transaccion.es_recurrente.is_(True),
                    Transaccion.fecha_vencimiento == fecha,
                    Transaccion.estado != EstadoTransaccion.cancelado,
                )
                .with_for_update()
            )
            vencidas = list((await session.scalars(stmt)).all())

            for transaccion in vencidas:
                if await generar_siguiente_ocurrencia(session, transaccion) is not None:
                    generadas += 1

            await session.commit()
        except Exception:
            await session.rollback()
            logger.exception("Error al procesar las transacciones recurrentes.")
            raise

    logger.info(
        "Recurrencias %s: %s vencidas, %s nuevas generadas.",
        fecha,
        len(vencidas),
        generadas,
    )
    return generadas


def start_scheduler() -> AsyncIOScheduler:
    """Registra el job diario y arranca APScheduler sobre el event loop actual."""
    if not settings.SCHEDULER_ENABLED:
        logger.info("Scheduler deshabilitado (SCHEDULER_ENABLED=false).")
        return scheduler
    if scheduler.running:
        return scheduler

    scheduler.add_job(
        procesar_transacciones_recurrentes,
        trigger=CronTrigger(
            hour=settings.RECURRENCE_HOUR, minute=settings.RECURRENCE_MINUTE
        ),
        id=JOB_ID,
        name="Generar transacciones recurrentes",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
        misfire_grace_time=3600,
    )
    scheduler.start()
    logger.info(
        "Scheduler iniciado: job '%s' diario a las %02d:%02d.",
        JOB_ID,
        settings.RECURRENCE_HOUR,
        settings.RECURRENCE_MINUTE,
    )
    return scheduler


def shutdown_scheduler() -> None:
    """Detiene APScheduler de forma limpia."""
    if scheduler.running:
        scheduler.shutdown(wait=False)
        logger.info("Scheduler detenido.")
