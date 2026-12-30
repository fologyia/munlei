import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
SITE = BASE_DIR / "site"
DEBUG = os.environ.get("ORB_ENV", "development") != "production"


def configuracao(nome, desenvolvimento=""):
    valor = os.environ.get(nome)
    if not valor and not DEBUG:
        raise ImproperlyConfigured(f"Configure {nome} para produção.")
    return valor or desenvolvimento


SECRET_KEY = configuracao("DJANGO_SECRET_KEY", "django-insecure-orbita-local-" + "dev" * 14)
DOMINIO = configuracao("ORB_DOMAIN", "localhost")
ALLOWED_HOSTS = [DOMINIO] if not DEBUG else ["localhost", "127.0.0.1", "[::1]"]
SECURE_REFERRER_POLICY = "same-origin"
if not DEBUG:
    CSRF_TRUSTED_ORIGINS = [f"https://{DOMINIO}"]
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 31536000

ROOT_URLCONF = "orbita.urls"
WSGI_APPLICATION = "orbita.wsgi.application"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.staticfiles",
    "axes",
    "orbita",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "axes.middleware.AxesMiddleware",
    "orbita.acesso.Porteiro",
]
FORM_RENDERER = "orbita.desenho.Desenho"

TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [SITE / "partials"],
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": ["django.template.context_processors.request", "orbita.notificacoes.topo"]},
}]

if os.environ.get("POSTGRES_HOST") or not DEBUG:
    DATABASES = {"default": {
        "ENGINE": "django.db.backends.postgresql",
        "HOST": configuracao("POSTGRES_HOST", "127.0.0.1"),
        "PORT": os.environ.get("POSTGRES_PORT", "5432"),
        "NAME": configuracao("POSTGRES_DB", "orbita"),
        "USER": configuracao("POSTGRES_USER", "orbita"),
        "PASSWORD": configuracao("POSTGRES_PASSWORD"),
        "CONN_MAX_AGE": 0,
    }}
else:
    DATABASES = {"default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": os.environ.get("ORB_DATABASE_PATH", BASE_DIR / "orbita.sqlite3"),
        "OPTIONS": {"transaction_mode": "IMMEDIATE"},
    }}

AUTH_USER_MODEL = "orbita.Pessoa"
AUTHENTICATION_BACKENDS = ["axes.backends.AxesStandaloneBackend", "django.contrib.auth.backends.ModelBackend"]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": f"django.contrib.auth.password_validation.{validador}"}
    for validador in ("UserAttributeSimilarityValidator", "MinimumLengthValidator",
                     "CommonPasswordValidator", "NumericPasswordValidator")
]
AXES_FAILURE_LIMIT = 8
AXES_COOLOFF_TIME = 0.25
AXES_LOCKOUT_PARAMETERS = [["username", "ip_address"]]
AXES_CLIENT_IP_CALLABLE = "orbita.seguranca.ip_cliente"
LOGIN_URL = "entrar"
LOGIN_REDIRECT_URL = "/app/?abrir=1"
LOGOUT_REDIRECT_URL = "inicio"
CSRF_FAILURE_VIEW = "orbita.seguranca.falha_csrf"
X_FRAME_OPTIONS = "SAMEORIGIN"
DATA_UPLOAD_MAX_MEMORY_SIZE = 2 * 1024 * 1024
LIMITE_ARQUIVO_BYTES = 25 * 1024 * 1024
MEDIA_ROOT = Path(os.environ.get("ORB_ARQUIVOS_DIR", BASE_DIR / "arquivos"))
FILE_UPLOAD_MAX_MEMORY_SIZE = 512 * 1024
FILE_UPLOAD_PERMISSIONS = 0o600
FILE_UPLOAD_DIRECTORY_PERMISSIONS = 0o700
FILE_UPLOAD_HANDLERS = [
    "orbita.uploads.LimiteDeArquivos",
    "django.core.files.uploadhandler.MemoryFileUploadHandler",
    "django.core.files.uploadhandler.TemporaryFileUploadHandler",
]

OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "").strip()
ORB_OPENAI_MODEL = os.environ.get("ORB_OPENAI_MODEL", "gpt-6.2-sol").strip()
# quanto o modelo raciocina antes de responder: low, medium ou high; vazio para modelos que não aceitam o ajuste
ORB_OPENAI_ESFORCO = os.environ.get("ORB_OPENAI_ESFORCO", "low").strip().lower()
ORB_OLLAMA_URL = os.environ.get("ORB_OLLAMA_URL", "http://127.0.0.1:11434").strip().rstrip("/")
ORB_OLLAMA_MODEL = os.environ.get("ORB_OLLAMA_MODEL", "qwen2.5:1.5b").strip()

LANGUAGE_CODE = "pt-br"
TIME_ZONE = "America/Sao_Paulo"
USE_TZ = True
STATIC_URL = "/static/"
STATICFILES_DIRS = [(pasta, SITE / pasta) for pasta in ("css", "js", "img")]

ORB_EMAIL_ATUALIZACOES = os.environ.get("ORB_EMAIL_ATUALIZACOES", "").strip()

# E-mail de saída (opcional): convites, recuperação de senha e avisos. Ver orbita/correio.py.
EMAIL_HOST = os.environ.get("ORB_SMTP_HOST", "").strip()
EMAIL_HOST_USER = os.environ.get("ORB_SMTP_USUARIO", "").strip()
EMAIL_HOST_PASSWORD = os.environ.get("ORB_SMTP_SENHA", "")
DEFAULT_FROM_EMAIL = os.environ.get("ORB_SMTP_REMETENTE", "").strip() or EMAIL_HOST_USER
SEGURANCA_SMTP = os.environ.get("ORB_SMTP_SEGURANCA", "").strip().lower() or "starttls"
if SEGURANCA_SMTP not in ("starttls", "ssl", "nenhuma"):
    raise ImproperlyConfigured("ORB_SMTP_SEGURANCA deve ser starttls, ssl ou nenhuma.")
EMAIL_USE_TLS, EMAIL_USE_SSL = SEGURANCA_SMTP == "starttls", SEGURANCA_SMTP == "ssl"
try:
    EMAIL_PORT = int(os.environ.get("ORB_SMTP_PORTA", "").strip() or (465 if EMAIL_USE_SSL else 587))
except ValueError:
    raise ImproperlyConfigured("ORB_SMTP_PORTA deve ser um número.") from None
EMAIL_TIMEOUT = 15
EMAIL_ATIVO = bool(EMAIL_HOST and DEFAULT_FROM_EMAIL)
PASSWORD_RESET_TIMEOUT = 3600
ORB_ENDERECO = f"https://{DOMINIO}" if not DEBUG else os.environ.get("ORB_ENDERECO", "http://127.0.0.1:8000").rstrip("/")
