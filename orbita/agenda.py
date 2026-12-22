from calendar import Calendar
from datetime import date, timedelta
from urllib.parse import urlencode

from django import forms
from django.contrib.auth.decorators import login_required
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .auditoria import Acao, Objeto, STATUS
from . import cpm
from .dependencias import vinculo_de, violada
from .documentos import CARGOS
from .feriados import calendario_da_equipe
from .metricas import inicio_do_dia
from .models import Quadro
from .relatorios import FiltroQuadro, opcoes_de_pessoas, pessoas_da_atividade
from .views import contexto_equipe, equipe_do_usuario
from .status import ativo, cancelada

MESES = ("janeiro", "fevereiro", "março", "abril", "maio", "junho",
         "julho", "agosto", "setembro", "outubro", "novembro", "dezembro")


class FiltroAgenda(forms.Form):
    mes = forms.RegexField(r"^[0-9]{4}-(0[1-9]|1[0-2])$", label="Mês",
                           widget=forms.TextInput(attrs={"type": "month"}))
    pessoa = forms.ChoiceField(required=False, label="Pessoa")
    quadro = FiltroQuadro(queryset=Quadro.objects.none(), required=False, empty_label="Todos os quadros", label="Quadro")
    status = forms.ChoiceField(required=False, label="Status", choices=[("", "Todos os status"), *STATUS.items()])
    visao = forms.ChoiceField(choices=[("calendario", "Calendário"), ("gantt", "Gantt")], widget=forms.HiddenInput)

    def __init__(self, dados, equipe, nomes):
        super().__init__(dados, label_suffix="")
        self.fields["quadro"].queryset = equipe.quadros.order_by("documento__titulo", "id")
        self.fields["pessoa"].choices = opcoes_de_pessoas(nomes)

    def clean_mes(self):
        mes = self.cleaned_data["mes"]
        ano = int(mes[:4])
        if not 100 <= ano <= 9998:
            raise forms.ValidationError("Escolha um mês entre os anos 0100 e 9998.")
        return date.fromisoformat(f"{mes}-01")


def url_agenda(mes, *, pessoa="", quadro="", status="", visao="calendario", dia=None):
    filtros = {"mes": mes.isoformat()[:7], "pessoa": pessoa, "quadro": quadro, "status": status}
    if visao == "gantt":
        filtros["visao"] = visao
    if dia:
        filtros["dia"] = dia.isoformat()
    return "?" + urlencode({chave: valor for chave, valor in filtros.items() if valor})


def dia_selecionado(texto, mes, hoje):
    try:
        dia = date.fromisoformat(texto)
        if dia.replace(day=1) == mes:
            return dia
    except ValueError:
        pass
    return hoje if hoje.replace(day=1) == mes else mes


def item_agenda(quadro_id, projeto, tarefa, nomes, fase):
    return {
        "id": tarefa["id"], "quadro": quadro_id, "projeto": projeto, "nome": tarefa["nome"],
        "fase": fase, "dias_uteis": bool(tarefa.get("dias")),
        "responsavel": nomes.get(tarefa["pessoa"], "Sem responsável"),
        "cargo": CARGOS.get(tarefa.get("cargo")), "status": STATUS[tarefa["status"]],
        "codigo": tarefa["status"],
        **{campo: date.fromisoformat(tarefa[campo]) if tarefa[campo] else None for campo in ("inicio", "fim", "prazo")},
    }


def rotulo_vinculo(tipo, defasagem):
    sufixo = f"{defasagem:+d} dia(s) útil(eis)" if defasagem else ""
    return f"{tipo} {sufixo}".strip()


def tarefas_filtradas(quadros, nomes, pessoa, status, calendario, *, mostrar_vinculos=False):
    for identificador, documento in quadros.order_by("documento__titulo", "id").values_list("id", "documento").iterator():
        fases = {grupo["id"]: grupo["nome"] for grupo in documento["grupos"]}
        por_id = {tarefa["id"]: tarefa for tarefa in documento["tarefas"]} if mostrar_vinculos else {}
        for tarefa in documento["tarefas"]:
            # canceladas só aparecem quando o filtro pede por elas
            if (pessoa and tarefa["pessoa"] != pessoa) or tarefa["status"] != (status or tarefa["status"]) or (not status and cancelada(tarefa)):
                continue
            item = item_agenda(identificador, documento["titulo"], tarefa, nomes, fases.get(tarefa["grupo"], ""))
            if mostrar_vinculos:
                item["predecessoras"] = [
                    {
                        "id": origem["id"],
                        "nome": origem["nome"],
                        "conflito": violada(origem, tarefa, *vinculo_de(tarefa, origem["id"]), calendario),
                        "tipo": vinculo_de(tarefa, origem["id"]),
                        "sem_cronograma": not (origem["fim"] and tarefa["inicio"]),
                        "rotulo": rotulo_vinculo(*vinculo_de(tarefa, origem["id"])),
                    }
                    for chave in tarefa.get("predecessoras", ()) if (origem := por_id.get(chave))
                ]
                item["conflito"] = any(origem["conflito"] for origem in item["predecessoras"])
            yield item


def montar_gantt(tarefas, mes, proximo, hoje, calendario, linha_base=None):
    ultimo_dia = proximo - timedelta(days=1)
    dias = [
        {"dia": dia, "nao_util": not calendario.util(dia), "hoje": dia == hoje}
        for dia in (mes + timedelta(days=i) for i in range((proximo - mes).days))
    ]
    grupos = {}
    for tarefa in tarefas:
        inicio, fim, prazo = tarefa["inicio"], tarefa["fim"], tarefa["prazo"]
        periodo = inicio and fim and inicio <= ultimo_dia and fim >= mes
        marco = prazo and mes <= prazo <= ultimo_dia
        if not (periodo or marco):
            continue

        chave = (tarefa["quadro"], tarefa["fase"])
        grupo = grupos.setdefault(chave, {
            "quadro": tarefa["quadro"], "projeto": tarefa["projeto"], "fase": tarefa["fase"], "tarefas": [],
        })
        referencia = (linha_base or {}).get(tarefa["id"]) if linha_base is not None else None
        base_i = date.fromisoformat(referencia["inicio"]) if referencia and referencia.get("inicio") else None
        base_f = date.fromisoformat(referencia["fim"]) if referencia and referencia.get("fim") else None
        base_visivel = bool(base_i and base_f and base_i <= ultimo_dia and base_f >= mes)
        grupo["tarefas"].append(tarefa | {
            "base_inicial": (max(base_i, mes) - mes).days + 1 if base_visivel else None,
            "base_final": (min(base_f, ultimo_dia) - mes).days + 2 if base_visivel else None,
            "base_datas": (base_i, base_f) if base_visivel else None,
            "coluna_inicial": (max(inicio, mes) - mes).days + 1 if periodo else None,
            "coluna_final": (min(fim, ultimo_dia) - mes).days + 2 if periodo else None,
            "coluna_prazo": prazo.day if marco else None,
            "mostrar_status": bool(periodo and (min(fim, ultimo_dia) - max(inicio, mes)).days >= 3),
            "continua_antes": bool(periodo and inicio < mes),
            "continua_depois": bool(periodo and fim > ultimo_dia),
        })

    lista_grupos = list(grupos.values())
    return {
        "gantt_dias": dias, "gantt_grupos": lista_grupos,
        "gantt_tem_vinculos": any(tarefa.get("predecessoras") for grupo in lista_grupos for tarefa in grupo["tarefas"]),
        "gantt_dias_nao_uteis": [item["dia"].day for item in dias if item["nao_util"]],
        "gantt_tem_base": linha_base is not None,
        "gantt_hoje": hoje.day if mes <= hoje <= ultimo_dia else None,
        "gantt_status": STATUS.items(),
    }


def montar_calendario(tarefas, eventos, mes, proximo, selecionado, hoje, pessoa, status, url_dia, calendario):
    dias = {mes + timedelta(days=i): {"cronograma": [], "conclusoes": []} for i in range((proximo - mes).days)}
    andamento, sem_datas = [], []
    for item in tarefas:
        if ativo(item["codigo"]):
            andamento.append(item)
        inicio, fim, prazo = item["inicio"], item["fim"], item["prazo"]
        if not (inicio or prazo):
            if item["codigo"] not in ("feito", "cancelado"):
                sem_datas.append(item)
            continue
        for dia, atividades in dias.items():
            em_periodo = inicio and inicio <= dia <= fim and (not item["dias_uteis"] or calendario.util(dia))
            if dia == prazo or em_periodo:
                atividades["cronograma"].append(item | {"e_prazo": dia == prazo})

    if status in ("", "feito"):
        conclusoes = eventos.filter(
            objeto=Objeto.TAREFA, acao=Acao.ALTERACAO, mudancas__status__depois="feito",
            ocorrido_em__gte=inicio_do_dia(mes), ocorrido_em__lt=inicio_do_dia(proximo),
        ).order_by("ocorrido_em", "id")
        if pessoa:
            conclusoes = conclusoes.filter(contexto__responsavel__id=pessoa)
        for evento in conclusoes:
            instante = timezone.localtime(evento.ocorrido_em)
            responsavel = evento.contexto.get("responsavel") or {}
            dias[instante.date()]["conclusoes"].append({
                "quadro": evento.quadro_id, "projeto": evento.quadro_nome, "nome": evento.alvo_nome,
                "responsavel": responsavel.get("nome", "Sem responsável"), "autor": evento.autor_nome,
                "horario": instante,
            })

    proximas, destaques = {}, {}
    for dia, itens in dias.items():
        if itens["conclusoes"]:
            destaques[dia] = itens["conclusoes"][0] | {"codigo": "feito"}
        else:
            destaques[dia] = next((item for item in itens["cronograma"] if item["e_prazo"] or item["inicio"] == dia), None)
        if dia >= hoje:
            for item in itens["cronograma"]:
                if item["codigo"] in ("nao", "parado"):
                    proximas.setdefault((item["quadro"], item["id"]), item | {"data_agenda": dia})

    semanas = Calendar(firstweekday=0).monthdatescalendar(mes.year, mes.month)
    return {
        "semanas": [[
            {"dia": dia, "selecionado": dia == selecionado, "hoje": dia == hoje, "mes_atual": dia in dias,
             "nao_util": not calendario.util(dia),
             "link": url_dia(dia) + "#programacao",
             "planejadas": len(dias.get(dia, {}).get("cronograma", [])),
             "concluidas": len(dias.get(dia, {}).get("conclusoes", [])), "destaque": destaques.get(dia)}
            for dia in semana
        ] for semana in semanas],
        "atividades": dias[selecionado], "andamento": andamento, "sem_datas": sem_datas,
        "proximas": list(proximas.values()),
    }


@never_cache
@login_required
@require_GET
def calendario(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    nomes = pessoas_da_atividade(equipe)
    hoje = timezone.localdate()
    dados = request.GET.copy()
    dados.setdefault("mes", hoje.isoformat()[:7])
    dados.setdefault("visao", "calendario")
    form = FiltroAgenda(dados, equipe, nomes)
    visao = "gantt" if dados.get("visao") == "gantt" else "calendario"
    contexto = contexto_equipe(request, equipe) | {
        "form": form, "visao": visao,
        "link_calendario": url_agenda(hoje), "link_gantt": url_agenda(hoje, visao="gantt"),
    }
    if not form.is_valid():
        return render(request, "orbita/calendario.html", contexto)

    mes, pessoa, quadro, status = (form.cleaned_data[chave] for chave in ("mes", "pessoa", "quadro", "status"))
    proximo = (mes + timedelta(days=32)).replace(day=1)
    anterior = (mes - timedelta(days=1)).replace(day=1)
    selecionado = dia_selecionado(request.GET.get("dia", ""), mes, hoje)
    filtros = {"pessoa": pessoa, "status": status, "quadro": quadro.id if quadro else "", "visao": visao}

    def link(periodo, **ajustes):
        return url_agenda(periodo, **(filtros | ajustes))

    contexto.update(
        mes=mes, nome_mes=f"{MESES[mes.month - 1].capitalize()} de {mes.year}", dia=selecionado,
        quadro_filtrado=quadro, total_filtros=sum(bool(campo) for campo in (pessoa, quadro, status)),
        link_calendario=link(mes, visao="calendario", dia=selecionado),
        link_gantt=link(mes, visao="gantt", dia=selecionado),
        limpar=url_agenda(mes, visao=visao, dia=selecionado),
        anterior=link(anterior) if anterior.year >= 100 else "",
        proximo=link(proximo) if proximo.year <= 9998 else "",
        hoje=link(hoje, dia=hoje),
        minha_agenda=link(mes, pessoa=str(request.user.id), dia=selecionado) if pessoa != str(request.user.id) else "",
    )
    quadros = equipe.quadros.filter(id=quadro.id) if quadro else equipe.quadros.all()
    dias_da_equipe = calendario_da_equipe(equipe)
    tarefas = tarefas_filtradas(quadros, nomes, pessoa, status, dias_da_equipe, mostrar_vinculos=visao == "gantt")
    if visao == "gantt":
        linha_base = None
        if quadro and (ultima := quadro.linhas_base.first()):
            linha_base = {item["id"]: item for item in ultima.itens}
            contexto["versao_base"] = ultima.versao
        contexto.update(montar_gantt(tarefas, mes, proximo, hoje, dias_da_equipe, linha_base))
        if quadro:
            resultado = cpm.calcular(quadro.documento["tarefas"], dias_da_equipe)
            criticas = {chave for chave, no in resultado.nos.items() if no.critica}
            for grupo in contexto["gantt_grupos"]:
                for item in grupo["tarefas"]:
                    item["critica"] = item["id"] in criticas
            contexto["gantt_tem_criticas"] = bool(criticas)
        contexto["filtros_vinculos"] = urlencode({chave: valor for chave, valor in (("pessoa", pessoa), ("status", status)) if valor})
    else:
        eventos = equipe.eventos.filter(quadro_id=quadro.id) if quadro else equipe.eventos.all()
        contexto.update(montar_calendario(
            tarefas, eventos, mes, proximo, selecionado, hoje, pessoa, status, lambda dia: link(mes, dia=dia), dias_da_equipe,
        ))
    return render(request, "orbita/calendario.html", contexto)
