from django.contrib.auth.decorators import login_required

from .avanco_views import para_aba


@login_required
def caminho_critico(request, quadro_id):
    return para_aba(request, quadro_id, "gantt")
