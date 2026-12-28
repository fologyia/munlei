"""Quem vê e quem edita cada quadro.

A regra está num lugar só (`filtro`) e chega às telas por três caminhos, para nenhuma rota precisar lembrar dela:
- `equipe.quadros`, quando a equipe vem de `views.equipe_do_usuario`, já traz só o que a pessoa vê (ver models.QuadrosAtivos);
- `Quadro.objects.para(pessoa)` serve às telas que juntam várias áreas;
- `Porteiro` confere cada endereço que cita um quadro ou uma área antes de a tela rodar.

Papéis: quem é da área vê os quadros abertos dela; o leitor vê, mas não muda; o convidado só entra nos quadros em que
está na lista. Um quadro privado aparece só para quem está na lista e para o dono da área.
"""
from uuid import UUID

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.http import Http404, JsonResponse
from django.shortcuts import redirect, render
from django.utils.deprecation import MiddlewareMixin
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .models import AcessoQuadro, Membro, Projeto, Quadro

Papel, Nivel = Membro.Papel, AcessoQuadro.Nivel
SO_LEITURA = "Seu acesso é só de leitura."
SEGUROS = ("GET", "HEAD", "OPTIONS")
LEITOR_PODE = {"api_presenca", "assistente"}  # enviam, mas não mudam nada da área


def filtro(pessoa, editar=False):
    """Condição para usar numa consulta de Quadro."""
    participa = Membro.objects.filter(equipe=OuterRef("equipe"), pessoa=pessoa)
    lista = AcessoQuadro.objects.filter(quadro=OuterRef("pk"), pessoa=pessoa)
    if editar:
        participa, lista = participa.exclude(papel=Papel.LEITOR), lista.filter(nivel=Nivel.EDITAR)
    aberto = Q(privado=False) & Q(Exists(participa.exclude(papel=Papel.CONVIDADO)))
    return Q(equipe__dono=pessoa) | aberto | (Q(Exists(participa)) & Q(Exists(lista)))


def nivel_no_quadro(pessoa, quadro_id):
    """"editar", "ver" ou None. Vale também para quadros arquivados, modelos e lixeira."""
    linha = Quadro.todos.filter(filtro(pessoa), id=quadro_id).annotate(edita=Exists(
        Quadro.todos.filter(filtro(pessoa, editar=True), pk=OuterRef("pk")))).values_list("edita", flat=True).first()
    return None if linha is None else Nivel.EDITAR if linha else Nivel.VER


def pode_editar(pessoa, quadro):
    return nivel_no_quadro(pessoa, quadro.pk) == Nivel.EDITAR


def ocultos(equipe, pessoa):
    """Ids dos quadros da área que a pessoa não vê: o histórico e as métricas guardam nomes de tarefas deles."""
    if equipe.dono_id == pessoa.pk:
        return Quadro.todos.none().values("id")
    return Quadro.todos.filter(equipe=equipe).exclude(pk__in=Quadro.todos.filter(filtro(pessoa), equipe=equipe).values("pk")).values("id")


def eventos_visiveis(equipe):
    """Os registros da área, sem os de quadros que a pessoa não vê."""
    pessoa = getattr(equipe, "visto_por", None)
    return equipe.eventos.exclude(quadro_id__in=ocultos(equipe, pessoa)) if pessoa else equipe.eventos.all()


def com_acesso(quadro):
    """Ids das pessoas que veem o quadro: só elas recebem avisos dele."""
    todos = quadro.equipe.membros.values_list("pessoa_id", "papel")
    lista = set(quadro.acessos.values_list("pessoa_id", flat=True))
    return {pessoa for pessoa, papel in todos
            if pessoa == quadro.equipe.dono_id or pessoa in lista or (not quadro.privado and papel != Papel.CONVIDADO)}


def dar_acessos(convite, pessoa):
    """O convite já pode trazer os quadros da pessoa; os que saíram da área desde então ficam de fora."""
    for quadro in Quadro.todos.filter(equipe_id=convite.equipe_id, id__in=convite.acessos or {}):
        AcessoQuadro.objects.get_or_create(quadro=quadro, pessoa=pessoa, defaults={"nivel": convite.acessos[str(quadro.id)]})


# ---------------------------------------------------------------- porteiro
class Porteiro(MiddlewareMixin):
    """Confere o acesso pelos ids do endereço, antes da tela. Quem não vê recebe 404, sem saber se existe."""

    def process_view(self, request, view, args, kwargs):
        if not {"quadro_id", "equipe_id", "projeto_id"} & kwargs.keys() or not request.user.is_authenticated:
            return None
        rota, muda = request.resolver_match.url_name, request.method not in SEGUROS
        if "quadro_id" in kwargs:
            nivel = nivel_no_quadro(request.user, kwargs["quadro_id"])
            if nivel is None:
                # quadro que ainda não existe: a tela responde como sempre respondeu
                return self.negar(request, 404) if Quadro.todos.filter(id=kwargs["quadro_id"]).exists() else None
            request.nivel_no_quadro = nivel
            if muda and nivel != Nivel.EDITAR and rota not in LEITOR_PODE:
                return self.negar(request, 403)
            return None
        equipe = kwargs.get("equipe_id") or Projeto.objects.filter(id=kwargs["projeto_id"]).values_list("equipe_id", flat=True).first()
        papel = Membro.objects.filter(equipe=equipe, pessoa=request.user).exclude(equipe__dono=request.user).values_list("papel", flat=True).first()
        if papel == Papel.CONVIDADO:
            return redirect("app") if rota == "equipe" and not muda else self.negar(request, 404)
        if papel == Papel.LEITOR and muda and rota not in LEITOR_PODE:
            return self.negar(request, 403)
        return None

    @staticmethod
    def negar(request, status):
        mensagem = SO_LEITURA if status == 403 else "Esta página não está disponível."
        if request.path.startswith("/api/") or request.headers.get("Accept") == "application/json":
            return JsonResponse({"erro": mensagem, "codigo": "so_leitura" if status == 403 else "ausente"}, status=status)
        return render(request, "orbita/erro.html", {"mensagem": mensagem}, status=status)


# ---------------------------------------------------------------- lista de acesso de um quadro
def retrato(quadro, contexto):
    from .documentos import responsaveis_da_tarefa
    from .views import pessoa_para_quadro

    equipe, listados = quadro.equipe, dict(quadro.acessos.values_list("pessoa_id", "nivel"))
    dentro, fora = [], []
    veem = com_acesso(quadro)
    responsaveis = {p for t in quadro.documento["tarefas"] for p in responsaveis_da_tarefa(t)}
    for membro in equipe.membros.select_related("pessoa").order_by("pessoa__first_name", "pessoa_id"):
        pessoa, dono = membro.pessoa, membro.pessoa_id == equipe.dono_id
        if pessoa.email is None:
            continue  # quem não entra no Órbita não precisa de acesso
        nivel = Nivel.EDITAR if dono else listados.get(pessoa.id) if quadro.privado or membro.papel == Papel.CONVIDADO else Nivel.EDITAR
        if membro.papel == Papel.LEITOR and nivel:
            nivel = Nivel.VER
        item = pessoa_para_quadro(pessoa.id, pessoa.first_name, False) | {
            "papel": "Dono da área" if dono else membro.get_papel_display(), "nivel": nivel or "",
            "fixo": dono or (not quadro.privado and membro.papel != Papel.CONVIDADO), "so_le": membro.papel == Papel.LEITOR and not dono,
            "responsavel": str(pessoa.id) in responsaveis,
        }
        (dentro if pessoa.id in veem else fora).append(item)
    return {"titulo": quadro.documento["titulo"], "privado": quadro.privado, "pessoas": dentro, "candidatos": fora,
            "pode_convidar": contexto["dono"]}


def mudar(quadro, autor, contexto, dados):
    """{"privado": bool} ou {"pessoa": id, "nivel": "editar" | "ver" | ""}."""
    from .auditoria import Acao, Objeto, registrar

    equipe = quadro.equipe
    if type(dados.get("privado")) is bool:
        if dados["privado"] != quadro.privado:
            quadro.privado = dados["privado"]
            quadro.save(update_fields=["privado"])
            if quadro.privado and autor.pk != equipe.dono_id:  # quem fecha o quadro continua dentro dele
                AcessoQuadro.objects.update_or_create(quadro=quadro, pessoa=autor, defaults={"nivel": Nivel.EDITAR})
            registrar(equipe, autor, Acao.ALTERACAO, Objeto.QUADRO, quadro.id, quadro.documento["titulo"], quadro=quadro,
                      antes={"acesso": "Privado" if not quadro.privado else "Aberto à área"},
                      depois={"acesso": "Privado" if quadro.privado else "Aberto à área"})
        return
    try:
        chave = UUID(dados.get("pessoa"))
    except (ValueError, AttributeError, TypeError):
        raise ValidationError("A pessoa informada é inválida.") from None
    nivel = dados.get("nivel")
    membro = equipe.membros.select_related("pessoa").filter(pessoa_id=chave, pessoa__email__isnull=False).first()
    if membro is None or nivel not in ("", *Nivel.values):
        raise ValidationError("Escolha uma pessoa da área e o que ela pode fazer.")
    if chave == equipe.dono_id:
        raise ValidationError("O dono da área sempre tem acesso.")
    if chave == autor.pk and quadro.privado and nivel != Nivel.EDITAR:
        raise ValidationError("Peça a outra pessoa para mudar o seu próprio acesso.")
    anterior = AcessoQuadro.objects.filter(quadro=quadro, pessoa=chave).first()
    if (anterior.nivel if anterior else "") == nivel:
        return
    if nivel:
        AcessoQuadro.objects.update_or_create(quadro=quadro, pessoa_id=chave, defaults={"nivel": nivel})
    else:
        anterior.delete()
    registrar(equipe, autor, Acao.ALTERACAO, Objeto.QUADRO, quadro.id, quadro.documento["titulo"], quadro=quadro,
              antes={"acesso": f"{membro.pessoa.first_name}: {anterior.get_nivel_display() if anterior else 'sem acesso'}"},
              depois={"acesso": f"{membro.pessoa.first_name}: {Nivel(nivel).label if nivel else 'sem acesso'}"})


@never_cache
@require_http_methods(["GET", "POST"])
def api_acesso(request, quadro_id):
    from .tempo_real import avisar_quadro
    from .views import api_login, contexto_equipe, equipe_do_usuario, ler_json

    if not request.user.is_authenticated:
        return api_login()
    base = Quadro.objects.para(request.user).filter(id=quadro_id).only("equipe_id").first()
    if base is None:
        raise Http404
    try:
        with transaction.atomic():
            equipe = equipe_do_usuario(request.user, base.equipe_id, planejador=True, bloquear=request.method == "POST")
            quadro, contexto = equipe.quadros.select_related("equipe").get(id=quadro_id), contexto_equipe(request, equipe)
            if request.method == "POST":
                mudar(quadro, request.user, contexto, ler_json(request))
                avisar_quadro(quadro.pk)
            return JsonResponse(retrato(quadro, contexto))
    except ValidationError as erro:
        return JsonResponse({"erro": erro.messages[0]}, status=400)
