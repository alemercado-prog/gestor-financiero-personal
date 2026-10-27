"""Lógica de negocio para Categorías jerárquicas y Tipos de Movimiento."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Categoria, TipoMovimiento
from app.schemas.categoria import CategoriaCreate, CategoriaOut, CategoriaUpdate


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
