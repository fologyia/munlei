"""A visualização "Tarefas atribuídas a mim" nos quadros que já existem, logo depois da principal."""
from django.db import migrations

ABA = {"id": "minhas", "tipo": "tabela", "nome": "Tarefas atribuídas a mim",
       "avancado": {"modo": "every", "regras": [{"campo": "pessoa", "op": "igual", "valor": "@eu"}]}}


def acrescentar(apps, schema_editor):
    Quadro = apps.get_model("orbita", "Quadro")
    for quadro in Quadro._base_manager.only("pk", "documento").iterator(chunk_size=50):
        abas = (quadro.documento.get("layout") or {}).get("abas")
        if not abas or len(abas) >= 80 or any(a["id"] == "minhas" for a in abas):
            continue  # sem layout, o quadro já abre com as visualizações iniciais
        lugar = next((i for i, a in enumerate(abas) if a["id"] == "tabela"), 0) + 1
        abas.insert(lugar, ABA)
        Quadro._base_manager.filter(pk=quadro.pk).update(documento=quadro.documento)


class Migration(migrations.Migration):

    dependencies = [
        ("orbita", "0032_entre_quadros"),
    ]

    operations = [migrations.RunPython(acrescentar, migrations.RunPython.noop)]
