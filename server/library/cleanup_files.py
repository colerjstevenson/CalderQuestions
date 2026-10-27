import json
import logging
import mimetypes
import os
import uuid

from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_POST

from .cleanup import calendar_day, media_response, owned_entry, parent_question, snapshot, timestamp
from .models import CleanupAttachment, CleanupEntry, CleanupWorkspace
from .storage import media_path
from .views import error, private

logger = logging.getLogger(__name__)


@require_GET
@private
def attachment(request, record_id):
    item = CleanupAttachment.objects.filter(owner=request.user, pk=record_id).first()
    if item is None:
        return error("Attachment not found.", 404)
    return media_response(item.storage_path, item.name, request.GET.get("preview") == "1")


@require_POST
@private
def upload(request):
    if request.content_type != "multipart/form-data":
        return error("Choose files to upload.", 415)
    paths = []
    committed = False
    try:
        revision = request.POST.get("revision", "")
        if not revision.isdecimal():
            raise ValidationError("Reload the workspace before uploading.")
        files = request.FILES.getlist("files")
        if not files:
            raise ValidationError("Choose at least one file.")
        with transaction.atomic():
            workspace, _ = CleanupWorkspace.objects.get_or_create(owner=request.user)
            changed = CleanupWorkspace.objects.filter(
                pk=workspace.pk,
                revision=int(revision),
            ).update(revision=int(revision) + 1)
            if not changed:
                return error("This workspace changed in another tab. Reload before uploading.", 409)
            workspace.refresh_from_db()
            if request.POST.get("entry"):
                entry = owned_entry(request.user, request.POST["entry"])
                if entry.excluded:
                    raise ValidationError("Restore the entry before adding attachments.")
            elif request.POST.get("newEntry"):
                draft = json.loads(request.POST["newEntry"])
                if not isinstance(draft, dict) or draft.get("kind") not in ("question", "answer"):
                    raise ValidationError("Choose question or answer.")
                text = draft.get("text", "")
                if not isinstance(text, str) or len(text) > 100000:
                    raise ValidationError("Text must have at most 100,000 characters.")
                entry = CleanupEntry.objects.create(
                    owner=request.user,
                    kind=draft["kind"],
                    text=text,
                    parent=parent_question(request.user, draft["parent"])
                    if draft["kind"] == "answer" and draft.get("parent")
                    else None,
                    day=calendar_day(draft.get("day")),
                    sent_at=timestamp(draft.get("sentAt")),
                )
            else:
                entry = None
            for file in files:
                if not file.name or len(file.name) > 255:
                    raise ValidationError("File names must have at most 255 characters.")
                storage = f"cleanup/{request.user.pk}/uploads/{uuid.uuid4().hex}"
                target = media_path(storage)
                target.parent.mkdir(parents=True, exist_ok=True)
                with os.fdopen(
                    os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600),
                    "wb",
                ) as output:
                    paths.append(target)
                    for chunk in file.chunks():
                        output.write(chunk)
                    output.flush()
                    os.fsync(output.fileno())
                CleanupAttachment.objects.create(
                    owner=request.user,
                    entry=entry,
                    name=file.name,
                    storage_path=storage,
                    byte_size=target.stat().st_size,
                    mime_type=mimetypes.guess_type(file.name)[0] or "application/octet-stream",
                )
            data = snapshot(request.user, workspace)
        committed = True
        return JsonResponse(data)
    except (ValueError, UnicodeError, ValidationError, TypeError) as exc:
        message = (
            "; ".join(exc.messages)
            if isinstance(exc, ValidationError)
            else "Invalid upload details."
        )
        return error(message, 400)
    except OSError:
        logger.exception("Could not store cleanup upload.")
        return error("Could not store these files. Check free disk space and the server log.", 500)
    finally:
        if not committed:
            for path in paths:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    logger.exception("Could not remove an incomplete upload: %s", path)
