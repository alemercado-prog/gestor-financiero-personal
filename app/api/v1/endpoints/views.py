"""Vistas HTML (login y dashboard) servidas con Jinja2."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

from app.core.config import BASE_DIR

templates = Jinja2Templates(directory=str(BASE_DIR / "app" / "templates"))

router = APIRouter(include_in_schema=False)


@router.get("/", response_class=HTMLResponse, summary="Vista de login/registro")
async def vista_login(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "index.html")


@router.get("/dashboard", response_class=HTMLResponse, summary="Dashboard principal")
async def vista_dashboard(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request, "dashboard.html")
