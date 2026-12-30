"""Como os formulários do Django aparecem nas telas (FORM_RENDERER em settings.py)."""
from django.forms.boundfield import BoundField
from django.forms.renderers import DjangoTemplates


class Campo(BoundField):
    """O nome do campo sem os dois-pontos que o Django põe no fim, como nas telas desenhadas pelo navegador."""

    def label_tag(self, contents=None, attrs=None, label_suffix=None, tag=None):
        return super().label_tag(contents, attrs, "", tag)


class Desenho(DjangoTemplates):
    bound_field_class = Campo
