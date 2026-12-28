import asyncio
import json
import logging
import threading
import time
from collections import defaultdict

from asgiref.sync import sync_to_async
from django.core.handlers.asgi import ASGIRequest
from django.db import close_old_connections, connections, transaction
from django.http import HttpResponse, JsonResponse, StreamingHttpResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .models import Quadro

CANAL = "orbita_quadros"
INSCRITOS = defaultdict(set)
TRAVA = threading.Lock()
log = logging.getLogger(__name__)
ouvinte = None


def avisar_inscritos(chave, revisao):
    with TRAVA:
        inscritos = tuple(INSCRITOS.get(chave, ()))
    for ciclo, fila in inscritos:
        try:
            ciclo.call_soon_threadsafe(entregar, fila, revisao)
        except RuntimeError:
            # O processo pode estar encerrando e seu loop já ter sido fechado.
            continue


def entregar(fila, revisao):
    if fila.full():
        anterior = fila.get_nowait()
        revisao = None if None in (anterior, revisao) else max(anterior, revisao)
    fila.put_nowait(revisao)


def avisar_quadro(quadro_id, revisao=None):
    chave = str(quadro_id)
    conexao = connections["default"]
    if conexao.vendor == "postgresql":
        # O PostgreSQL libera o evento somente ao confirmar a transação.
        with conexao.cursor() as cursor:
            cursor.execute("SELECT pg_notify(%s, %s)", [CANAL, json.dumps([chave, revisao])])
    else:
        transaction.on_commit(lambda: avisar_inscritos(chave, revisao))


def ouvir_postgres(parametros):
    import psycopg
    from psycopg import sql

    while True:
        try:
            with psycopg.connect(**parametros, autocommit=True, connect_timeout=5) as conexao:
                conexao.execute(sql.SQL("LISTEN {}").format(sql.Identifier(CANAL)))
                with TRAVA:
                    chaves = tuple(INSCRITOS)
                for chave in chaves:
                    avisar_inscritos(chave, None)
                for mensagem in conexao.notifies():
                    try:
                        chave, revisao = json.loads(mensagem.payload)
                        if isinstance(chave, str) and (revisao is None or type(revisao) is int):
                            avisar_inscritos(chave, revisao)
                    except (ValueError, TypeError):
                        continue
        except (psycopg.OperationalError, OSError):
            log.warning("Conexão de eventos do PostgreSQL indisponível. Nova tentativa em 3 segundos.")
            time.sleep(3)


def iniciar_ouvinte():
    global ouvinte
    conexao = connections["default"]
    if conexao.vendor != "postgresql":
        return
    with TRAVA:
        if ouvinte and ouvinte.is_alive():
            return
        config = conexao.settings_dict
        parametros = {
            chave: config[origem]
            for chave, origem in (("dbname", "NAME"), ("host", "HOST"), ("port", "PORT"),
                                  ("user", "USER"), ("password", "PASSWORD"))
            if config[origem]
        }
        ouvinte = threading.Thread(target=ouvir_postgres, args=(parametros,), daemon=True, name="orbita-eventos")
        ouvinte.start()


@sync_to_async
def pode_acessar(acesso):
    try:
        return acesso.exists()
    finally:
        close_old_connections()


async def fluxo_quadro(chave, acesso):
    fila = asyncio.Queue(maxsize=1)
    inscricao = (asyncio.get_running_loop(), fila)
    with TRAVA:
        INSCRITOS[chave].add(inscricao)
    try:
        iniciar_ouvinte()
        yield 'event: quadro\ndata: null\n\n'
        while True:
            try:
                revisao = await asyncio.wait_for(fila.get(), timeout=15)
            except TimeoutError:
                if not await pode_acessar(acesso):
                    yield 'event: acesso\ndata: null\n\n'
                    return
                yield ': conectado\n\n'
            else:
                if not await pode_acessar(acesso):
                    yield 'event: acesso\ndata: null\n\n'
                    return
                yield f'event: quadro\ndata: {json.dumps(revisao)}\n\n'
    finally:
        with TRAVA:
            INSCRITOS[chave].discard(inscricao)
            if not INSCRITOS[chave]:
                del INSCRITOS[chave]


@never_cache
@require_GET
async def eventos_quadro(request, quadro_id):
    if not isinstance(request, ASGIRequest):
        return HttpResponse(status=204)
    pessoa = await request.auser()
    if not pessoa.is_authenticated:
        return JsonResponse({"erro": "Entre na sua conta para acessar o quadro."}, status=401)
    acesso = Quadro.objects.filter(pk=quadro_id, equipe__membros__pessoa_id=pessoa.pk)
    if not await pode_acessar(acesso):
        return JsonResponse({"erro": "Quadro indisponível."}, status=404)
    return StreamingHttpResponse(
        fluxo_quadro(str(quadro_id), acesso),
        content_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )
