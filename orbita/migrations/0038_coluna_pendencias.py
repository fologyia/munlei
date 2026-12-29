"""A coluna Pendências nas carteiras de OS que já existem, ao lado do farol."""
from django.db import migrations

COLUNA = {"id": "pendencias", "tipo": "pendencias", "nome": "Pendências", "largura": 190}


def acrescentar(apps, schema_editor):
    Quadro = apps.get_model("orbita", "Quadro")
    for quadro in Quadro._base_manager.only("pk", "documento").iterator(chunk_size=50):
        colunas = (quadro.documento.get("layout") or {}).get("colunas", [])
        chaves = [c["id"] for c in colunas]
        if not {"farol", "avanco"} <= set(chaves) or "pendencias" in chaves or len(colunas) > 79:
            continue  # só carteiras; nas outras a coluna é escolhida em "+ Coluna"
        colunas.insert(chaves.index("farol") + 1, dict(COLUNA))
        Quadro._base_manager.filter(pk=quadro.pk).update(documento=quadro.documento)


class Migration(migrations.Migration):

    dependencies = [
        ("orbita", "0037_pendencias"),
    ]

    operations = [migrations.RunPython(acrescentar, migrations.RunPython.noop)]
