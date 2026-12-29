"""Cópia por e-mail da planilha exportada.

Quem monta o arquivo é a tela (site/js/exportar-planilha.js), porque as fórmulas e os filtros são calculados lá. Aqui ele só
segue como anexo para o e-mail da própria pessoa: nunca para outro endereço. Sem servidor de e-mail, a tela não oferece a opção.
"""
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST

from . import correio
from .limites import HORA, permitido
from .models import Quadro
from .views import api_login

MAX_ANEXO = 8 * 1024 * 1024
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@never_cache
@require_POST
def api_enviar_planilha(request, quadro_id):
    if not request.user.is_authenticated:
        return api_login()
    quadro = get_object_or_404(Quadro.objects.para(request.user), id=quadro_id)
    if not correio.ativo() or not request.user.email:
        return JsonResponse({"erro": "O envio por e-mail não está ligado neste servidor."}, status=503)
    arquivo = request.FILES.get("arquivo")
    if arquivo is None or arquivo.size > MAX_ANEXO:
        return JsonResponse({"erro": "A planilha passa de 8 MB, o limite do e-mail. O arquivo baixado continua valendo."}, status=400)
    conteudo = arquivo.read()
    if conteudo[:4] != b"PK\x03\x04":
        return JsonResponse({"erro": "A planilha é inválida."}, status=400)
    if not permitido("planilha", request.user.id, usos=10, janela=HORA):
        return JsonResponse({"erro": "Você já pediu 10 cópias nesta hora. Tente mais tarde."}, status=429)
    titulo = quadro.documento["titulo"]
    mensagem = correio.montar(request.user.email, f"Planilha do quadro {titulo}", "Sua planilha está pronta",
                              [f"Segue em anexo a cópia do quadro {titulo} que você exportou do Órbita."])
    mensagem.attach("".join(c for c in titulo if c not in '\\/:*?"<>|\r\n').strip()[:80] + ".xlsx", conteudo, XLSX)
    correio.em_segundo_plano(mensagem)
    return JsonResponse({"enviado": True}, status=202)
