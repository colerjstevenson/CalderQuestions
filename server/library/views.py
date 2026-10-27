import json
import logging
import mimetypes
from functools import wraps
from pathlib import Path

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.core.exceptions import ValidationError
from django.http import FileResponse, Http404, JsonResponse
from django.middleware.csrf import get_token
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST

from .models import Attachment, Question
from .storage import media_path

logger = logging.getLogger(__name__)


def client_ip(request):
    return request.META.get("REMOTE_ADDR")


def error(message, status):
    return JsonResponse({"error": message}, status=status)


def login_locked(request, credentials=None, *args, **kwargs):
    response = error("Too many sign-in attempts. Try again in 15 minutes.", 429)
    response.headers["Retry-After"] = "900"
    return response


def csrf_failure(request, reason=""):
    return error("Security token expired or origin rejected. Reload the page and try again.", 403)


def private(view):
    @wraps(view)
    def wrapped(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return error("Your session has ended. Please sign in again.", 401)
        return view(request, *args, **kwargs)

    return wrapped


def session_payload(request):
    return {
        "user": (
            {"id": request.user.pk, "username": request.user.get_username()}
            if request.user.is_authenticated
            else None
        ),
        "csrfToken": get_token(request),
    }


@require_GET
@ensure_csrf_cookie
def session(request):
    return JsonResponse(session_payload(request))


@require_POST
def sign_in(request):
    if request.content_type != "application/json":
        return error("Expected a JSON request.", 415)
    try:
        body = json.loads(request.body)
    except (ValueError, UnicodeDecodeError):
        return error("Invalid JSON request.", 400)
    if not isinstance(body, dict) or set(body) != {"username", "password"}:
        return error("Supply username and password only.", 400)
    username, password = body["username"], body["password"]
    if (
        not isinstance(username, str)
        or not isinstance(password, str)
        or not 1 <= len(username) <= 150
        or not 1 <= len(password) <= 1024
    ):
        return error("Enter a valid username and password.", 400)
    user = authenticate(request, username=username, password=password)
    if user is None:
        return error("Username or password is incorrect.", 401)
    login(request, user)
    return JsonResponse(session_payload(request))


@require_POST
@private
def sign_out(request):
    logout(request)
    return JsonResponse(session_payload(request))


def question_payload(record):
    return {
        "id": str(record.id),
        "text": record.text,
        "sentAt": record.sent_at.isoformat(),
        "createdAt": record.created_at.isoformat(),
        "updatedAt": record.updated_at.isoformat(),
    }


@require_GET
@private
def questions(request):
    records = Question.objects.filter(owner=request.user)[:50]
    return JsonResponse({"questions": [question_payload(record) for record in records]})


@require_GET
@private
def question(request, record_id):
    record = Question.objects.filter(owner=request.user, pk=record_id).first()
    if record is None:
        return error("Question not found.", 404)
    return JsonResponse({"question": question_payload(record)})


@require_GET
@private
def attachment(request, record_id):
    record = Attachment.objects.filter(owner=request.user, pk=record_id).first()
    if record is None:
        return error("Attachment not found.", 404)
    if record.availability != Attachment.Availability.AVAILABLE:
        return error("This attachment is not available.", 409)
    try:
        path = media_path(record.storage_path)
    except ValidationError:
        logger.error("An attachment has an invalid private media path; repair its metadata.")
        return error("The stored attachment path is invalid.", 500)
    try:
        handle = path.open("rb")
    except FileNotFoundError:
        logger.error("An available attachment file is missing; restore it from backup.")
        return error("The attachment file is missing from this PC.", 404)
    except OSError:
        logger.exception("Could not read a private attachment.")
        return error("The attachment could not be read.", 500)
    return FileResponse(
        handle,
        as_attachment=True,
        filename=record.original_filename,
        content_type="application/octet-stream",
    )


def api_not_found(request):
    return error("API endpoint not found.", 404)


@require_GET
def frontend(request, path=""):
    # Serve only built public assets, never arbitrary project or private files.
    root = Path(settings.FRONTEND_DIR).resolve()
    if path.startswith("assets/") or path in {"favicon.svg"}:
        target = (root / path).resolve()
        if not target.is_relative_to(root) or not target.is_file():
            raise Http404
    elif "." not in path and not path.startswith(("media/", "static/")):
        target = root / "index.html"
        if not target.is_file():
            return error("Frontend not built. Run npm run build on the PC.", 503)
    else:
        raise Http404
    content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
    if target.suffix == ".js":
        content_type = "text/javascript"
    return FileResponse(target.open("rb"), content_type=content_type)
