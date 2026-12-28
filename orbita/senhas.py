"""Esqueci minha senha: pedido, link por e-mail (orbita.correio) e nova senha.

A resposta é a mesma para qualquer e-mail, para a página não dizer quem tem conta; o envio sai em segundo plano pelo mesmo
motivo. O link é o do Django: assinado, com prazo (PASSWORD_RESET_TIMEOUT) e válido só até a senha mudar.
"""
from axes.utils import reset
from django.contrib.auth.forms import SetPasswordForm
from django.contrib.auth.tokens import default_token_generator
from django.contrib.auth.views import PasswordResetConfirmView
from django.http import Http404
from django.shortcuts import render
from django.urls import reverse, reverse_lazy
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .correio import absoluto, ativo, enviar_senha
from .forms import EmailForm
from .limites import HORA, permitido
from .models import Pessoa
from .seguranca import ip_cliente


@never_cache
@require_http_methods(["GET", "POST"])
def recuperar(request):
    if not ativo():
        raise Http404
    form = EmailForm(request.POST or None)
    if request.method == "GET" or not form.is_valid():
        return render(request, "orbita/recuperar_senha.html", {"form": form})
    email = form.cleaned_data["email"]
    cabe = permitido("senha-ip", ip_cliente(request), usos=20, janela=HORA) and permitido("senha", email, usos=3, janela=HORA)
    pessoa = Pessoa.objects.filter(email=email, is_active=True).first() if cabe else None
    if pessoa:
        chave = urlsafe_base64_encode(force_bytes(pessoa.pk))
        enviar_senha(pessoa, absoluto(reverse("nova_senha", args=[chave, default_token_generator.make_token(pessoa)])))
    return render(request, "orbita/recuperar_senha.html", {"enviado": email})


class NovaSenha(PasswordResetConfirmView):
    template_name = "orbita/nova_senha.html"
    form_class = SetPasswordForm
    success_url = reverse_lazy("entrar")

    def form_valid(self, form):
        reset(username=self.user.email)  # quem ficou bloqueado por errar a senha pode entrar com a nova
        resposta = super().form_valid(form)
        self.request.session["senha_trocada"] = True
        return resposta
