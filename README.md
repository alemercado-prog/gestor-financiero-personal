# Gestor de Finanzas Personales

API FastAPI + interfaz web (Jinja2) sobre MariaDB. Manual completo en [DOCUMENTACION.md](DOCUMENTACION.md).

## Puesta en marcha (Windows / PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env        # completar valores reales
alembic upgrade head          # crea tablas + seed de catálogos
uvicorn main:app --reload
```

- Web: http://127.0.0.1:8000/
- Swagger: http://127.0.0.1:8000/docs

## Error `ModuleNotFoundError: No module named 'sqlalchemy'`

`uvicorn` se está ejecutando con el Python global (por ejemplo `C:\Python314`) en vez del entorno virtual del proyecto. Soluciones:

**Usar el venv (recomendado):**

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --reload
```

o activarlo antes con `.\.venv\Scripts\Activate.ps1` y luego `uvicorn main:app --reload`.

**O instalar las dependencias en el Python global:**

```powershell
pip install -r requirements.txt
```

> `requirements.txt` está pensado para Python 3.12+ (el `.venv` de desarrollo usa 3.12). Si el venv también falla, recrearlo e instalar de nuevo las dependencias.

Si el puerto 8000 está ocupado: `uvicorn main:app --reload --port 8011`.
