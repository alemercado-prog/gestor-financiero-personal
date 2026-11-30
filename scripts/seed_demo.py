"""Datos de demostración para evaluar todas las pantallas y reportes.

Uso (desde la raíz del proyecto):

    python -m scripts.seed_demo            # crea el usuario demo y sus datos
    python -m scripts.seed_demo --reset    # borra los datos del usuario demo y los regenera

Todo se crea con los servicios de la aplicación (``app.services``), así que se
respetan las reglas de negocio: saldos, abonos, cashback y mora. No modifica
migraciones ni el esquema. Los datos son deterministas (semilla fija); las
fechas se calculan hacia atrás desde hoy (últimos 6 meses).
"""

from __future__ import annotations

import argparse
import asyncio
import random
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import delete, func, select, update

from app.core.security import hash_password
from app.db.session import AsyncSessionLocal, engine
from app.models import (
    Categoria,
    Cuenta,
    CuentaCredito,
    DetalleTransaccion,
    FrecuenciaRecurrencia,
    Moneda,
    TipoMovimiento,
    Transaccion,
)
from app.models.enums import EstadoCuenta, TipoCategoria, TipoCuenta
from app.schemas.auth import UserCreate
from app.schemas.categoria import CategoriaCreate
from app.schemas.cuenta import CuentaCreate, CuentaCreditoCreate, MonedaCreate
from app.schemas.transaccion import (
    AbonoCreate,
    DetalleTransaccionCreate,
    PagoTarjetaCreate,
    TransaccionCreate,
    TransferenciaCreate,
)
from app.services import (
    auth_service,
    categoria_service,
    cuenta_service,
    reporte_service,
    transaccion_service,
)

CORREO = "demo@demo.com"
PASSWORD = "Demo1234"
NOMBRE = "Usuario Demo"

HOY = datetime.now().replace(microsecond=0)
MESES = 6
# Variación mensual de los gastos variables (cada mes termina con totales distintos).
FACTOR = [0.85, 1.15, 0.95, 1.35, 0.90, 1.10]

rng = random.Random(20260101)

# Cuentas del demo: clave -> (nombre, tipo, moneda)
CUENTAS = {
    "efectivo": ("Efectivo", TipoCuenta.efectivo, "PYG"),
    "banco": ("Banco Familiar", TipoCuenta.debito, "PYG"),
    "ahorros": ("Ahorros", TipoCuenta.inversion, "PYG"),
    "usd": ("Cuenta en dólares", TipoCuenta.debito, "USD"),
    "vieja": ("Cuenta antigua", TipoCuenta.debito, "PYG"),
    "tarjeta_a": ("Visa Platinum", TipoCuenta.credito, "PYG"),
    "tarjeta_b": ("Mastercard Gold", TipoCuenta.credito, "PYG"),
}
TARJETAS = {
    "tarjeta_a": CuentaCreditoCreate(limite_credito=Decimal("6000000"), dia_corte=20, dia_pago_limite=5),
    "tarjeta_b": CuentaCreditoCreate(limite_credito=Decimal("8000000"), dia_corte=10, dia_pago_limite=28),
}
# Opciones por defecto del saldo inicial de cada cuenta (se suman a lo necesario
# para que nunca quede en negativo).
COLCHON = {
    "efectivo": Decimal("300000"),
    "banco": Decimal("2500000"),
    "ahorros": Decimal("8000000"),
    "usd": Decimal("1200"),
    "vieja": Decimal("150000"),
}

# Árbol de categorías: (nombre, tipo, [hijas])
ARBOL = [
    ("Alimentación", "gasto", ["Supermercado", "Restaurantes"]),
    ("Transporte", "gasto", ["Combustible", "Taxi"]),
    ("Vivienda", "gasto", ["Alquiler", "Servicios"]),
    ("Salud", "gasto", []),
    ("Ocio", "gasto", []),
    ("Educación", "gasto", []),
    ("Sueldo", "ingreso", []),
    ("Freelance", "ingreso", []),
    ("Otros", "ingreso", []),
]


# --------------------------------------------------------------------------- #
# Utilidades de fechas y montos
# --------------------------------------------------------------------------- #
def gs(valor: float) -> Decimal:
    """Guaraníes redondeados al millar."""
    return Decimal(int(round(float(valor) / 1000.0)) * 1000).quantize(Decimal("0.01"))


def usd(valor: float) -> Decimal:
    return Decimal(str(round(float(valor), 2))).quantize(Decimal("0.01"))


def _mes(k: int) -> tuple[int, int]:
    """Año y mes del k-ésimo mes (0 = hace 5 meses, 5 = el mes actual)."""
    m = HOY.month - (MESES - 1) + k
    return HOY.year + (m - 1) // 12, (m - 1) % 12 + 1


def fecha(k: int, dia: int, hora: int | None = None) -> datetime:
    """Fecha dentro del mes k; nunca en el futuro."""
    y, m = _mes(k)
    d = max(1, round(dia * HOY.day / 28)) if k == MESES - 1 else min(dia, 28)
    f = datetime(y, m, min(d, 28), hora if hora is not None else rng.randint(8, 21), rng.choice([0, 10, 25, 40, 55]))
    if f > HOY:
        f = HOY - timedelta(minutes=rng.randint(10, 300))
    return f


def etiqueta_mes(f: datetime) -> str:
    return f"{f.year:04d}-{f.month:02d}"


def proximo_mes(dia: int) -> date:
    y, m = _mes(MESES - 1)
    m += 1
    if m > 12:
        y, m = y + 1, 1
    return date(y, m, dia)


# --------------------------------------------------------------------------- #
# Plan de operaciones (se arma primero y se ejecuta ordenado por fecha)
# --------------------------------------------------------------------------- #
OPS: list[dict] = []


def op(kind: str, f: datetime, **kw) -> dict:
    registro = {"kind": kind, "f": f, "seq": len(OPS), **kw}
    OPS.append(registro)
    return registro


def mov(tipo, f, cat, desc, pagos, total=None, **kw):
    """Gasto o ingreso; ``pagos`` = [(clave_cuenta, monto)]."""
    total = total if total is not None else sum((m for _, m in pagos), Decimal("0"))
    return op("mov", f, tipo=tipo, cat=cat, desc=desc, pagos=pagos, total=total, **kw)


def pagador(monto: Decimal, p_efectivo: float = 0.4) -> str:
    return "efectivo" if (monto < 120000 or rng.random() < p_efectivo) else "banco"


def plan_ingresos() -> None:
    for k in range(MESES):
        sueldo = Decimal("7500000") if k < 3 else Decimal("8000000")
        mov("ingreso", fecha(k, 1, 9), "Sueldo", "Sueldo mensual", [("banco", sueldo)])
    # Freelance en PYG: distinta cantidad e importes por mes.
    cantidad = [1, 2, 1, 3, 1, 2]
    for k in range(MESES):
        for i in range(cantidad[k]):
            monto = gs(rng.uniform(800000, 2200000) * (0.8 + 0.1 * k))
            destino = "banco" if rng.random() < 0.7 else "efectivo"
            mov("ingreso", fecha(k, rng.randint(6, 26)), "Freelance", rng.choice(
                ["Diseño de logotipo", "Desarrollo web", "Consultoría", "Mantenimiento de sitio"]), [(destino, monto)])
    for k, monto in [(1, 420), (3, 550), (5, 380)]:
        mov("ingreso", fecha(k, 16), "Freelance", "Proyecto para cliente del exterior", [("usd", usd(monto))])
    mov("ingreso", fecha(2, 14), "Otros", "Venta de artículos usados", [("efectivo", gs(650000))])
    mov("ingreso", fecha(4, 20), "Otros", "Regalo de cumpleaños", [("efectivo", gs(300000))])


def plan_gastos_fijos() -> None:
    for k in range(MESES):
        mov("gasto", fecha(k, 5, 10), "Alquiler", "Alquiler departamento", [("banco", gs(2200000))])
        mov("gasto", fecha(k, 8, 11), "Servicios", "Internet hogar", [("banco", gs(189000))])
        mov("gasto", fecha(k, 12, 12), "Servicios", "Factura de luz (ANDE)", [("banco", gs(rng.uniform(220000, 480000) * FACTOR[k]))])
        mov("gasto", fecha(k, 13, 12), "Servicios", "Agua (ESSAP)", [("efectivo", gs(rng.uniform(60000, 90000)))])
        if k >= 1:
            mov("gasto", fecha(k, 10, 15), "Educación", "Cuota del posgrado", [("banco", gs(550000))])
    # Suscripción semanal: últimas 8 semanas.
    for i in range(5, -1, -1):
        f = (HOY - timedelta(days=7 * i)).replace(hour=9, minute=0, second=0)
        f = min(f, HOY - timedelta(minutes=5))
        mov("gasto", f, "Ocio", "Suscripción semanal (streaming)", [("banco", gs(35000))])
    # Suscripciones y compras en dólares.
    for k in range(MESES):
        mov("gasto", fecha(k, 3, 8), "Ocio", "Suscripción de software", [("usd", usd(15.99))])
    mov("gasto", fecha(2, 19), "Educación", "Libros técnicos (compra online)", [("usd", usd(64.5))])
    mov("gasto", fecha(4, 23), "Ocio", "Auriculares (compra online)", [("usd", usd(89))])


def plan_gastos_variables() -> None:
    for k in range(MESES):
        f_ = FACTOR[k]
        for _ in range(rng.randint(2, 3)):
            m = gs(rng.uniform(180000, 420000) * f_)
            mov("gasto", fecha(k, rng.randint(1, 28)), "Supermercado", rng.choice(
                ["Compra semanal", "Supermercado Stock", "Compra del mes", "Reposición de despensa"]),
                [(pagador(m, 0.35), m)])
        for _ in range(rng.randint(1, 2)):
            m = gs(rng.uniform(70000, 220000) * f_)
            mov("gasto", fecha(k, rng.randint(1, 28)), "Restaurantes", rng.choice(
                ["Almuerzo", "Cena con amigos", "Pizzería", "Hamburguesas", "Café y desayuno"]),
                [(pagador(m, 0.6), m)])
        for _ in range(rng.randint(1, 2)):
            m = gs(rng.uniform(150000, 260000) * f_)
            mov("gasto", fecha(k, rng.randint(1, 28)), "Combustible", "Carga de combustible", [(pagador(m, 0.3), m)])
        for _ in range(rng.randint(1, 2)):
            m = gs(rng.uniform(25000, 70000))
            mov("gasto", fecha(k, rng.randint(1, 28)), "Taxi", rng.choice(["Taxi", "Bolt", "Uber"]), [("efectivo", m)])
        if k in (0, 2, 3, 5) or rng.random() < 0.4:
            m = gs(rng.uniform(120000, 450000) * f_)
            mov("gasto", fecha(k, rng.randint(1, 28)), "Salud", rng.choice(
                ["Farmacia", "Consulta médica", "Análisis clínicos"]), [(pagador(m, 0.3), m)])
        for _ in range(1):
            m = gs(rng.uniform(80000, 350000) * f_)
            mov("gasto", fecha(k, rng.randint(1, 28)), "Ocio", rng.choice(
                ["Cine", "Salida con amigos", "Videojuego", "Partido de fútbol"]), [(pagador(m, 0.5), m)])
    # Gasto con cashback en una cuenta de débito (5%).
    cb = mov("gasto", fecha(3, 17), "Combustible", "Combustible con descuento", [("banco", gs(260000))], ref="comb_banco")
    mov("ingreso", cb["f"] + timedelta(days=2), "Otros", "Cashback combustible", [("banco", gs(13000))], padre="comb_banco")


def plan_divididos() -> None:
    d = Decimal
    mov("gasto", fecha(0, 12, 21), "Restaurantes", "Cena de cumpleaños (compartida)", [("efectivo", d(180000)), ("banco", d(300000))])
    mov("gasto", fecha(1, 18, 11), "Supermercado", "Compra mensual grande", [("banco", d(700000)), ("tarjeta_b", d(450000))])
    mov("gasto", fecha(2, 9, 16), "Ocio", "Regalo familiar", [("efectivo", d(200000)), ("banco", d(220000)), ("ahorros", d(200000))])
    mov("gasto", fecha(3, 22, 10), "Combustible", "Service del auto y combustible", [("banco", d(650000)), ("tarjeta_a", d(240000))])
    mov("gasto", fecha(4, 15, 18), "Salud", "Consulta médica y estudios", [("banco", d(400000)), ("efectivo", d(160000)), ("tarjeta_b", d(200000))])
    mov("gasto", fecha(5, 4, 14), "Educación", "Útiles y cuota extra", [("efectivo", d(140000)), ("banco", d(400000))])
    mov("gasto", fecha(5, 14, 20), "Restaurantes", "Cena con amigos", [("banco", d(200000)), ("efectivo", d(150000))])


def plan_tarjetas() -> None:
    d = Decimal
    # Visa (límite 6.000.000): termina cerca del límite.
    compras_a = [
        (0, 7, "Supermercado", "Stock supermercado", 520000), (0, 21, "Restaurantes", "Cena de trabajo", 310000),
        (1, 11, "Ocio", "Entradas de concierto", 780000),
        (2, 6, "Salud", "Tratamiento odontológico", 950000),
        (3, 8, "Combustible", "Carga de combustible", 280000), (3, 25, "Ocio", "Viaje de fin de semana", 1350000),
        (4, 9, "Supermercado", "Compra mensual", 410000), (4, 24, "Ocio", "Muebles de jardín", 520000),
        (5, 5, "Restaurantes", "Almuerzo de negocios", 380000), (5, 19, "Servicios", "Reparación de electrodoméstico", 690000),
    ]
    for k, dia, cat, desc, m in compras_a:
        mov("gasto", fecha(k, dia), cat, desc, [("tarjeta_a", d(m))])
    cena = mov("gasto", fecha(2, 24, 21), "Restaurantes", "Cena de aniversario", [("tarjeta_a", d(640000))], ref="cena_a")
    mov("ingreso", cena["f"] + timedelta(days=2), "Otros", "Cashback tarjeta Visa", [("tarjeta_a", d(19000))], padre="cena_a")
    # Curso en cuotas (Visa): 400.000 al comprar y una cuota de 400.000 después.
    venc_curso = fecha(3, 10).date()
    mov("gasto", fecha(1, 20), "Educación", "Curso online en cuotas", [("tarjeta_a", d(400000))],
        total=d(1200000), ref="curso", venc=venc_curso)
    op("abono", fecha(3, 12), padre="curso", cuenta="tarjeta_a", monto=d(400000), interes=None)
    op("pago_tarjeta", fecha(2, 26, 12), origen="banco", tarjeta="tarjeta_a", monto=d(1000000), desc="Pago tarjeta Visa")
    op("pago_tarjeta", fecha(4, 26, 12), origen="banco", tarjeta="tarjeta_a", monto=d(1000000), desc="Pago tarjeta Visa")

    # Mastercard (límite 8.000.000).
    compras_b = [
        (0, 9, "Supermercado", "Compra del mes", 610000), (0, 23, "Ocio", "Suscripciones anuales", 360000),
        (3, 15, "Restaurantes", "Cena familiar", 290000),
        (4, 13, "Combustible", "Carga de combustible", 310000),
        (5, 8, "Supermercado", "Compra semanal", 520000), (5, 21, "Ocio", "Salida de fin de semana", 240000),
    ]
    for k, dia, cat, desc, m in compras_b:
        mov("gasto", fecha(k, dia), cat, desc, [("tarjeta_b", d(m))])
    super_b = mov("gasto", fecha(2, 16, 19), "Supermercado", "Supermercado con promoción", [("tarjeta_b", d(780000))], ref="super_b")
    mov("ingreso", super_b["f"] + timedelta(days=2), "Otros", "Cashback tarjeta Mastercard", [("tarjeta_b", d(23000))], padre="super_b")
    # Heladera en 3 cuotas de 800.000.
    mov("gasto", fecha(1, 14), "Servicios", "Heladera en 3 cuotas", [("tarjeta_b", d(800000))],
        total=d(2400000), ref="heladera", venc=fecha(3, 10).date())
    op("abono", fecha(2, 12), padre="heladera", cuenta="tarjeta_b", monto=d(800000), interes=None)
    op("abono", fecha(3, 12), padre="heladera", cuenta="tarjeta_b", monto=d(800000), interes=None)
    # Celular en 6 cuotas de 500.000: una cuota en mora (con recargo) y saldo pendiente.
    mov("gasto", fecha(1, 15), "Ocio", "Celular en 6 cuotas", [("tarjeta_b", d(500000))],
        total=d(3000000), ref="celular", venc=fecha(4, 10).date())
    op("abono", fecha(2, 13), padre="celular", cuenta="tarjeta_b", monto=d(500000), interes=None)
    op("abono", fecha(3, 13), padre="celular", cuenta="tarjeta_b", monto=d(500000), interes=None)
    op("abono", fecha(4, 18), padre="celular", cuenta="tarjeta_b", monto=d(500000), interes=d(45000))
    op("pago_tarjeta", fecha(3, 27, 12), origen="banco", tarjeta="tarjeta_b", monto=d(1500000), desc="Pago tarjeta Mastercard")
    op("pago_tarjeta", fecha(5, 12, 12), origen="banco", tarjeta="tarjeta_b", monto=d(800000), desc="Pago tarjeta Mastercard")


def plan_transferencias() -> None:
    d = Decimal
    for k in range(MESES):
        op("transf", fecha(k, 26, 10), origen="banco", destino="ahorros", monto=gs(rng.uniform(700000, 1200000)), desc="Ahorro mensual")
    op("transf", fecha(1, 4, 9), origen="banco", destino="efectivo", monto=d(800000), desc="Retiro de cajero")
    op("transf", fecha(3, 3, 9), origen="banco", destino="efectivo", monto=d(600000), desc="Retiro de cajero")
    op("transf", fecha(4, 6, 10), origen="ahorros", destino="banco", monto=d(1500000), desc="Fondos para gastos del mes")
    # Entre PYG y USD: la regla de negocio exige misma moneda; se intenta igual.
    op("transf", fecha(2, 20, 10), origen="banco", destino="usd", monto=d(1500000), desc="Compra de dólares")
    op("transf", fecha(5, 3, 10), origen="usd", destino="banco", monto=usd(100), desc="Cambio de dólares")
    # Cuenta antigua (se desactiva al final).
    mov("ingreso", fecha(0, 5), "Freelance", "Trabajo cobrado en cuenta antigua", [("vieja", d(600000))])
    mov("gasto", fecha(0, 9), "Supermercado", "Compra en cuenta antigua", [("vieja", d(250000))])
    mov("gasto", fecha(1, 7), "Taxi", "Taxi", [("vieja", d(40000))])
    op("transf", fecha(1, 12, 10), origen="vieja", destino="banco", monto=d(300000), desc="Cierre de cuenta antigua")


def plan_recurrentes() -> None:
    """Plantillas recurrentes pendientes (próxima ocurrencia, sin pagos)."""
    ultimo_sem = HOY.date()
    for tipo, cat, desc, monto, freq, venc in [
        ("gasto", "Alquiler", "Alquiler departamento", gs(2200000), "mensual", proximo_mes(5)),
        ("gasto", "Servicios", "Internet hogar", gs(189000), "mensual", proximo_mes(8)),
        ("ingreso", "Sueldo", "Sueldo mensual", Decimal("8000000"), "mensual", proximo_mes(1)),
        ("gasto", "Ocio", "Suscripción semanal (streaming)", gs(35000), "semanal", ultimo_sem + timedelta(days=7)),
    ]:
        mov(tipo, HOY - timedelta(minutes=1), cat, desc, [], total=monto, freq=freq, venc=venc, rec=True)


def armar_plan() -> None:
    plan_ingresos()
    plan_gastos_fijos()
    plan_gastos_variables()
    plan_divididos()
    plan_tarjetas()
    plan_transferencias()
    plan_recurrentes()
    OPS.sort(key=lambda o: (o["f"], o["seq"]))


# --------------------------------------------------------------------------- #
# Saldos iniciales y ejecución
# --------------------------------------------------------------------------- #
def moneda_de(clave: str) -> str:
    return CUENTAS[clave][2]


def deltas(o: dict, refs_tipo: dict[str, str]) -> list[tuple[str, Decimal]]:
    """Efecto de una operación sobre los saldos (según las reglas de los servicios)."""
    if o["kind"] == "mov":
        signo = Decimal(1 if o["tipo"] == "ingreso" else -1)
        return [(c, signo * m) for c, m in o["pagos"]]
    if o["kind"] == "abono":
        return [(o["cuenta"], -o["monto"])]
    if o["kind"] == "transf":
        if moneda_de(o["origen"]) != moneda_de(o["destino"]):
            return []  # el servicio la rechazará
        return [(o["origen"], -o["monto"]), (o["destino"], o["monto"])]
    if o["kind"] == "pago_tarjeta":
        return [(o["origen"], -o["monto"]), (o["tarjeta"], o["monto"])]
    return []


def saldos_iniciales() -> dict[str, Decimal]:
    """Saldo de apertura que evita que una cuenta propia llegue a negativo."""
    corrido: dict[str, Decimal] = defaultdict(Decimal)
    minimo: dict[str, Decimal] = defaultdict(Decimal)
    for o in OPS:
        for cuenta, delta in deltas(o, {}):
            corrido[cuenta] += delta
            minimo[cuenta] = min(minimo[cuenta], corrido[cuenta])
    abre: dict[str, Decimal] = {}
    for clave, (_, tipo, _) in CUENTAS.items():
        if tipo == TipoCuenta.credito:
            abre[clave] = Decimal("0.00")
            continue
        necesario = -minimo[clave]
        base = COLCHON[clave]
        total = necesario + base
        paso = Decimal("100000") if moneda_de(clave) == "PYG" else Decimal("50")
        abre[clave] = (total / paso).to_integral_value(rounding="ROUND_CEILING") * paso
    return {k: v.quantize(Decimal("0.01")) for k, v in abre.items()}


class Contexto:
    """Estado compartido durante la siembra."""

    def __init__(self) -> None:
        self.cuentas: dict[str, int] = {}
        self.categorias: dict[str, int] = {}
        self.tipos: dict[str, int] = {}
        self.frecuencias: dict[str, int] = {}
        self.id_moneda: dict[str, int] = {}
        self.simbolo: dict[str, str] = {}
        self.refs: dict[str, int] = {}
        self.ref_info: dict[str, tuple[str, str, str]] = {}  # ref -> (mes, tipo, categoría)
        self.contadores: Counter = Counter()
        self.saldo: dict[str, Decimal] = {}
        # Libro mayor esperado para verificar los reportes.
        self.mensual: dict[tuple[str, str, str], Decimal] = defaultdict(Decimal)  # (mes, moneda, tipo)
        self.por_cat: dict[tuple[str, str], Decimal] = defaultdict(Decimal)  # (tipo, categoría)
        self.consumo_tarjeta: dict[str, Decimal] = defaultdict(Decimal)
        self.pagos_tarjeta: dict[str, Decimal] = defaultdict(Decimal)


async def asegurar_moneda(session, ctx: Contexto, clave: str, nombre: str, simbolo: str, alias: tuple[str, ...]) -> None:
    existentes = await cuenta_service.list_monedas(session)
    for m in existentes:
        if m.simbolo in alias or m.nombre.lower().startswith(nombre.lower()[:5]):
            ctx.id_moneda[clave], ctx.simbolo[clave] = m.id_moneda, m.simbolo
            ctx.contadores["monedas reutilizadas"] += 1
            return
    nueva = await cuenta_service.create_moneda(session, MonedaCreate(nombre=nombre, simbolo=simbolo))
    ctx.id_moneda[clave], ctx.simbolo[clave] = nueva.id_moneda, nueva.simbolo
    ctx.contadores["monedas creadas"] += 1


async def cargar_catalogos(session, ctx: Contexto) -> None:
    for t in (await session.scalars(select(TipoMovimiento))).all():
        ctx.tipos[t.nombre] = t.id_tipo_movimiento
    for f in (await session.scalars(select(FrecuenciaRecurrencia))).all():
        ctx.frecuencias[f.nombre] = f.id_frecuencia
    faltan = [n for n in ("ingreso", "gasto", "transferencia") if n not in ctx.tipos]
    faltan += [n for n in ("mensual", "semanal") if n not in ctx.frecuencias]
    if faltan:
        raise SystemExit(f"Faltan datos de catálogo ({', '.join(faltan)}). ¿Corriste 'alembic upgrade head'?")


async def crear_categorias(session, uid: int, ctx: Contexto) -> None:
    for nombre, tipo, hijas in ARBOL:
        padre = await categoria_service.crear_categoria(session, uid, CategoriaCreate(nombre=nombre, tipo=tipo))
        ctx.categorias[nombre] = padre.id_categoria
        ctx.contadores["categorías raíz"] += 1
        for hija in hijas:
            h = await categoria_service.crear_categoria(
                session, uid, CategoriaCreate(nombre=hija, tipo=tipo, id_categoria_padre=padre.id_categoria))
            ctx.categorias[hija] = h.id_categoria
            ctx.contadores["subcategorías"] += 1


async def crear_cuentas(session, uid: int, ctx: Contexto, abre: dict[str, Decimal]) -> None:
    for clave, (nombre, tipo, mon) in CUENTAS.items():
        datos = CuentaCreate(
            id_moneda=ctx.id_moneda[mon], nombre=nombre, tipo_cuenta=tipo,
            saldo_actual=abre[clave], cuenta_credito=TARJETAS.get(clave),
        )
        cuenta = await cuenta_service.create_cuenta(session, uid, datos)
        ctx.cuentas[clave] = cuenta.id_cuenta
        ctx.saldo[clave] = abre[clave]
        ctx.contadores["tarjetas de crédito" if tipo == TipoCuenta.credito else "cuentas"] += 1


def _acumular(ctx: Contexto, mes: str, tipo: str, cat: str, pagos: list[tuple[str, Decimal]]) -> None:
    for cuenta, monto in pagos:
        ctx.mensual[(mes, moneda_de(cuenta), tipo)] += monto
        ctx.por_cat[(tipo, cat)] += monto
        if tipo == "gasto" and CUENTAS[cuenta][1] == TipoCuenta.credito:
            ctx.consumo_tarjeta[cuenta] += monto
        ctx.saldo[cuenta] += monto if tipo == "ingreso" else -monto


async def ejecutar(session, uid: int, ctx: Contexto) -> None:
    for o in OPS:
        f: datetime = o["f"]
        kind = o["kind"]
        if kind == "mov":
            pagos = o["pagos"]
            datos = TransaccionCreate(
                id_categoria=ctx.categorias[o["cat"]],
                id_tipo_movimiento=ctx.tipos[o["tipo"]],
                monto_total=o["total"],
                descripcion=o["desc"],
                fecha_movimiento=f,
                fecha_vencimiento=o.get("venc"),
                id_frecuencia=ctx.frecuencias[o["freq"]] if o.get("freq") else None,
                es_recurrente=bool(o.get("rec")),
                id_transaccion_padre=ctx.refs.get(o["padre"]) if o.get("padre") else None,
                detalles=[
                    DetalleTransaccionCreate(id_cuenta=ctx.cuentas[c], monto_parcial=m, fecha_pago=f)
                    for c, m in pagos
                ],
            )
            tx = await transaccion_service.crear_transaccion(session, uid, datos)
            mes = etiqueta_mes(f)
            if o.get("ref"):
                ctx.refs[o["ref"]] = tx.id_transaccion
                ctx.ref_info[o["ref"]] = (mes, o["tipo"], o["cat"])
            _acumular(ctx, mes, o["tipo"], o["cat"], pagos)
            ctx.contadores[f"transacciones ({o['tipo']})"] += 1
            if len(pagos) >= 2:
                ctx.contadores["pagos divididos"] += 1
            if o.get("rec"):
                ctx.contadores["recurrentes (plantillas)"] += 1
            if o.get("padre"):
                ctx.contadores["cashback"] += 1
            if any(CUENTAS[c][1] == TipoCuenta.credito for c, _ in pagos) and o["tipo"] == "gasto":
                ctx.contadores["compras con tarjeta"] += 1
        elif kind == "abono":
            datos = AbonoCreate(
                id_cuenta=ctx.cuentas[o["cuenta"]], monto_parcial=o["monto"],
                monto_interes=o["interes"], fecha_pago=f,
            )
            await transaccion_service.abonar_transaccion(session, uid, ctx.refs[o["padre"]], datos)
            mes, tipo, cat = ctx.ref_info[o["padre"]]
            _acumular(ctx, mes, tipo, cat, [(o["cuenta"], o["monto"])])
            ctx.contadores["abonos"] += 1
            if o["interes"]:
                ctx.contadores["cuotas en mora (con recargo)"] += 1
        elif kind == "transf":
            datos = TransferenciaCreate(
                id_cuenta_origen=ctx.cuentas[o["origen"]], id_cuenta_destino=ctx.cuentas[o["destino"]],
                monto=o["monto"], descripcion=o["desc"], fecha_movimiento=f,
            )
            try:
                await transaccion_service.crear_transferencia(session, uid, datos)
            except transaccion_service.MonedaDistintaError:
                await session.rollback()
                ctx.contadores["transferencias PYG↔USD rechazadas por regla de negocio"] += 1
                continue
            ctx.saldo[o["origen"]] -= o["monto"]
            ctx.saldo[o["destino"]] += o["monto"]
            ctx.contadores["transferencias"] += 1
        elif kind == "pago_tarjeta":
            datos = PagoTarjetaCreate(
                id_cuenta_origen=ctx.cuentas[o["origen"]], monto=o["monto"],
                descripcion=o["desc"], fecha_movimiento=f,
            )
            await transaccion_service.crear_pago_tarjeta(session, uid, ctx.cuentas[o["tarjeta"]], datos)
            ctx.saldo[o["origen"]] -= o["monto"]
            ctx.saldo[o["tarjeta"]] += o["monto"]
            ctx.pagos_tarjeta[o["tarjeta"]] += o["monto"]
            ctx.contadores["pagos de tarjeta"] += 1
    # Borrado lógico de la cuenta antigua (ya no admite movimientos).
    await cuenta_service.deactivate_cuenta(session, uid, ctx.cuentas["vieja"])
    ctx.contadores["cuentas inactivas"] += 1


# --------------------------------------------------------------------------- #
# Usuario demo
# --------------------------------------------------------------------------- #
async def borrar_datos(session, uid: int) -> None:
    """Borra solo los datos del usuario demo (el usuario y las monedas se conservan)."""
    ids_tx = select(Transaccion.id_transaccion).where(Transaccion.id_usuario == uid)
    await session.execute(update(Transaccion).where(Transaccion.id_usuario == uid).values(id_transaccion_padre=None))
    await session.execute(delete(DetalleTransaccion).where(DetalleTransaccion.id_transaccion.in_(ids_tx)))
    await session.execute(delete(Transaccion).where(Transaccion.id_usuario == uid))
    ids_cta = select(Cuenta.id_cuenta).where(Cuenta.id_usuario == uid)
    await session.execute(delete(CuentaCredito).where(CuentaCredito.id_cuenta.in_(ids_cta)))
    await session.execute(delete(Cuenta).where(Cuenta.id_usuario == uid))
    await session.execute(update(Categoria).where(Categoria.id_usuario == uid).values(id_categoria_padre=None))
    await session.execute(delete(Categoria).where(Categoria.id_usuario == uid))
    await session.commit()


# --------------------------------------------------------------------------- #
# Verificación contra los reportes
# --------------------------------------------------------------------------- #
async def verificar(session, uid: int, ctx: Contexto) -> bool:
    ok = True

    def chequeo(nombre: str, esperado, obtenido) -> None:
        nonlocal ok
        bien = Decimal(esperado) == Decimal(obtenido)
        ok &= bien
        if not bien:
            print(f"  DIFERENCIA en {nombre}: esperado {esperado}, reporte {obtenido}")

    print("\nVerificación de reportes contra lo sembrado:")
    simbolo_a_clave = {v: k for k, v in ctx.simbolo.items()}

    mensual = await reporte_service.mensual(session, uid)
    visto = {(m.mes, simbolo_a_clave[m.simbolo]): m for m in mensual.meses}
    for (mes, mon, tipo), esperado in ctx.mensual.items():
        item = visto.get((mes, mon))
        obtenido = (item.ingresos if tipo == "ingreso" else item.gastos) if item else Decimal(0)
        chequeo(f"mensual {mes} {mon} {tipo}", esperado, obtenido)
    print(f"  mensual: {len(mensual.meses)} filas mes/moneda, {len({m.mes for m in mensual.meses})} meses")

    resumen = await reporte_service.resumen(session, uid)
    for r in resumen.monedas:
        clave = simbolo_a_clave[r.simbolo]
        chequeo(f"resumen {clave} ingresos", sum(v for (m, c, t), v in ctx.mensual.items() if c == clave and t == "ingreso"), r.ingresos)
        chequeo(f"resumen {clave} gastos", sum(v for (m, c, t), v in ctx.mensual.items() if c == clave and t == "gasto"), r.gastos)
    print(f"  resumen: {len(resumen.monedas)} monedas")

    for tipo in (TipoCategoria.gasto, TipoCategoria.ingreso):
        rep = await reporte_service.por_categoria(session, uid, tipo=tipo)
        for c in rep.categorias:
            chequeo(f"categoría {tipo.value}/{c.nombre}", ctx.por_cat[(tipo.value, c.nombre)], c.total)
        print(f"  por-categoría ({tipo.value}): {len(rep.categorias)} categorías, total {rep.total}")

    saldos = await reporte_service.saldos(session, uid)
    for c in saldos.cuentas:
        clave = next(k for k, v in ctx.cuentas.items() if v == c.id_cuenta)
        chequeo(f"saldo {clave}", ctx.saldo[clave], c.saldo_actual)
    print(f"  saldos: {len(saldos.cuentas)} cuentas, totales {[(t.simbolo, str(t.total)) for t in saldos.totales_por_moneda]}")

    tarjetas = await reporte_service.tarjetas(session, uid)
    for t in tarjetas.tarjetas:
        clave = next(k for k, v in ctx.cuentas.items() if v == t.id_cuenta)
        chequeo(f"tarjeta {clave} deuda", -ctx.saldo[clave], t.deuda)
        chequeo(f"tarjeta {clave} consumo", ctx.consumo_tarjeta[clave], t.consumo_periodo)
        chequeo(f"tarjeta {clave} pagos", ctx.pagos_tarjeta[clave], t.pagos_periodo)
        uso = (t.deuda / t.limite_credito * 100) if t.limite_credito else 0
        print(f"  tarjeta {t.nombre}: deuda {t.deuda} de {t.limite_credito} ({uso:.0f}% usado), disponible {t.disponible}")
    print("  RESULTADO:", "todo coherente" if ok else "hay diferencias (ver arriba)")
    return ok


async def resumen_final(session, uid: int, ctx: Contexto) -> None:
    async def cuenta(modelo, *filtros) -> int:
        return int(await session.scalar(select(func.count()).select_from(modelo).where(*filtros)) or 0)

    print("\nResumen de datos del usuario demo")
    print("-" * 52)
    print(f"  Monedas usadas:        {ctx.simbolo['PYG']} y {ctx.simbolo['USD']}")
    print(f"  Cuentas (en total):    {await cuenta(Cuenta, Cuenta.id_usuario == uid)}")
    print(f"  Categorías:            {await cuenta(Categoria, Categoria.id_usuario == uid)}")
    print(f"  Transacciones:         {await cuenta(Transaccion, Transaccion.id_usuario == uid)}")
    print(f"  Detalles de pago:      {await cuenta(DetalleTransaccion, DetalleTransaccion.id_transaccion.in_(select(Transaccion.id_transaccion).where(Transaccion.id_usuario == uid)))}")
    print("  Desglose de lo creado en esta corrida:")
    for nombre in sorted(ctx.contadores):
        print(f"    - {nombre}: {ctx.contadores[nombre]}")
    print("-" * 52)
    print(f"  Usuario: {CORREO}   Contraseña: {PASSWORD}")


async def main(reset: bool) -> int:
    ctx = Contexto()
    async with AsyncSessionLocal() as session:
        usuario = await auth_service.get_user_by_email(session, CORREO)
        if usuario is not None and not reset:
            print(f"El usuario demo ({CORREO}) ya existe; no se creó nada. Usá --reset para regenerar sus datos.")
            return 0

        if usuario is not None:
            print("Borrando los datos anteriores del usuario demo...")
            await borrar_datos(session, usuario.id_usuario)
            usuario.password_hash = await hash_password(PASSWORD)
            usuario.estado_cuenta = EstadoCuenta.activo
            await session.commit()
        else:
            usuario = await auth_service.register_user(
                session, UserCreate(nombre=NOMBRE, correo=CORREO, password=PASSWORD))
            ctx.contadores["usuarios"] += 1
        uid = usuario.id_usuario

        await cargar_catalogos(session, ctx)
        await asegurar_moneda(session, ctx, "PYG", "Guaraní", "₲", ("₲", "Gs"))
        await asegurar_moneda(session, ctx, "USD", "Dólar", "US$", ("US$", "$", "USD"))
        armar_plan()
        abre = saldos_iniciales()

        print("Creando categorías, cuentas y movimientos...")
        await crear_categorias(session, uid, ctx)
        await crear_cuentas(session, uid, ctx, abre)
        await ejecutar(session, uid, ctx)
        await resumen_final(session, uid, ctx)
        coherente = await verificar(session, uid, ctx)
    return 0 if coherente else 1


def cli() -> int:
    parser = argparse.ArgumentParser(description="Siembra datos de demostración.")
    parser.add_argument("--reset", action="store_true", help="borra los datos del usuario demo y los regenera")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    async def correr() -> int:
        try:
            return await main(args.reset)
        finally:
            await engine.dispose()

    return asyncio.run(correr())


if __name__ == "__main__":
    sys.exit(cli())
