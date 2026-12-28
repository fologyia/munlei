"""{% estatico 'js/x.js' %}: URL do arquivo estático com ?v= da data de modificação.

Sem isso, o navegador reaproveita JS/CSS antigos depois de uma atualização e a página
mistura versões. O valor muda sempre que o arquivo muda (também no Caddy em produção,
que serve os mesmos arquivos copiados de site/).
"""
from django import template
from django.conf import settings
from django.templatetags.static import static

register = template.Library()


@register.simple_tag
def estatico(caminho):
    arquivo = settings.SITE / caminho
    try:
        versao = format(int(arquivo.stat().st_mtime), "x")
    except OSError:
        return static(caminho)
    return f"{static(caminho)}?v={versao}"
