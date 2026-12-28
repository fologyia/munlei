from django.contrib.auth.views import LogoutView, PasswordChangeView
from django.templatetags.static import static
from django.urls import path, re_path
from django.views.generic import RedirectView

from . import acesso, afazeres, agenda, areas, arquivos, assistente, avanco_views, busca, capacidade, carteira, colunas, conexoes, cpm_views, email_tarefa, feriados, gestao_quadros, historico, horas, importacao, notificacoes, pessoas, planejamento, planejamento_api, projetos, relatorios, reprogramacoes, transferir, views, vinculos_avanco, vinculos_quadro
from .tempo_real import eventos_quadro


class ArquivoDemonstracao(RedirectView):
    def get_redirect_url(self, pasta, arquivo):
        return static(f"{pasta}/{arquivo}")


handler404 = "orbita.views.nao_encontrado"

urlpatterns = [
    path("", views.inicio, name="inicio"),
    re_path(r"^(?P<pasta>css|js|img)/(?P<arquivo>(?:[\w-]+/)*[\w-]+\.[\w-]+)$",
            ArquivoDemonstracao.as_view()),
    path("entrar/", views.Entrar.as_view(), name="entrar"),
    path("primeira-conta/", views.primeira_conta, name="primeira_conta"),
    path("sair/", LogoutView.as_view(), name="sair"),
    path("app/senha/", PasswordChangeView.as_view(template_name="orbita/senha.html", success_url="/app/"),
         name="trocar_senha"),
    path("app/", views.app, name="app"),
    path("app/equipes/<uuid:equipe_id>/", pessoas.equipe, name="equipe"),
    path("api/v1/equipes/<uuid:equipe_id>/area/", areas.gerir_area, name="gerir_area"),
    path("api/v1/equipes/<uuid:equipe_id>/pessoas/", pessoas.api_pessoas, name="api_pessoas"),
    path("app/meu-to-do/", afazeres.afazeres, name="afazeres"),
    path("app/minhas-atividades/", carteira.minhas_atividades_view, name="minhas_atividades"),
    path("app/equipes/<uuid:equipe_id>/projetos/novo/", projetos.novo_projeto, name="novo_projeto"),
    path("app/projetos/<uuid:projeto_id>/", projetos.projeto, name="projeto"),
    path("app/equipes/<uuid:equipe_id>/painel/", carteira.painel_equipe, name="painel_equipe"),
    path("app/equipes/<uuid:equipe_id>/carteira/", carteira.carteira, name="carteira"),
    path("api/v1/equipes/<uuid:equipe_id>/carteira/<uuid:quadro_id>/disciplina/", carteira.definir_disciplina, name="definir_disciplina"),
    path("app/equipes/<uuid:equipe_id>/metricas/", relatorios.metricas, name="metricas"),
    path("app/equipes/<uuid:equipe_id>/metricas/graficos/", relatorios.graficos, name="graficos"),
    path("app/equipes/<uuid:equipe_id>/auditoria/", historico.auditoria, name="auditoria"),
    path("app/equipes/<uuid:equipe_id>/atividade/", historico.atividade, name="atividade"),
    path("api/v1/equipes/<uuid:equipe_id>/atividade/", historico.api_atividade, name="api_atividade"),
    path("app/equipes/<uuid:equipe_id>/capacidade/", capacidade.capacidade, name="capacidade"),
    path("app/equipes/<uuid:equipe_id>/capacidade/configurar/", capacidade.capacidade, {"visao": "ausencias"}, name="configurar_capacidade"),
    path("app/equipes/<uuid:equipe_id>/notificacoes/", notificacoes.notificacoes, name="notificacoes"),
    path("app/equipes/<uuid:equipe_id>/automacoes/", notificacoes.automacoes, name="automacoes"),
    path("api/v1/equipes/<uuid:equipe_id>/automacoes/", notificacoes.api_automacoes, name="api_automacoes"),
    path("api/v1/equipes/<uuid:equipe_id>/capacidade/", capacidade.api_capacidade, name="api_capacidade"),
    path("app/equipes/<uuid:equipe_id>/assistente/", assistente.assistente, name="assistente"),
    path("app/equipes/<uuid:equipe_id>/assistente/orientacoes/", assistente.orientar_assistente, name="orientar_assistente"),
    path("app/equipes/<uuid:equipe_id>/calendario/", agenda.calendario, name="calendario"),
    path("app/equipes/<uuid:equipe_id>/planejamento/", agenda.planejar_tarefas, name="planejar_tarefas"),
    path("app/equipes/<uuid:equipe_id>/moldes/", planejamento.catalogo, name="moldes"),
    path("app/equipes/<uuid:equipe_id>/moldes/novo/", planejamento.editar_molde, name="novo_molde"),
    path("app/equipes/<uuid:equipe_id>/moldes/<slug:chave>/editar/", planejamento.editar_molde, name="editar_molde"),
    path("app/equipes/<uuid:equipe_id>/moldes/<slug:chave>/usar/", planejamento.criar_projeto, name="criar_projeto"),
    path("app/equipes/<uuid:equipe_id>/quadros/", views.criar_quadro, name="criar_quadro"),
    path("app/equipes/<uuid:equipe_id>/responsaveis/", pessoas.criar_responsavel, name="criar_responsavel"),
    path("convites/<slug:token>/", views.aceitar_convite, name="aceitar_convite"),
    path("app/equipes/<uuid:equipe_id>/biblioteca/", gestao_quadros.biblioteca, name="biblioteca_quadros"),
    path("api/v1/equipes/<uuid:equipe_id>/quadros/<uuid:quadro_id>/gestao/", gestao_quadros.gerir, name="gerir_quadro"),
    path("app/quadros/<uuid:quadro_id>/", views.quadro, name="quadro"),
    path("app/quadros/<uuid:quadro_id>/planejamento/", planejamento.replanejar, name="replanejar"),
    path("app/quadros/<uuid:quadro_id>/avanco/", avanco_views.avanco, name="avanco"),
    path("app/quadros/<uuid:quadro_id>/caminho-critico/", cpm_views.caminho_critico, name="caminho_critico"),
    path("app/quadros/<uuid:quadro_id>/curva-s/", avanco_views.curva_s, name="curva_s"),
    path("app/quadros/<uuid:quadro_id>/arquivos/", arquivos.arquivos_quadro, name="arquivos_quadro"),
    path("app/quadros/<uuid:quadro_id>/arquivos/resumo/", arquivos.arquivos_resumo, name="arquivos_resumo"),
    path("app/quadros/<uuid:quadro_id>/email/<str:tarefa_id>/", email_tarefa.link_email_tarefa, name="link_email_tarefa"),
    path("app/quadros/<uuid:quadro_id>/arquivos/tarefa/<str:tarefa_id>/", arquivos.arquivos_tarefa, name="arquivos_tarefa"),
    path("app/quadros/<uuid:quadro_id>/arquivos/<uuid:arquivo_id>/baixar/", arquivos.baixar_arquivo, name="baixar_arquivo"),
    path("app/quadros/<uuid:quadro_id>/arquivos/<uuid:arquivo_id>/remover/", arquivos.excluir_arquivo, name="excluir_arquivo"),
    path("api/v1/afazeres/", afazeres.api_afazeres, name="api_afazeres"),
    path("api/v1/busca/", busca.api_busca, name="api_busca"),
    path("api/v1/avisos/", notificacoes.api_avisos, name="api_avisos"),
    path("api/v1/equipes/<uuid:equipe_id>/agenda/", agenda.api_agenda, name="api_agenda"),
    path("api/v1/quadros/<uuid:quadro_id>/colunas/", colunas.dados_colunas, name="dados_colunas"),
    path("api/v1/quadros/<uuid:quadro_id>/conectar/<uuid:outro_id>/", conexoes.tarefas_para_conectar, name="tarefas_para_conectar"),
    path("api/v1/quadros/<uuid:quadro_id>/painel/", conexoes.dados_painel, name="dados_painel"),
    path("api/v1/quadros/<uuid:quadro_id>/transferir/", transferir.transferir, name="transferir"),
    path("api/v1/quadros/<uuid:quadro_id>/acesso/", acesso.api_acesso, name="api_acesso"),
    path("api/v1/quadros/<uuid:quadro_id>/", views.api_quadro, name="api_quadro"),
    path("api/v1/quadros/<uuid:quadro_id>/eventos/", eventos_quadro, name="eventos_quadro"),
    path("api/v1/quadros/<uuid:quadro_id>/operacoes/", views.api_operacoes, name="api_operacoes"),
    path("api/v1/quadros/<uuid:quadro_id>/planejamento/", planejamento_api.api_planejamento, name="api_planejamento"),
    path("api/v1/quadros/<uuid:quadro_id>/linha-base/", planejamento_api.api_linha_base, name="api_linha_base"),
    path("api/v1/quadros/<uuid:quadro_id>/feriados/", feriados.api_feriados, name="api_feriados"),
    path("api/v1/quadros/<uuid:quadro_id>/planilha/", importacao.api_importar, name="api_importar"),
    path("api/v1/quadros/<uuid:quadro_id>/horas/<str:tarefa_id>/", horas.api_apontamentos, name="api_apontamentos"),
    path("api/v1/quadros/<uuid:quadro_id>/reprogramacoes/<str:tarefa_id>/", reprogramacoes.api_reprogramacoes, name="api_reprogramacoes"),
    path("api/v1/quadros/<uuid:quadro_id>/avanco-ligado/<str:tarefa_id>/", vinculos_avanco.api_vinculo_avanco, name="api_vinculo_avanco"),
    path("api/v1/quadros/<uuid:quadro_id>/vinculos/<str:tarefa_id>/", vinculos_quadro.api_vinculos, name="api_vinculos"),
    path("api/v1/quadros/<uuid:quadro_id>/presenca/", views.api_presenca, name="api_presenca"),
    path("api/v1/equipes/<uuid:equipe_id>/quadros/importar/", views.importar_quadro, name="importar_quadro"),
]
