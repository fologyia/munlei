from ipaddress import ip_address

from django.conf import settings
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.cache import never_cache


def ip_cliente(request):
    if not settings.DEBUG:
        encaminhado = request.headers.get("X-Forwarded-For", "").rsplit(",", 1)[-1].strip()
        if encaminhado:
            try:
                return str(ip_address(encaminhado))
            except ValueError:
                pass
    return request.META.get("REMOTE_ADDR", "127.0.0.1")


@never_cache
def falha_csrf(request, reason=""):
    mensagem = "A sessão do formulário expirou. Atualize a página e tente novamente."
    if request.path.startswith("/api/"):
        return JsonResponse({"erro": mensagem}, status=403)
    return render(request, "orbita/erro.html", {"mensagem": mensagem}, status=403)
