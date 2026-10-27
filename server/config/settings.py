import os
from datetime import timedelta
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from django.core.management.utils import get_random_secret_key
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BASE_DIR / ".env")

DATA_DIR = Path(
    os.environ.get(
        "CALDER_DATA_DIR",
        str(Path.home() / "CalderQuestionsData"),
    )
).resolve()
if DATA_DIR == BASE_DIR or DATA_DIR.is_relative_to(BASE_DIR):
    raise ImproperlyConfigured("CALDER_DATA_DIR must be outside the source/frontend directory.")
DATA_DIR.mkdir(parents=True, exist_ok=True)

secret_file = DATA_DIR / "secret-key"
if not secret_file.exists():
    try:
        with secret_file.open("x", encoding="ascii") as output:
            output.write(get_random_secret_key())
    except FileExistsError:
        pass
SECRET_KEY = secret_file.read_text(encoding="ascii").strip()
if not SECRET_KEY:
    raise ImproperlyConfigured("The local secret-key file is empty. Restore it or regenerate it.")

DEBUG = False
ALLOWED_HOSTS = [
    host.strip()
    for host in os.environ.get("CALDER_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]").split(",")
    if host.strip()
]
if not ALLOWED_HOSTS or any("*" in host or host.startswith(".") for host in ALLOWED_HOSTS):
    raise ImproperlyConfigured("Set explicit CALDER_ALLOWED_HOSTS; wildcard hosts are not allowed.")

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "axes",
    "library",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "library.middleware.PrivateResponseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "axes.middleware.AxesMiddleware",
]
ROOT_URLCONF = "config.urls"
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": DATA_DIR / "library.sqlite3",
        "OPTIONS": {"timeout": 20},
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTHENTICATION_BACKENDS = [
    "axes.backends.AxesStandaloneBackend",
    "django.contrib.auth.backends.ModelBackend",
]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
AXES_FAILURE_LIMIT = 5
AXES_COOLOFF_TIME = timedelta(minutes=15)
AXES_LOCKOUT_PARAMETERS = ["ip_address"]
AXES_RESET_ON_SUCCESS = True
AXES_LOCKOUT_CALLABLE = "library.views.login_locked"
AXES_CLIENT_IP_CALLABLE = "library.views.client_ip"
AXES_ENABLE_ACCESS_FAILURE_LOG = False

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_SAMESITE = "Strict"
SESSION_COOKIE_AGE = 60 * 60 * 12
CSRF_COOKIE_HTTPONLY = True
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_SAMESITE = "Strict"
CSRF_FAILURE_VIEW = "library.views.csrf_failure"
# Same-origin requests only; no wildcard trusted origins or CORS.
CSRF_TRUSTED_ORIGINS = []
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
# The HTTPS server never listens on HTTP; loopback-only runserver is for development.
SECURE_SSL_REDIRECT = False
SECURE_HSTS_SECONDS = 0
USE_TZ = True
TIME_ZONE = "UTC"
MEDIA_ROOT = DATA_DIR / "media"
FRONTEND_DIR = BASE_DIR / "dist"
HTTPS_DIR = DATA_DIR / "https"
DATA_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024
FILE_UPLOAD_PERMISSIONS = 0o600
FILE_UPLOAD_HANDLERS = ["django.core.files.uploadhandler.TemporaryFileUploadHandler"]

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "WARNING"},
    "loggers": {"axes": {"handlers": ["console"], "level": "ERROR", "propagate": False}},
}
