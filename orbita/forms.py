from django import forms
from django.contrib.auth.forms import AuthenticationForm, BaseUserCreationForm

from .models import Membro, Pessoa, email_normalizado


class EntrarForm(AuthenticationForm):
    username = forms.EmailField(label="E-mail", widget=forms.EmailInput(attrs={"autocomplete": "username"}))

    def clean_username(self):
        return email_normalizado(self.cleaned_data["username"])


class ContaConvidadaForm(BaseUserCreationForm):
    class Meta:
        model = Pessoa
        fields = ("first_name",)
        widgets = {"first_name": forms.TextInput(attrs={"autocomplete": "name"})}

    def __init__(self, email, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.instance.email = email


class PrimeiraContaForm(BaseUserCreationForm):
    class Meta:
        model = Pessoa
        fields = ("first_name", "email")

    def clean_email(self):
        return email_normalizado(self.cleaned_data["email"])


class EmailForm(forms.Form):
    email = forms.EmailField(label="E-mail", max_length=254, widget=forms.EmailInput(attrs={"autocomplete": "username"}))

    def clean_email(self):
        return email_normalizado(self.cleaned_data["email"])


class NomeForm(forms.Form):
    nome = forms.CharField(label="Nome", max_length=80)


class ResponsavelSemAcessoForm(forms.Form):
    nome = forms.CharField(label="Nome", max_length=60)


class ResponsavelField(forms.ModelChoiceField):
    def label_from_instance(self, pessoa):
        return pessoa.first_name


class ConviteForm(forms.Form):
    email = forms.EmailField(label="E-mail da pessoa", max_length=254)
    papel = forms.ChoiceField(choices=Membro.Papel, required=False)

    def clean_papel(self):
        return self.cleaned_data["papel"] or Membro.Papel.MEMBRO

    def clean_email(self):
        return email_normalizado(self.cleaned_data["email"])
