"""Lógica de negocio para Categorías jerárquicas y Tipos de Movimiento."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Categoria, TipoMovimiento
from app.models.enums import TipoCategoria
from app.schemas.categoria import (
    CategoriaCreate,
    CategoriaOut,
    CategoriaSugeridaOut,
    CategoriaUpdate,
    SugeridaItem,
    SugeridasResultado,
)


class CategoriaServiceError(Exception):
    """Error base del servicio de categorías."""


class CategoriaNotFoundError(CategoriaServiceError):
    """La categoría no existe o no pertenece al usuario."""


class CategoriaPadreNotFoundError(CategoriaServiceError):
    """La categoría padre indicada no existe o no pertenece al usuario."""


class CategoriaPadreInvalidoError(CategoriaServiceError):
    """La categoría padre no es compatible (distinto tipo)."""


class CategoriaConHijasError(CategoriaServiceError):
    """No se puede cambiar el tipo de una categoría que tiene subcategorías."""


class CategoriaSugeridaDesconocidaError(CategoriaServiceError):
    """La categoría pedida no pertenece al set de sugeridas."""


# --------------------------------------------------------------------------- #
# Tipos de Movimiento
# --------------------------------------------------------------------------- #
async def list_tipos_movimiento(session: AsyncSession) -> list[TipoMovimiento]:
    """Devuelve el catálogo normalizado de tipos de movimiento."""
    stmt = select(TipoMovimiento).order_by(TipoMovimiento.id_tipo_movimiento)
    return list((await session.scalars(stmt)).all())


# --------------------------------------------------------------------------- #
# Categorías
# --------------------------------------------------------------------------- #
def _a_salida(categoria: Categoria) -> CategoriaOut:
    """Convierte una entidad en su esquema de salida sin disparar lazy-loads."""
    return CategoriaOut(
        id_categoria=categoria.id_categoria,
        id_usuario=categoria.id_usuario,
        id_categoria_padre=categoria.id_categoria_padre,
        nombre=categoria.nombre,
        tipo=categoria.tipo,
        subcategorias=[],
    )


async def listar_arbol_categorias(
    session: AsyncSession, id_usuario: int
) -> list[CategoriaOut]:
    """Devuelve las categorías del usuario como árbol.

    Las categorías sin padre (o cuyo padre no pertenece al usuario) se exponen
    como raíces; cada nodo incluye su lista de subcategorías anidadas.
    """
    stmt = (
        select(Categoria)
        .where(Categoria.id_usuario == id_usuario)
        .order_by(Categoria.id_categoria)
    )
    categorias = list((await session.scalars(stmt)).all())

    nodos: dict[int, CategoriaOut] = {c.id_categoria: _a_salida(c) for c in categorias}
    raices: list[CategoriaOut] = []

    for categoria in categorias:
        nodo = nodos[categoria.id_categoria]
        padre = nodos.get(categoria.id_categoria_padre) if categoria.id_categoria_padre else None
        if padre is not None:
            padre.subcategorias.append(nodo)
        else:
            raices.append(nodo)

    return raices


async def crear_categoria(
    session: AsyncSession, id_usuario: int, data: CategoriaCreate
) -> CategoriaOut:
    """Crea una categoría de tipo ingreso o gasto (opcionalmente anidada).

    Raises:
        CategoriaPadreNotFoundError: Si el padre no existe o es de otro usuario.
        CategoriaPadreInvalidoError: Si el padre es de distinto tipo.
    """
    if data.id_categoria_padre is not None:
        padre = await session.get(Categoria, data.id_categoria_padre)
        if padre is None or padre.id_usuario != id_usuario:
            raise CategoriaPadreNotFoundError(data.id_categoria_padre)
        if padre.tipo != data.tipo:
            raise CategoriaPadreInvalidoError(
                f"La categoría padre es de tipo '{padre.tipo.value}' y la "
                f"subcategoría es de tipo '{data.tipo.value}'."
            )

    categoria = Categoria(
        id_usuario=id_usuario,
        id_categoria_padre=data.id_categoria_padre,
        nombre=data.nombre,
        tipo=data.tipo,
    )
    session.add(categoria)
    await session.commit()
    await session.refresh(categoria)
    return _a_salida(categoria)


async def _ids_descendientes(
    session: AsyncSession, id_usuario: int, id_categoria: int
) -> set[int]:
    """Devuelve los ids de todas las subcategorías (recursivo)."""
    categorias = list(
        (
            await session.scalars(
                select(Categoria).where(Categoria.id_usuario == id_usuario)
            )
        ).all()
    )
    hijos: dict[int | None, list[int]] = {}
    for c in categorias:
        hijos.setdefault(c.id_categoria_padre, []).append(c.id_categoria)

    descendientes: set[int] = set()
    pila = list(hijos.get(id_categoria, []))
    while pila:
        actual = pila.pop()
        if actual in descendientes:
            continue
        descendientes.add(actual)
        pila.extend(hijos.get(actual, []))
    return descendientes


async def update_categoria(
    session: AsyncSession, id_usuario: int, id_categoria: int, data: CategoriaUpdate
) -> CategoriaOut:
    """Edición parcial de una categoría (nombre, tipo y categoría padre).

    Raises:
        CategoriaNotFoundError: Si no existe o es de otro usuario.
        CategoriaConHijasError: Si se intenta cambiar el tipo teniendo subcategorías.
        CategoriaPadreNotFoundError / CategoriaPadreInvalidoError: Coherencia del padre.
    """
    categoria = await session.get(Categoria, id_categoria)
    if categoria is None or categoria.id_usuario != id_usuario:
        raise CategoriaNotFoundError(id_categoria)

    nuevo_tipo = data.tipo if data.tipo is not None else categoria.tipo

    if data.tipo is not None and data.tipo != categoria.tipo:
        hijas = await session.scalar(
            select(func.count())
            .select_from(Categoria)
            .where(Categoria.id_categoria_padre == id_categoria)
        )
        if hijas:
            raise CategoriaConHijasError(id_categoria)

    nuevo_padre_id = categoria.id_categoria_padre
    if data.quitar_padre:
        nuevo_padre_id = None
    elif data.id_categoria_padre is not None:
        nuevo_padre_id = data.id_categoria_padre

    if nuevo_padre_id is not None:
        if nuevo_padre_id == id_categoria:
            raise CategoriaPadreInvalidoError("Una categoría no puede ser su propio padre.")
        padre = await session.get(Categoria, nuevo_padre_id)
        if padre is None or padre.id_usuario != id_usuario:
            raise CategoriaPadreNotFoundError(nuevo_padre_id)
        if padre.tipo != nuevo_tipo:
            raise CategoriaPadreInvalidoError(
                f"La categoría padre es de tipo '{padre.tipo.value}' y la "
                f"categoría es de tipo '{nuevo_tipo.value}'."
            )
        if nuevo_padre_id in await _ids_descendientes(session, id_usuario, id_categoria):
            raise CategoriaPadreInvalidoError(
                "No se puede anidar una categoría dentro de una de sus subcategorías."
            )

    if data.nombre is not None:
        categoria.nombre = data.nombre
    categoria.tipo = nuevo_tipo
    categoria.id_categoria_padre = nuevo_padre_id

    session.add(categoria)
    await session.commit()
    await session.refresh(categoria)
    return _a_salida(categoria)


# --------------------------------------------------------------------------- #
# Categorías sugeridas
# --------------------------------------------------------------------------- #
# Set por defecto: (nombre, tipo, subcategorías). Es la única fuente de verdad;
# el front lo consulta con GET /categorias/sugeridas.
CATEGORIAS_SUGERIDAS: tuple[tuple[str, TipoCategoria, tuple[str, ...]], ...] = (
    ("Alimentación", TipoCategoria.gasto, ("Supermercado", "Restaurantes")),
    ("Transporte", TipoCategoria.gasto, ("Combustible", "Taxi")),
    ("Vivienda", TipoCategoria.gasto, ("Alquiler", "Servicios")),
    ("Salud", TipoCategoria.gasto, ()),
    ("Ocio", TipoCategoria.gasto, ()),
    ("Educación", TipoCategoria.gasto, ()),
    ("Ropa", TipoCategoria.gasto, ()),
    ("Suscripciones", TipoCategoria.gasto, ()),
    ("Sueldo", TipoCategoria.ingreso, ()),
    ("Freelance", TipoCategoria.ingreso, ()),
    ("Otros", TipoCategoria.ingreso, ()),
)


_Clave = tuple[str, TipoCategoria, str | None]


def _clave(nombre: str, tipo: TipoCategoria, padre: str | None = None) -> _Clave:
    """Clave de comparación: nombre + tipo + nombre del padre, sin distinguir mayúsculas.

    ``padre`` es ``None`` para las categorías principales.
    """
    return nombre.strip().casefold(), tipo, (padre.strip().casefold() if padre else None)


def listar_sugeridas() -> list[CategoriaSugeridaOut]:
    """Devuelve el set de categorías sugeridas por defecto."""
    return [
        CategoriaSugeridaOut(nombre=nombre, tipo=tipo, subcategorias=list(hijas))
        for nombre, tipo, hijas in CATEGORIAS_SUGERIDAS
    ]


async def crear_sugeridas(
    session: AsyncSession,
    id_usuario: int,
    seleccion: list[SugeridaItem] | None = None,
) -> SugeridasResultado:
    """Crea en una sola transacción las sugeridas que el usuario todavía no tiene.

    * Sin ``seleccion`` se crean todas las del set; con ``seleccion`` solo esas
      (que deben pertenecer al set).
    * Se compara por nombre, tipo y padre sin distinguir mayúsculas: lo que ya
      existe se omite, sin duplicar. (Una "Servicios" principal del usuario no
      cuenta como la subcategoría sugerida "Vivienda > Servicios".)
    * Al crear una subcategoría se crea antes su padre si no existe.
    * Opera solo sobre las categorías del usuario indicado.

    Raises:
        CategoriaSugeridaDesconocidaError: Si se pide algo fuera del set.
    """
    catalogo: list[tuple[str, TipoCategoria, str | None]] = []
    for nombre, tipo, hijas in CATEGORIAS_SUGERIDAS:
        catalogo.append((nombre, tipo, None))
        catalogo.extend((hija, tipo, nombre) for hija in hijas)
    # Los nombres del set son únicos por tipo: alcanza con nombre + tipo para elegir una.
    por_nombre = {_clave(n, t): (n, t, p) for n, t, p in catalogo}

    if seleccion is None:
        pedidas = catalogo
    else:
        pedidas = []
        for item in seleccion:
            encontrada = por_nombre.get(_clave(item.nombre, item.tipo))
            if encontrada is None:
                raise CategoriaSugeridaDesconocidaError(item.nombre)
            pedidas.append(encontrada)

    existentes = (
        await session.scalars(select(Categoria).where(Categoria.id_usuario == id_usuario))
    ).all()
    nombre_por_id = {c.id_categoria: c.nombre for c in existentes}
    ids: dict[_Clave, int] = {
        _clave(c.nombre, c.tipo, nombre_por_id.get(c.id_categoria_padre)): c.id_categoria
        for c in existentes
    }

    creadas = 0
    omitidas = 0
    try:
        for nombre, tipo, nombre_padre in pedidas:
            if _clave(nombre, tipo, nombre_padre) in ids:
                omitidas += 1
                continue

            id_padre = None
            if nombre_padre is not None:
                clave_padre = _clave(nombre_padre, tipo)
                if clave_padre not in ids:
                    padre = Categoria(id_usuario=id_usuario, nombre=nombre_padre, tipo=tipo)
                    session.add(padre)
                    await session.flush()
                    ids[clave_padre] = padre.id_categoria
                    creadas += 1
                id_padre = ids[clave_padre]

            categoria = Categoria(
                id_usuario=id_usuario, id_categoria_padre=id_padre, nombre=nombre, tipo=tipo
            )
            session.add(categoria)
            await session.flush()
            ids[_clave(nombre, tipo, nombre_padre)] = categoria.id_categoria
            creadas += 1
        await session.commit()
    except Exception:
        await session.rollback()
        raise

    return SugeridasResultado(creadas=creadas, existentes=omitidas)
