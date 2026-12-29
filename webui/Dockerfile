FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS base
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.lock .
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.lock && pip check
COPY __init__.py webui/
USER 65532:65532

FROM base AS router
COPY router webui/router
CMD ["python","-m","uvicorn","webui.router.api:app","--host","0.0.0.0","--port","4000","--workers","1","--no-access-log"]
