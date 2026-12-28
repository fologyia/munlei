"""% previsto e desvio nas carteiras de OS que já existem, e a aba "Tarefas atribuídas a mim" só com o que se preenche."""
from django.db import migrations

MINHAS = {"nti", "pessoa", "status", "crono", "previsto", "avanco", "desvio"}
NOVAS = (("previsto", "% previsto", 120, 0), ("desvio", "Desvio", 100, 1))  # posição a partir da coluna de avanço


def acrescentar(apps, schema_editor):
    Quadro = apps.get_model("orbita", "Quadro")
    for quadro in Quadro._base_manager.only("pk", "documento").iterator(chunk_size=50):
        layout = quadro.documento.get("layout") or {}
        colunas = layout.get("colunas", [])
        chaves = {c["id"] for c in colunas}
        if not {"farol", "avanco"} <= chaves or chaves & {"previsto", "desvio"} or len(colunas) > 78:
            continue  # só carteiras; nas outras a coluna é escolhida em "+ Coluna"
        for chave, nome, largura, depois in NOVAS:
            lugar = next(i for i, c in enumerate(colunas) if c["id"] == "avanco") + depois
            colunas.insert(lugar, {"id": chave, "tipo": chave, "nome": nome, "largura": largura})
        for aba in layout["abas"]:
            if aba["id"] == "minhas" and "ocultas" not in aba:  # quem já escolheu as colunas dela fica como está
                ocultas = [c["id"] for c in colunas if c["id"] not in MINHAS] + ["cargo", "dias"]
                aba["ocultas"] = ocultas[:80]
        Quadro._base_manager.filter(pk=quadro.pk).update(documento=quadro.documento)


class Migration(migrations.Migration):

    dependencies = [
        ("orbita", "0033_aba_minhas_tarefas"),
    ]

    operations = [migrations.RunPython(acrescentar, migrations.RunPython.noop)]
