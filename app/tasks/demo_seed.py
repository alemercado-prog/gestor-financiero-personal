"""Siembra automática del usuario demo al arrancar el servidor.

Pensado para que cualquier PC (examen, presentación) abra la app con datos
listos: ``demo@demo.com`` / ``Demo1234``. Reutiliza ``scripts/seed_demo.py``,
que calcula todas las fechas hacia atrás desde el día de la corrida.

- Si el usuario demo no existe, lo crea con sus datos.
- Si existe pero sus movimientos quedaron viejos (más de ``DEMO_REFRESH_DAYS``
  días sin actividad), regenera SOLO los datos del demo con fechas al día.
- Si el demo tiene actividad reciente no se toca (por ejemplo, lo que se
  cargó a mano durante una demostración).

Se desactiva con ``DEMO_SEED_ON_STARTUP=false`` en el ``.env``.
"""

from __future__ import annotations

import contextlib
import io
import logging
from datetime import datetime, timedelta

from sqlalchemy import func, select

from app.core.config import settings
from app.db.session import AsyncSessionLocal
from app.models import Transaccion
from app.services import auth_service

logger = logging.getLogger("uvicorn.error")

CORREO_DEMO = "demo@demo.com"


async def _decidir() -> bool | None:
    """Devuelve ``False`` (crear), ``True`` (regenerar con --reset) o ``None`` (no hacer nada)."""
    async with AsyncSessionLocal() as session:
        usuario = await auth_service.get_user_by_email(session, CORREO_DEMO)
        if usuario is None:
            return False
        ultima = await session.scalar(
            select(func.max(Transaccion.fecha_movimiento)).where(
                Transaccion.id_usuario == usuario.id_usuario
            )
        )
    limite = datetime.now() - timedelta(days=settings.DEMO_REFRESH_DAYS)
    if ultima is None or ultima < limite:
        return True
    return None


async def asegurar_datos_demo() -> None:
    """Crea o refresca el usuario demo según corresponda. Nunca detiene el servidor."""
    if not settings.DEMO_SEED_ON_STARTUP:
        return
    try:
        reset = await _decidir()
        if reset is None:
            logger.info("Datos demo al día (%s).", CORREO_DEMO)
            return
        logger.info(
            "Usuario demo: %s los datos (tarda unos segundos)...",
            "actualizando" if reset else "creando",
        )
        # Se importa acá (no al inicio) para que las fechas del seed se calculen hoy.
        from scripts import seed_demo

        salida = io.StringIO()  # el seed imprime un informe; la consola de Windows no siempre admite "₲"
        with contextlib.redirect_stdout(salida):
            codigo = await seed_demo.main(reset)
        if codigo == 0:
            logger.info("Datos demo listos: %s / %s", seed_demo.CORREO, seed_demo.PASSWORD)
        else:
            logger.warning("Datos demo creados con diferencias en la verificación de reportes.")
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "No se pudieron cargar los datos demo (%s: %s). "
            "Se puede reintentar con: python -m scripts.seed_demo --reset",
            exc.__class__.__name__,
            str(exc).splitlines()[0][:160] if str(exc) else "",
        )
