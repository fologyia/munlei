import uuid
from functools import partial

from django.contrib.auth.base_user import BaseUserManager
from django.contrib.auth.models import AbstractUser
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models, transaction
from django.db.models.functions import Lower
from django.db.models.signals import post_delete
from django.dispatch import receiver
from django.utils import timezone

from .uploads import remover_do_armazenamento


def email_normalizado(email):
    return email.strip().lower()


class GerenciadorPessoas(BaseUserManager):
    use_in_migrations = True

    def create_user(self, email, password=None, **campos):
        if not email:
            raise ValueError("O e-mail é obrigatório.")
        pessoa = self.model(email=email_normalizado(email), **campos)
        pessoa.set_password(password)
        pessoa.save(using=self._db)
        return pessoa

    def create_superuser(self, email, password=None, **campos):
        campos["is_staff"] = True
        campos["is_superuser"] = True
        return self.create_user(email, password, **campos)


class Pessoa(AbstractUser):
    class Emails(models.TextChoices):
        NADA = "nada", "Nenhum"
        IMPORTANTES = "importantes", "Menções, tarefas que recebo, automações e respostas de formulário"
        TUDO = "tudo", "Todos os avisos do sino"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    username = None
    email = models.EmailField("e-mail", unique=True, null=True)
    first_name = models.CharField("nome", max_length=60)
    email_avisos = models.CharField(max_length=11, choices=Emails, default=Emails.IMPORTANTES, db_default="importantes")
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["first_name"]
    objects = GerenciadorPessoas()

    class Meta:
        constraints = [models.UniqueConstraint(Lower("email"), name="orbita_email_unico")]


class AreasAtivas(models.Manager):
    def get_queryset(self):
        return super().get_queryset().filter(estado=Equipe.Estado.ATIVA)


class Equipe(models.Model):
    class Estado(models.TextChoices):
        ATIVA = "ativa", "Ativa"
        ARQUIVADA = "arquivada", "Arquivada"
        LIXEIRA = "lixeira", "Lixeira"

    class Cor(models.TextChoices):
        AZUL = "azul", "Azul"
        VIOLETA = "violeta", "Violeta"
        VERDE = "verde", "Verde"
        LARANJA = "laranja", "Laranja"
        ROSA = "rosa", "Rosa"
        CINZA = "cinza", "Cinza"

    objects = AreasAtivas()
    todas = models.Manager()
    estado = models.CharField(max_length=10, choices=Estado, default=Estado.ATIVA, db_default="ativa")
    cor = models.CharField(max_length=10, choices=Cor, default=Cor.AZUL, db_default="azul")
    descricao = models.CharField(max_length=240, blank=True, default="", db_default="")
    revisao_area = models.PositiveBigIntegerField(default=1, db_default=1)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    nome = models.CharField(max_length=80)
    dono = models.ForeignKey(Pessoa, on_delete=models.PROTECT, related_name="equipes_criadas")
    avisar_atribuicao = models.BooleanField(default=True)
    avisar_bloqueio = models.BooleanField(default=True)
    avisar_prazo = models.BooleanField(default=True)
    antecedencia_prazo = models.PositiveSmallIntegerField(default=2, validators=[MinValueValidator(0), MaxValueValidator(30)])
    orientacoes_ia = models.TextField(blank=True, max_length=4000, default="")


class Membro(models.Model):
    class Papel(models.TextChoices):
        CONVIDADO = "convidado", "Convidado"
        LEITOR = "leitor", "Leitor"
        MEMBRO = "membro", "Membro"
        PLANEJADOR = "planejador", "Planejador"
        ADMIN = "admin", "Administrador"

    class Disciplina(models.TextChoices):
        CIVIL = "civil", "Civil"
        ELETRICA = "eletrica", "Elétrica"
        MECANICA = "mecanica", "Mecânica"
        OUTRA = "outra", "Outra"

    equipe = models.ForeignKey(Equipe, on_delete=models.CASCADE, related_name="membros")
    pessoa = models.ForeignKey(Pessoa, on_delete=models.CASCADE, related_name="participacoes")
    papel = models.CharField(max_length=10, choices=Papel, default=Papel.MEMBRO)
    graficos = models.JSONField(null=True, blank=True)
    disciplina = models.CharField(max_length=8, choices=Disciplina, blank=True, default="")
    horas_semanais = models.DecimalField(max_digits=4, decimal_places=1, default=40,
                                       validators=[MinValueValidator(0), MaxValueValidator(80)])

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("equipe", "pessoa"), name="orbita_membro_unico"),
        ]


class Convite(models.Model):
    equipe = models.ForeignKey(Equipe, on_delete=models.CASCADE, related_name="convites")
    email = models.EmailField()
    papel = models.CharField(max_length=10, choices=Membro.Papel, default=Membro.Papel.MEMBRO, db_default="membro")
    acessos = models.JSONField(null=True, blank=True)  # {id do quadro: nível}, dados ao aceitar
    assinatura = models.CharField(max_length=64, unique=True)
    expira_em = models.DateTimeField()
    encerrado_em = models.DateTimeField(null=True)

    @property
    def ativo(self):
        return self.encerrado_em is None and self.expira_em > timezone.now()


class Projeto(models.Model):
    """Agrupador opcional de quadros: escopo, responsável, prioridade e estado. Arquivar preserva o histórico."""

    class Estado(models.TextChoices):
        ATIVO = "ativo", "Ativo"
        PAUSADO = "pausado", "Pausado"
        CONCLUIDO = "concluido", "Concluído"
        ARQUIVADO = "arquivado", "Arquivado"

    class Prioridade(models.TextChoices):
        BAIXA = "baixa", "Baixa"
        MEDIA = "media", "Média"
        ALTA = "alta", "Alta"
        CRITICA = "critica", "Crítica"

    class Disciplina(models.TextChoices):
        MECANICA = "mecanica", "Mecânica"
        ELETRICA = "eletrica", "Elétrica"
        CIVIL = "civil", "Civil"
        AUTOMACAO = "automacao", "Automação"
        INSTRUMENTACAO = "instrumentacao", "Instrumentação"
        TUBULACAO = "tubulacao", "Tubulação"
        OUTRA = "outra", "Outra"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    equipe = models.ForeignKey(Equipe, on_delete=models.CASCADE, related_name="projetos")
    codigo = models.CharField("código", max_length=30, blank=True)
    titulo = models.CharField("título", max_length=80)
    descricao = models.TextField("descrição", max_length=2000, blank=True)
    responsavel = models.ForeignKey(Pessoa, null=True, blank=True, on_delete=models.SET_NULL, related_name="projetos_responsavel")
    disciplina = models.CharField("disciplina predominante", max_length=20, choices=Disciplina, blank=True, default="")
    prioridade = models.CharField(max_length=8, choices=Prioridade, default=Prioridade.MEDIA)
    estado = models.CharField(max_length=10, choices=Estado, default=Estado.ATIVO)
    criado_em = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        constraints = [models.UniqueConstraint(
            fields=("equipe", "codigo"), condition=~models.Q(codigo=""), name="orbita_projeto_codigo_unico",
        )]
        indexes = [models.Index(fields=("equipe", "estado"), name="orb_projeto_equipe_estado")]


class QuadrosAtivos(models.Manager):
    def get_queryset(self):
        quadros = super().get_queryset().filter(
            estado=Quadro.Estado.ATIVO, modelo_quadro=False, equipe__estado=Equipe.Estado.ATIVA,
        )
        # equipe.quadros e projeto.quadros: se a área veio de uma pessoa, só o que ela vê (ver orbita.acesso)
        pessoa = getattr(getattr(self, "instance", None), "visto_por", None)
        return self._restringir(quadros, pessoa) if pessoa else quadros

    @staticmethod
    def _restringir(quadros, pessoa, editar=False):
        from .acesso import filtro
        return quadros.filter(filtro(pessoa, editar))

    def para(self, pessoa, editar=False):
        """Os quadros que a pessoa vê (ou edita), em todas as áreas dela."""
        return self._restringir(self.get_queryset(), pessoa, editar)


class Quadro(models.Model):
    class Estado(models.TextChoices):
        ATIVO = "ativo", "Ativo"
        ARQUIVADO = "arquivado", "Arquivado"
        LIXEIRA = "lixeira", "Lixeira"

    class Tipo(models.TextChoices):
        AUTO = "auto", "Automático"
        PROJETOS = "projetos", "Carteira de projetos"
        TAREFAS = "tarefas", "Quadro de tarefas"

    tipo = models.CharField(max_length=10, choices=Tipo, default=Tipo.AUTO, db_default="auto")

    @property
    def conta_projetos(self):
        if self.tipo != self.Tipo.AUTO:
            return self.tipo == self.Tipo.PROJETOS
        # Mantém a regra dos quadros anteriores, mesmo quando o valor da NTI estiver em branco.
        return any(c["id"] == "nti" for c in self.documento.get("layout", {}).get("colunas", []))

    # Também se aplica às relações equipe.quadros e projeto.quadros.
    objects = QuadrosAtivos()
    todos = models.Manager()
    estado = models.CharField(max_length=10, choices=Estado, default=Estado.ATIVO, db_default="ativo")
    modelo_quadro = models.BooleanField(default=False, db_default=False)
    privado = models.BooleanField(default=False, db_default=False)  # só a lista de acesso e o dono da área veem
    # fora do documento, que qualquer membro envia: só o planejamento muda. Ver orbita.dependencias.MODOS
    dependencias = models.CharField(max_length=10, default="", db_default="", blank=True)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    equipe = models.ForeignKey(Equipe, on_delete=models.CASCADE, related_name="quadros")
    projeto = models.ForeignKey(Projeto, null=True, blank=True, on_delete=models.SET_NULL, related_name="quadros")
    documento = models.JSONField()
    excluidas = models.JSONField(default=list, blank=True, editable=False)  # ver orbita.excluidas
    revisao = models.PositiveBigIntegerField(default=1)
    arquivos_revisao = models.PositiveBigIntegerField(default=0, editable=False)
    ultima_operacao = models.UUIDField(null=True, editable=False)
    modificado_em = models.DateTimeField(auto_now=True)
    acompanhantes = models.ManyToManyField(Pessoa, blank=True, related_name="quadros_acompanhados")  # ver orbita.afazeres


class AcessoQuadro(models.Model):
    """A lista de um quadro: convidados e, num quadro privado, todos os demais. Ver orbita.acesso."""

    class Nivel(models.TextChoices):
        VER = "ver", "Pode ver"
        EDITAR = "editar", "Pode editar"

    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="acessos")
    pessoa = models.ForeignKey(Pessoa, on_delete=models.CASCADE, related_name="acessos")
    nivel = models.CharField(max_length=6, choices=Nivel, default=Nivel.EDITAR)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("quadro", "pessoa"), name="orbita_acesso_unico")]


class PresencaQuadro(models.Model):
    """Quem está com o quadro aberto agora; atualizado a cada poucos segundos pela página."""
    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="presencas")
    pessoa = models.ForeignKey(Pessoa, on_delete=models.CASCADE, related_name="presencas")
    foco = models.CharField(max_length=120, blank=True)
    visto_em = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("quadro", "pessoa"), name="orbita_presenca_unica")]
        indexes = [models.Index(fields=("quadro", "visto_em"), name="orb_presenca_recente")]


class CaixaEmail(models.Model):
    chave = models.CharField(max_length=64, primary_key=True)
    validade_uid = models.PositiveBigIntegerField()
    ultimo_uid = models.PositiveBigIntegerField(default=0)


class ArquivoQuadro(models.Model):
    class Categoria(models.TextChoices):
        IMAGEM = "imagem", "Imagem"
        PDF = "pdf", "PDF"
        OFFICE = "office", "Microsoft Office"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="arquivos")
    tarefa_id = models.CharField(max_length=40, blank=True)
    tarefa_nome = models.CharField(max_length=120, blank=True)
    enviado_por = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="arquivos_enviados")
    autor_nome = models.CharField(max_length=60)
    nome = models.CharField(max_length=240)
    categoria = models.CharField(max_length=8, choices=Categoria)
    extensao = models.CharField(max_length=4)
    tamanho = models.PositiveBigIntegerField()
    conteudo = models.FileField(upload_to="anexos", max_length=160, editable=False)
    enviado_em = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        indexes = [
            models.Index(fields=("quadro", "-enviado_em", "-id"), name="orb_arquivo_quadro_data"),
            models.Index(fields=("quadro", "tarefa_id", "-enviado_em"), name="orb_arquivo_tarefa_data"),
        ]


@receiver(post_delete, sender=ArquivoQuadro)
def limpar_conteudo_do_arquivo(sender, instance, using, **kwargs):
    conteudo = instance.conteudo
    if conteudo.name:
        transaction.on_commit(partial(remover_do_armazenamento, conteudo.storage, conteudo.name), using=using, robust=True)


class MoldeProjeto(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    equipe = models.ForeignKey(Equipe, on_delete=models.CASCADE, related_name="moldes")
    nome = models.CharField(max_length=80)
    passos = models.JSONField()
    revisao = models.PositiveBigIntegerField(default=1)


class Indisponibilidade(models.Model):
    equipe = models.ForeignKey(Equipe, on_delete=models.CASCADE, related_name="indisponibilidades")
    membro = models.ForeignKey(Membro, null=True, blank=True, on_delete=models.CASCADE)
    nome = models.CharField(max_length=80)
    inicio = models.DateField()
    fim = models.DateField()

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(fim__gte=models.F("inicio")), name="orbita_ausencia_datas"),
        ]


class Notificacao(models.Model):
    class Tipo(models.TextChoices):
        MENCAO = "mencao", "Menção em tarefa"
        ATRIBUICAO = "atribuicao", "Nova atribuição"
        BLOQUEIO = "bloqueio", "Tarefa parada"
        PRAZO = "prazo", "Prazo próximo"
        ATRASO = "atraso", "Prazo vencido"
        AUTOMACAO = "automacao", "Automação"
        FORMULARIO = "formulario", "Resposta de formulário"
        INSCRICAO = "inscricao", "Tarefa que você acompanha"
        PENDENCIA = "pendencia", "Pendência"

    destinatario = models.ForeignKey(Membro, on_delete=models.CASCADE, related_name="notificacoes")
    quadro = models.ForeignKey(Quadro, on_delete=models.SET_NULL, null=True, blank=True)
    tarefa = models.CharField(max_length=40, blank=True, default="")
    tipo = models.CharField(max_length=10, choices=Tipo)
    chave = models.CharField(max_length=64)
    mensagem = models.CharField(max_length=254)
    criada_em = models.DateTimeField(default=timezone.now)
    lida_em = models.DateTimeField(null=True, blank=True)
    email_em = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("destinatario", "chave"), name="orbita_notificacao_unica"),
        ]
        indexes = [
            models.Index(fields=("destinatario", "-criada_em", "-id"), name="orb_notificacao_tempo"),
            models.Index(fields=("destinatario",), condition=models.Q(lida_em__isnull=True), name="orb_notificacao_pendente"),
        ]


class Formulario(models.Model):
    """As perguntas de uma aba "Formulário" e o link para responder. O formato de `config` é conferido em orbita.formularios."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="formularios")
    aba = models.CharField(max_length=40)
    token = models.CharField(max_length=43, unique=True)
    aberto = models.BooleanField(default=True)
    publico = models.BooleanField(default=False)
    config = models.JSONField()
    criado_em = models.DateTimeField(default=timezone.now)
    criado_por = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        constraints = [models.UniqueConstraint(fields=("quadro", "aba"), name="orbita_formulario_da_aba")]


class EnvioFormulario(models.Model):
    """Uma resposta. `chave` vem da página e impede que um clique duplo crie duas tarefas."""
    formulario = models.ForeignKey(Formulario, on_delete=models.CASCADE, related_name="envios")
    chave = models.UUIDField()
    tarefa = models.CharField(max_length=40)
    em = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("formulario", "chave"), name="orbita_envio_unico")]


class Automacao(models.Model):
    """Uma regra "quando, se, então" de um quadro. O formato de `regra` é conferido em orbita.regras."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="automacoes")
    nome = models.CharField(max_length=80)
    quando = models.CharField(max_length=12)  # o tipo do gatilho, repetido aqui para achar as de data sem abrir a regra
    regra = models.JSONField()
    ativa = models.BooleanField(default=True)
    ativada_em = models.DateTimeField(default=timezone.now)
    criada_em = models.DateTimeField(default=timezone.now, editable=False)
    atualizada_em = models.DateTimeField(auto_now=True)
    criada_por = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="+")
    # quem salvou uma regra que age em outros quadros: ela só roda enquanto essa pessoa puder editá-los
    autoriza = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ("criada_em", "id")


class ExecucaoAutomacao(models.Model):
    automacao = models.ForeignKey(Automacao, on_delete=models.CASCADE, related_name="execucoes")
    em = models.DateTimeField(default=timezone.now, db_index=True)
    tarefa = models.CharField(max_length=40, blank=True)
    tarefa_nome = models.CharField(max_length=120, blank=True)
    resumo = models.CharField(max_length=400, blank=True)
    erro = models.CharField(max_length=200, blank=True)
    chave = models.CharField(max_length=60, null=True)  # nas regras de data e de horário, para não rodar duas vezes

    class Meta:
        ordering = ("-em", "-id")
        constraints = [models.UniqueConstraint(fields=("automacao", "chave"), name="orbita_execucao_unica")]


class Transferencia(models.Model):
    """O que é preciso para desfazer uma tarefa movida ou copiada para outro quadro. Vale um dia; ver orbita.transferir."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    origem = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="+")
    destino = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="+")
    pessoa = models.ForeignKey(Pessoa, on_delete=models.CASCADE, related_name="+")
    em = models.DateTimeField(default=timezone.now, db_index=True)
    dados = models.JSONField()


class Limite(models.Model):
    """Quantas vezes algo aberto ao público foi usado numa janela de tempo. Ver orbita.limites."""
    chave = models.CharField(max_length=64, primary_key=True)
    usos = models.PositiveIntegerField(default=0)
    expira_em = models.DateTimeField(db_index=True)


class EventoAuditoria(models.Model):
    class Objeto(models.TextChoices):
        EQUIPE = "equipe", "Equipe"
        QUADRO = "quadro", "Quadro"
        GRUPO = "grupo", "Grupo"
        TAREFA = "tarefa", "Tarefa"
        CONVITE = "convite", "Convite"
        MEMBRO = "membro", "Membro"
        MOLDE = "molde", "Molde"
        CONFIG = "config", "Configuração"
        AUSENCIA = "ausencia", "Indisponibilidade"
        ARQUIVO = "arquivo", "Arquivo"
        PROJETO = "projeto", "Projeto"
        APONTAMENTO = "horas", "Horas apontadas"

    class Acao(models.TextChoices):
        CRIACAO = "criacao", "Criação"
        IMPORTACAO = "importacao", "Importação"
        ALTERACAO = "alteracao", "Alteração"
        EXCLUSAO = "exclusao", "Exclusão"
        ACEITACAO = "aceitacao", "Aceitação"
        REVOGACAO = "revogacao", "Revogação"

    equipe = models.ForeignKey(Equipe, on_delete=models.CASCADE, related_name="eventos")
    quadro_id = models.UUIDField(null=True)
    quadro_nome = models.CharField(max_length=80, blank=True)
    autor_id = models.UUIDField()
    autor_nome = models.CharField(max_length=60)
    autor_email = models.EmailField()
    ocorrido_em = models.DateTimeField(default=timezone.now, editable=False)
    objeto = models.CharField(max_length=8, choices=Objeto)
    acao = models.CharField(max_length=10, choices=Acao)
    alvo_id = models.CharField(max_length=40)
    alvo_nome = models.CharField(max_length=254)
    mudancas = models.JSONField(default=dict)
    contexto = models.JSONField(default=dict)

    class Meta:
        indexes = [
            models.Index(fields=("equipe", "-ocorrido_em", "-id"), name="orb_audit_equipe_tempo"),
            models.Index(fields=("equipe", "quadro_id", "-ocorrido_em", "-id"), name="orb_audit_quadro_tempo"),
            models.Index(fields=("equipe", "quadro_id", "alvo_id", "ocorrido_em", "id"),
                         condition=models.Q(objeto="tarefa"), name="orb_audit_tarefa_tempo"),
        ]


class LinhaBase(models.Model):
    """Versão imutável do cronograma de um quadro (baseline); o replanejamento não a altera."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="linhas_base")
    versao = models.PositiveIntegerField()
    motivo = models.CharField(max_length=240)
    autor = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="+")
    autor_nome = models.CharField(max_length=60)
    criada_em = models.DateTimeField(default=timezone.now, editable=False)
    itens = models.JSONField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("quadro", "versao"), name="orbita_linha_base_versao")]
        ordering = ("-versao",)


class MedicaoAvanco(models.Model):
    """Fotografia do avanço real em uma data de status; o replanejamento não reescreve o histórico."""

    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="medicoes")
    data = models.DateField()
    real = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    base = models.CharField(max_length=8, blank=True)
    versao_base = models.PositiveIntegerField(null=True)
    autor_nome = models.CharField(max_length=60)
    registrada_em = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("quadro", "data"), name="orbita_medicao_por_data")]
        ordering = ("data",)


class Apontamento(models.Model):
    """Horas trabalhadas por uma pessoa em uma tarefa, em um dia."""

    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="apontamentos")
    tarefa_id = models.CharField(max_length=40)
    pessoa = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="apontamentos")
    pessoa_nome = models.CharField(max_length=60)
    data = models.DateField()
    horas = models.DecimalField(max_digits=4, decimal_places=2)
    descricao = models.CharField(max_length=200, blank=True)
    criado_em = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(horas__gt=0, horas__lte=24), name="orbita_apontamento_horas"),
        ]
        indexes = [
            models.Index(fields=("quadro", "tarefa_id"), name="orb_apontamento_tarefa"),
            models.Index(fields=("pessoa", "data"), name="orb_apontamento_dia"),
        ]
        ordering = ("-data", "-id")


class Reprogramacao(models.Model):
    """Mudança da data de término prevista de uma tarefa; o motivo pode ser informado depois."""

    class Motivo(models.TextChoices):
        CLIENTE = "cliente", "Cliente"
        ESCOPO = "escopo", "Mudança de escopo"
        PROJETISTA = "projetista", "Projetista"
        VERBA = "verba", "Verba"
        INTERNO = "interno", "Equipe interna"
        OUTRO = "outro", "Outro"

    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="reprogramacoes")
    tarefa_id = models.CharField(max_length=40)
    de = models.DateField()
    para = models.DateField(null=True)  # nulo: a data foi retirada
    motivo = models.CharField(max_length=10, choices=Motivo, blank=True)
    observacao = models.CharField(max_length=200, blank=True)
    autor = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="+")
    autor_nome = models.CharField(max_length=60)
    criado_em = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        indexes = [models.Index(fields=("quadro", "tarefa_id"), name="orb_reprogramacao_tarefa")]
        ordering = ("-criado_em", "-id")


class Pendencia(models.Model):
    """O que um projeto está esperando para andar: de quem, até quando e se ele fica travado enquanto isso."""

    class Tipo(models.TextChoices):
        INFORMACAO = "informacao", "Falta de informação"
        CLIENTE = "cliente", "Resposta do cliente"
        MATERIAL = "material", "Material"
        DISCIPLINA = "disciplina", "Outra disciplina"
        LIBERACAO = "liberacao", "Acesso ou liberação"
        OUTRO = "outro", "Outro"

    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="pendencias")
    tarefa_id = models.CharField(max_length=40)
    tipo = models.CharField(max_length=10, choices=Tipo)
    descricao = models.CharField(max_length=300)
    trava = models.BooleanField(default=True)
    responsavel = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="pendencias")
    responsavel_nome = models.CharField(max_length=60, blank=True)  # sem responsavel: alguém de fora, como o cliente
    prazo = models.DateField(null=True)
    aberta_por = models.ForeignKey(Pessoa, null=True, on_delete=models.SET_NULL, related_name="+")
    aberta_por_nome = models.CharField(max_length=60)
    criado_em = models.DateTimeField(default=timezone.now, editable=False)
    resolvida_em = models.DateTimeField(null=True)
    resolvida_por_nome = models.CharField(max_length=60, blank=True)
    solucao = models.CharField(max_length=300, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=("quadro", "tarefa_id"), name="orb_pendencia_tarefa"),
            models.Index(fields=("responsavel", "prazo"), condition=models.Q(resolvida_em__isnull=True), name="orb_pendencia_aberta"),
        ]
        ordering = ("criado_em", "id")


class VinculoAvanco(models.Model):
    """O avanço da tarefa vem de uma linha do cronograma em outro quadro da equipe."""

    quadro = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="vinculos_avanco")
    tarefa_id = models.CharField(max_length=40)
    origem = models.ForeignKey(Quadro, on_delete=models.CASCADE, related_name="alimenta")
    origem_tarefa_id = models.CharField(max_length=40)
    criado_em = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("quadro", "tarefa_id"), name="orbita_vinculo_avanco_unico")]


class Afazer(models.Model):
    """Item do To Do pessoal. Só quem criou lê e altera: fica fora da auditoria, da busca e das telas da equipe."""

    class Tipo(models.TextChoices):
        TAREFA = "tarefa", "Tarefa"
        REUNIAO = "reuniao", "Reunião"
        PROJETO = "projeto", "Projeto"
        OUTRO = "outro", "Outro"

    class Prioridade(models.TextChoices):
        URGENTE = "urgente", "Urgente"
        ALTA = "alta", "Alta"
        MEDIA = "media", "Média"
        BAIXA = "baixa", "Baixa"

    class Status(models.TextChoices):
        NAO = "nao", "Não iniciado"
        ANDAMENTO = "andamento", "Em andamento"
        PARADO = "parado", "Parado"
        FEITO = "feito", "Feito"

    class Repete(models.TextChoices):
        DIA = "dia", "Todo dia"
        UTIL = "util", "Dias úteis"
        SEMANA = "semana", "Toda semana"
        MES = "mes", "Todo mês"
        ANO = "ano", "Todo ano"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    pessoa = models.ForeignKey(Pessoa, on_delete=models.CASCADE, related_name="afazeres")
    titulo = models.CharField(max_length=200)
    tipo = models.CharField(max_length=10, choices=Tipo, default=Tipo.TAREFA)
    prioridade = models.CharField(max_length=10, choices=Prioridade, blank=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.NAO)
    data = models.DateField(null=True, blank=True)
    hora = models.TimeField(null=True, blank=True)
    notas = models.TextField(max_length=2000, blank=True)
    repete = models.CharField(max_length=6, choices=Repete, blank=True, default="", db_default="")
    repete_dia = models.PositiveSmallIntegerField(null=True, editable=False)  # dia do mês pedido: 31/01 → 28/02 → 31/03
    concluido_em = models.DateTimeField(null=True, editable=False)
    criado_em = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(hora=None) | models.Q(data__isnull=False), name="orbita_afazer_hora_com_data"),
        ]
        indexes = [models.Index(fields=("pessoa", "concluido_em"), name="orb_afazer_pessoa")]
        ordering = ("criado_em", "id")


class MudancaAfazer(models.Model):
    """O registro de um item do To Do, tão pessoal quanto ele. Sem chave para o item: desfazer uma exclusão traz o registro de volta."""

    class Tipo(models.TextChoices):
        ALTERACAO = "alteracao", "Alteração"
        EXCLUSAO = "exclusao", "Exclusão"
        RESTAURACAO = "restauracao", "Restauração"

    pessoa = models.ForeignKey(Pessoa, on_delete=models.CASCADE, related_name="+")
    afazer = models.UUIDField(db_index=True)
    em = models.DateTimeField(default=timezone.now)
    tipo = models.CharField(max_length=11, choices=Tipo, default=Tipo.ALTERACAO)
    mudancas = models.JSONField(default=dict)  # {campo: [antes, depois]}; na exclusão, {"criado_em": quando o item nasceu}

    class Meta:
        ordering = ("-em", "-id")


class ConversaIA(models.Model):
    """Uma conversa com a IA (orbita.agente). Só quem conversou a lê, e ela some depois de alguns dias sem uso."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    pessoa = models.ForeignKey(Pessoa, on_delete=models.CASCADE, related_name="conversas_ia")
    itens = models.JSONField(default=list)  # o que vai e volta do modelo, no formato da API
    mensagens = models.JSONField(default=list)  # o que a tela mostra
    pendentes = models.JSONField(default=list)  # ações que esperam a confirmação da pessoa
    passos = models.PositiveSmallIntegerField(default=0)  # quantas vezes o modelo já foi chamado neste pedido
    continua = models.BooleanField(default=False)  # o modelo pediu ações e ainda precisa ver o resultado
    parar = models.BooleanField(default=False)  # a pessoa pediu para parar no meio de um passo
    ocupada_ate = models.DateTimeField(null=True)
    usada_em = models.DateTimeField(default=timezone.now, db_index=True)
