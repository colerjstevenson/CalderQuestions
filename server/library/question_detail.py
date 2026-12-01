import json
import logging
from zoneinfo import ZoneInfo

from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse
from django.views.decorators.http import require_POST

from .cleanup import calendar_day, owned_entry, snapshot, timestamp
from .cleanup_files import remove_incomplete_uploads, store_upload
from .models import CleanupAttachment, CleanupEntry, CleanupWorkspace
from .question_metadata import named_tag, owned_tag, require_question
from .views import error, private

logger = logging.getLogger(__name__)


def exact_fields(value, fields):
    if not isinstance(value, dict) or set(value) != set(fields):
        raise ValidationError("Invalid question edit fields. Reload and try again.")


def unique_records(values, fields):
    if not isinstance(values, list) or len(values) > 2000:
        raise ValidationError("Invalid edit list (at most 2,000 records).")
    seen = set()
    for value in values:
        exact_fields(value, fields)
        if not isinstance(value["id"], str) or value["id"] in seen:
            raise ValidationError("Invalid or duplicate record ID.")
        seen.add(value["id"])
    return values


def apply_detail(owner, workspace, body, files, paths):
    fields = ("id", "revision", "entries", "attachments", "uploads", "favorite", "tags")
    if set(body) == set(fields):
        body["newAnswers"] = []
    else:
        exact_fields(body, (*fields, "newAnswers"))
    root = owned_entry(owner, body["id"])
    require_question(root)
    baseline = {str(entry.id): entry for entry in CleanupEntry.objects.filter(owner=owner)}
    root = baseline[str(root.id)]
    edits = unique_records(body["entries"], ("id", "text", "day", "sentAt", "excluded", "parent"))
    new_answers = unique_records(body["newAnswers"], ("id", "text", "day", "sentAt"))
    if {edit["id"] for edit in edits} & {answer["id"] for answer in new_answers}:
        raise ValidationError("A new answer cannot also be an existing entry edit.")
    if new_answers and root.excluded:
        raise ValidationError("Restore the question before adding answers.")
    allowed = {str(root.id)} | {
        key
        for key, entry in baseline.items()
        if entry.kind == "answer" and entry.parent_id == root.id
    }
    created_answers = []
    for draft in new_answers:
        if (
            not draft["id"].startswith("draft-answer-")
            or len(draft["id"]) > 100
            or draft["id"] in baseline
        ):
            raise ValidationError("Invalid new answer ID.")
        if not isinstance(draft["text"], str) or len(draft["text"]) > 100000:
            raise ValidationError("Text must have at most 100,000 characters.")
        entry = CleanupEntry(
            owner=owner, kind="answer", parent=root, text=draft["text"],
            sent_at=timestamp(draft["sentAt"]), day=calendar_day(draft["day"]),
        )
        entry.save()
        baseline[draft["id"]] = entry
        allowed.add(draft["id"])
        created_answers.append(entry)
    for edit in edits:
        entry = baseline.get(edit["id"])
        if entry is None:
            raise ValidationError("Entry not found.")
        if edit["id"] not in allowed:
            if entry.kind != "answer" or entry.parent_id is not None or entry.excluded:
                raise ValidationError("Only linked or active unmatched answers can be edited here.")
            if edit["parent"] != str(root.id):
                raise ValidationError("Attach the unmatched answer to this question first.")
            allowed.add(edit["id"])
        if not isinstance(edit["text"], str) or len(edit["text"]) > 100000:
            raise ValidationError("Text must have at most 100,000 characters.")
        if type(edit["excluded"]) is not bool or not isinstance(edit["parent"], str):
            raise ValidationError("Invalid inclusion state or parent.")
        sent = timestamp(edit["sentAt"])
        day = calendar_day(edit["day"])
        if sent != entry.sent_at:
            day = sent.astimezone(ZoneInfo(workspace.timezone)).date()
        entry.text, entry.sent_at, entry.day = edit["text"], sent, day
        entry.excluded = edit["excluded"]
    for edit in edits:
        entry = baseline[edit["id"]]
        parent = baseline.get(edit["parent"]) if edit["parent"] else None
        if entry.kind == "question":
            if edit["parent"]:
                raise ValidationError("Questions cannot have a parent.")
        elif edit["parent"] and (
            parent is None
            or parent.kind != "question"
            or (parent.excluded and parent.id != root.id)
        ):
            raise ValidationError("Choose an active question.")
        entry.parent = parent
        entry.save()

    def destination(value, require_local=False):
        if not isinstance(value, str):
            raise ValidationError("Invalid attachment destination.")
        if not value:
            return None
        entry = baseline.get(value)
        if entry is None or (require_local and value not in allowed):
            raise ValidationError("Invalid attachment destination.")
        if entry.excluded:
            raise ValidationError("Restore the entry before adding attachments.")
        return entry

    for edit in unique_records(body["attachments"], ("id", "entry")):
        try:
            item = CleanupAttachment.objects.filter(owner=owner, pk=edit["id"]).first()
        except ValidationError as exc:
            raise ValidationError("Invalid attachment ID.") from exc
        if item is None:
            raise ValidationError("Attachment not found.")
        # Files may move into this exchange or out of it, but not between unrelated entries.
        if str(item.entry_id) not in allowed and edit["entry"] not in allowed:
            raise ValidationError("Attachment changes must involve this question or its answers.")
        item.entry = destination(edit["entry"])
        item.save()
    if not isinstance(body["uploads"], list) or len(body["uploads"]) != len(files):
        raise ValidationError("Upload files do not match their destinations.")
    for target, file in zip(body["uploads"], files, strict=True):
        entry = destination(target, require_local=True)
        if entry is None:
            raise ValidationError("Choose an entry for each uploaded file.")
        store_upload(owner, file, entry, paths)
    for edit in edits:
        entry = baseline[edit["id"]]
        if not entry.text.strip() and not (entry.messages.exists() or entry.attachments.exists()):
            raise ValidationError("Enter text or attach a file for a manual entry.")
    for entry in created_answers:
        if not entry.text.strip() and not (entry.messages.exists() or entry.attachments.exists()):
            raise ValidationError("Enter text or attach a file for a manual entry.")
    if type(body["favorite"]) is not bool:
        raise ValidationError("Supply the favorite state.")
    if not isinstance(body["tags"], list) or len(body["tags"]) > 2000:
        raise ValidationError("Invalid tag selection.")
    tags = []
    for selection in body["tags"]:
        if not isinstance(selection, dict) or set(selection) not in ({"id"}, {"name"}):
            raise ValidationError("Choose an existing tag or supply a new name.")
        tags.append(
            owned_tag(owner, selection["id"])
            if "id" in selection
            else named_tag(owner, selection["name"])
        )
    root.favorite = body["favorite"]
    root.save()
    root.tags.set(tags)


@require_POST
@private
def save_detail(request):
    if request.content_type != "multipart/form-data":
        return error("Submit question edits as multipart data.", 415)
    paths = []
    committed = False
    try:
        body = json.loads(request.POST.get("changes", ""))
        with transaction.atomic():
            workspace, _ = CleanupWorkspace.objects.get_or_create(owner=request.user)
            if not isinstance(body, dict) or type(body.get("revision")) is not int:
                raise ValidationError("Reload the workspace before saving.")
            changed = CleanupWorkspace.objects.filter(
                pk=workspace.pk, revision=body["revision"]
            ).update(revision=body["revision"] + 1)
            if not changed:
                return error("This workspace changed in another tab. Reload before saving.", 409)
            workspace.refresh_from_db()
            apply_detail(request.user, workspace, body, request.FILES.getlist("files"), paths)
            data = snapshot(request.user, workspace)
        committed = True
        return JsonResponse(data)
    except (ValueError, UnicodeError, ValidationError, TypeError, KeyError) as exc:
        message = (
            "; ".join(exc.messages)
            if isinstance(exc, ValidationError)
            else "Invalid question edits."
        )
        return error(message, 400)
    except OSError:
        logger.exception("Could not save question files.")
        return error("Could not save files. Check free disk space and the server log.", 500)
    finally:
        if not committed:
            remove_incomplete_uploads(paths)
