FROM python:3.14-slim AS web
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY manage.py .
COPY orbita orbita
COPY site site
COPY scripts/montar.py scripts/montar.py
RUN python scripts/montar.py && useradd --system --user-group --no-create-home orbita \
    && install -d -m 700 -o orbita -g orbita /app/arquivos
USER orbita
EXPOSE 8000
CMD ["uvicorn", "orbita.asgi:application", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]

FROM caddy:2-alpine AS proxy
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=web /app/site/css /srv/static/css
COPY --from=web /app/site/js /srv/static/js
COPY --from=web /app/site/img /srv/static/img
