"""Relatório por coordenador: a situação das NTIs de cada um, pronta para a reunião (tela, PDF pelo navegador e Excel)."""
from datetime import date, timedelta

from django.contrib.auth.decorators import login_required
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .avanco import avanco_da_tarefa
from .carteira import carteiras
from .conexoes import avancos_dos_pacotes
from .farol import farol
from .feriados import calendario_da_equipe
from .pendencias import abertas_por_quadro
from .planilhas import normalizar
from .views import contexto_equipe, equipe_do_usuario
from .vinculos_avanco import inteiro

PERIODOS = (("7", "últimos 7 dias"), ("30", "últimos 30 dias"), ("90", "últimos 90 dias"), ("tudo", "desde o início"))
SEM_COORDENADOR = "Sem coordenador"


def situacao_do_prazo(codigo, dias):
    """O farol por extenso: quem lê o papel não tem a legenda do quadro."""
    n = f"{dias} dia{'' if dias == 1 else 's'}"
    return {
        "vencida": f"Vencida há {n}", "vence": "Vence hoje" if dias == 0 else f"Vence em {n}",
        "depois_prazo": f"Previsão {n} depois do prazo", "no_prazo": "No prazo", "sem_data": "Sem data",
        "entregue_atraso": f"Entregue {n} depois do prazo", "entregue_prazo": "Entregue no prazo", "entregue": "Entregue",
    }.get(codigo, "")


def linhas_do_relatorio(quadros, itens, pessoas, calendario, hoje):
    """Os itens da Carteira, com as datas, o prazo e o % real que a reunião precisa ver."""
    tarefas, avancos = {}, {}
    for quadro in quadros:
        if quadro.conta_projetos:
            avancos[str(quadro.id)] = avancos_dos_pacotes(quadro.documento, calendario)
            tarefas |= {(str(quadro.id), t["id"]): t for t in quadro.documento["tarefas"]}
    linhas = []
    for item in itens:
        tarefa = tarefas.get((item.get("quadro"), item["id"]))
        codigo, dias = farol(tarefa, hoje) if tarefa else ("", None)
        real = avancos[item["quadro"]].get(item["id"], avanco_da_tarefa(tarefa)) if tarefa else None
        travado = item.get("travado")
        linhas.append({
            "codigo": item["codigo"], "nome": item["nome"], "url": item["url"], "coordenador": item["coordenador"],
            "pessoa": pessoas.get(item["pessoa"], ""), "status": item["status"], "situacao": item["situacao"],
            "prazo": (tarefa or {}).get("prazo") or "", "previsao": (tarefa or {}).get("fim") or "",
            "conclusao": (tarefa or {}).get("conclusao") or "", "farol": codigo, "farol_texto": situacao_do_prazo(codigo, dias),
            "real": inteiro(real), "atrasado": item["atrasado"], "travado": bool(travado),
            "motivo": (travado["texto"] or "Status Parado, sem pendência registrada") if travado else "",
        })
    return linhas


def montar(linhas, desde):
    """Um bloco por coordenador; quem não tem coordenador fica por último. `desde` limita as concluídas (None = todas)."""
    blocos = {}
    for linha in linhas:
        blocos.setdefault(linha["coordenador"], []).append(linha)
    saida = []
    for nome, suas in sorted(blocos.items(), key=lambda par: (not par[0], normalizar(par[0]))):
        abertas = sorted((l for l in suas if l["situacao"] == "aberto"),
                         key=lambda l: (l["previsao"] or l["prazo"] or "9999", l["codigo"], l["nome"]))
        feitas = [l for l in suas if l["situacao"] == "feito"]
        no_periodo = [l for l in feitas if not desde or l["conclusao"] >= desde.isoformat()]
        saida.append({
            "nome": nome or SEM_COORDENADOR,
            "atencao": [l for l in abertas if l["atrasado"] or l["travado"]],
            "andamento": [l for l in abertas if not l["atrasado"] and not l["travado"]],
            "concluidas": sorted(no_periodo, key=lambda l: l["conclusao"], reverse=True),
            "sem_data": sum(not l["conclusao"] for l in feitas) if desde else 0,
            "n": {"abertas": len(abertas), "atrasadas": sum(l["atrasado"] for l in abertas),
                  "travadas": sum(l["travado"] for l in abertas), "concluidas": len(no_periodo)},
        })
    return saida


@never_cache
@login_required
@require_GET
def relatorio_coordenador(request, equipe_id):
    equipe = equipe_do_usuario(request.user, equipe_id)
    hoje = timezone.localdate()
    quadros = list(equipe.quadros.order_by("id"))
    dados = carteiras(equipe, quadros, equipe.projetos.all(), False, abertas_por_quadro(quadros, hoje))
    linhas = linhas_do_relatorio(quadros, dados["itens"], dados["pessoas"], calendario_da_equipe(equipe), hoje)
    nomes = sorted({l["coordenador"] for l in linhas if l["coordenador"]}, key=normalizar)
    escolhido, periodo = request.GET.get("coordenador", ""), request.GET.get("periodo", "")
    if periodo not in dict(PERIODOS):
        periodo = "30"
    if escolhido:  # "-" é quem está sem coordenador, como na Carteira
        linhas = [l for l in linhas if (l["coordenador"] or "-") == escolhido]
    blocos = montar(linhas, None if periodo == "tudo" else hoje - timedelta(days=int(periodo)))
    rotulo = SEM_COORDENADOR if escolhido == "-" else escolhido or "Todos os coordenadores"
    return render(request, "orbita/relatorio_coordenador.html", contexto_equipe(request, equipe) | {
        "blocos": blocos, "nomes": nomes, "escolhido": escolhido, "rotulo": rotulo, "hoje": hoje,
        "periodo": periodo, "periodos": PERIODOS, "periodo_nome": dict(PERIODOS)[periodo],
        "tem_sem": any(not i["coordenador"] for i in dados["itens"]), "tem_coordenador": dados["tem_coordenador"],
        "excel": {"titulo": f"Relatório por coordenador · {equipe.nome}", "rotulo": rotulo, "data": hoje.isoformat(),
                  "periodo": dict(PERIODOS)[periodo], "blocos": blocos},
    })
