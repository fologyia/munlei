from collections import Counter
from itertools import islice

from django import forms
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.shortcuts import redirect, render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .auditoria import Acao, Objeto, STATUS, registrar
from .documentos import CARGOS
from .ia import ErroAssistente, responder
from .models import Equipe
from .relatorios import FiltroQuadro
from .views import contexto_equipe, equipe_do_usuario
from .status import encerrada

MODOS = (("local", "Local · Ollama"), ("online", "Online · OpenAI"))


class PerguntaForm(forms.Form):
    modo = forms.ChoiceField(label="Modo da IA", choices=MODOS, initial="local")
    quadro = FiltroQuadro(label="Quadro para consultar", queryset=None, required=False,
                        empty_label="Sem dados de quadro")
    pergunta = forms.CharField(label="Sua pergunta", max_length=1800,
                              widget=forms.Textarea(attrs={"rows": 4, "placeholder": "Ex.: Como planejo um projeto a partir de um molde?"}))
    enviar_contexto = forms.BooleanField(label="Permitir o envio das orientações e dos dados do quadro à OpenAI", required=False)

    def __init__(self, *args, equipe, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["quadro"].queryset = equipe.quadros.order_by("documento__titulo", "id")

    def clean(self):
        dados = super().clean()
        if dados.get("modo") == "online" and dados.get("quadro") and not dados.get("enviar_contexto"):
            self.add_error("enviar_contexto", "Autorize o envio dos dados do quadro ou envie a pergunta sem selecionar um quadro.")
        return dados


class OrientacoesForm(forms.ModelForm):
    class Meta:
        model = Equipe
        fields = ("orientacoes_ia",)
        labels = {"orientacoes_ia": "Orientações da equipe"}
        widgets = {"orientacoes_ia": forms.Textarea(attrs={"rows": 8})}


def montar_contexto(equipe, quadro):
    partes = []
    if equipe.orientacoes_ia:
        partes.append(f"Orientações cadastradas pela equipe:\n{equipe.orientacoes_ia}")
    if quadro:
        hoje = timezone.localdate().isoformat()
        documento = quadro.documento
        nomes = {str(pessoa): nome for pessoa, nome in equipe.membros.values_list("pessoa_id", "pessoa__first_name")}
        status = Counter(tarefa["status"] for tarefa in documento["tarefas"])
        atrasadas = sum(not encerrada(tarefa) and bool(tarefa["prazo"]) and tarefa["prazo"] < hoje
                       for tarefa in documento["tarefas"])
        resumo = ", ".join(f"{rotulo}: {status[codigo]}" for codigo, rotulo in STATUS.items())
        partes.append(f"Quadro: {documento['titulo']}\nData de referência: {hoje}\n{resumo}. Atrasadas: {atrasadas}.")
        ordenadas = sorted(documento["tarefas"], key=lambda tarefa: (encerrada(tarefa), tarefa["prazo"] or "9999", tarefa["nome"]))
        detalhes = []
        for tarefa in islice(ordenadas, 30):
            detalhes.append(
                f"- {tarefa['nome']} | {STATUS[tarefa['status']]} | {nomes.get(tarefa['pessoa'], 'Sem responsável')} "
                f"| Prazo: {tarefa['prazo'] or 'sem prazo'} | Cargo: {CARGOS.get(tarefa.get('cargo'), 'sem cargo definido')}"
            )
        if detalhes:
            partes.append("Recorte de até 30 tarefas, com as abertas primeiro:\n" + "\n".join(detalhes))
    return "\n\n".join(partes)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def assistente(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    enviando = request.method == "POST"
    form = PerguntaForm(request.POST if enviando else None, equipe=equipe, label_suffix="",
                        initial={"quadro": request.GET.get("quadro", "")})
    resposta = nome_modo = None
    if enviando and form.is_valid():
        dados = form.cleaned_data
        modo = dados["modo"]
        contexto = montar_contexto(equipe, dados["quadro"]) if modo == "local" or dados["enviar_contexto"] else ""
        try:
            resposta = responder(dados["pergunta"], modo, contexto)
        except ErroAssistente as erro:
            form.add_error(None, str(erro))
        else:
            nome_modo = dict(MODOS)[modo]
    return render(request, "orbita/assistente.html", contexto_equipe(request, equipe) | {
        "form": form, "resposta": resposta, "nome_modo": nome_modo,
        "online_disponivel": bool(settings.OPENAI_API_KEY and settings.ORB_OPENAI_MODEL),
    })


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def orientar_assistente(request, equipe_id):
    enviando = request.method == "POST"
    with transaction.atomic():
        equipe = equipe_do_usuario(request.user, equipe_id, administrador=True, bloquear=enviando)
        antes = equipe.orientacoes_ia
        form = OrientacoesForm(request.POST if enviando else None, instance=equipe, label_suffix="")
        if enviando and form.is_valid():
            depois = form.cleaned_data["orientacoes_ia"]
            if antes != depois:
                form.save(commit=False).save(update_fields=["orientacoes_ia"])
                registrar(equipe, request.user, Acao.ALTERACAO, Objeto.CONFIG, equipe.id,
                          "Orientações do assistente", antes={"orientacoes_ia": antes}, depois={"orientacoes_ia": depois})
            return redirect("assistente", equipe.id)
    return render(request, "orbita/orientar_assistente.html", contexto_equipe(request, equipe) | {"form": form})
