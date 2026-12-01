import hashlib
import json
import logging
import mimetypes
import os
import shutil
import uuid
from datetime import date, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.core import serializers
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import FileResponse, JsonResponse
from django.utils.dateparse import parse_datetime
from django.views.decorators.http import require_GET, require_http_methods

from .models import CleanupAttachment, CleanupEntry, CleanupTag, CleanupWorkspace, RawMessage
from .question_metadata import (
    merge_metadata,
    named_tag,
    owned_tag,
    require_question,
    tag_description,
    tag_name,
)
from .replies import resolve_replies
from .storage import media_path
from .views import error, private

logger = logging.getLogger(__name__)


def export_root():
    return (settings.DATA_DIR / "exports").resolve()


def export_folder(name):
    if not isinstance(name, str) or not name or Path(name).name != name:
        raise ValidationError("Choose an export from the list.")
    folder = (export_root() / name).resolve()
    if folder.parent != export_root() or not folder.is_dir():
        raise ValidationError("Export folder not found.")
    return folder


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeError) as exc:
        raise ValidationError(f"Cannot read export file {path.name}.") from exc


def timestamp(value):
    if not isinstance(value, str):
        raise ValidationError("A valid sent timestamp with timezone is required.")
    try:
        result = parse_datetime(value)
    except ValueError as exc:
        raise ValidationError("Invalid sent timestamp.") from exc
    if result is None or result.utcoffset() is None:
        raise ValidationError("Sent timestamps must include a timezone.")
    return result


def calendar_day(value):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ValidationError("Use a valid YYYY-MM-DD date.") from exc


def owned_entry(owner, value):
    try:
        entry = CleanupEntry.objects.filter(owner=owner, pk=value).first()
    except (ValueError, ValidationError, TypeError) as exc:
        raise ValidationError("Invalid entry ID.") from exc
    if entry is None:
        raise ValidationError("Entry not found.")
    return entry


def parent_question(owner, value):
    entry = owned_entry(owner, value)
    if entry.kind != "question" or entry.excluded:
        raise ValidationError("Choose an active question.")
    return entry


def source_text(raw):
    return raw.original.get("text") or ""


def eligible_source(raw):
    original = raw.original
    return (
        type(original.get("is_from_me")) is bool
        and bool(original.get("timestamp"))
        and not original.get("invalid_direction")
        and not original.get("nonstandard")
        and not original.get("recovery_required")
    )


def duplicate_question_groups(entries):
    grouped = {}
    for entry in entries:
        if entry.kind != "question" or entry.excluded:
            continue
        normalized = " ".join(entry.text.split()).casefold()
        if normalized:
            grouped.setdefault(normalized, []).append(entry)
    return [
        sorted(group, key=lambda entry: (entry.sent_at, entry.id.hex))
        for group in grouped.values()
        if len(group) > 1
    ]


def reply_review(entries, messages):
    entry_map = {str(entry.id): entry for entry in entries}
    namespaces = {}
    grouped = {}
    for raw in messages:
        namespaces.setdefault(raw.namespace, []).append(raw)
        grouped.setdefault(raw.entry_id, []).append(raw)
    matches = {}
    for sources in namespaces.values():
        resolutions = resolve_replies(
            [{**raw.original, "message_id": raw.source_id} for raw in sources]
        )
        by_source = {raw.source_id: raw for raw in sources}
        for raw in sources:
            target_id, status = resolutions.get(raw.source_id, (None, "Question / unknown sender"))
            if raw.original.get("is_from_me") is False and "guid" not in raw.original:
                status = "Legacy source - re-export to recover reply links"
            target = by_source.get(target_id)
            question = entry_map.get(str(target.entry_id)) if target else None
            if target_id and (
                target.excluded
                or question is None
                or question.kind != "question"
                or question.excluded
            ):
                status = "Linked question unavailable"
                question = None
            matches[str(raw.id)] = {
                "status": status,
                "question": str(question.id) if question else "",
            }
    corrections = []
    for entry in entries:
        parent = entry_map.get(str(entry.parent_id))
        if entry.kind != "answer" or entry.excluded or (parent and parent.excluded):
            continue
        sources = grouped.get(entry.id, [])
        targets = {matches[str(raw.id)]["question"] for raw in sources}
        # A combined answer can only move as a unit if every source agrees.
        if not sources or any(raw.excluded for raw in sources) or len(targets) != 1:
            continue
        target = next(iter(targets))
        if target and target != str(entry.parent_id):
            corrections.append(
                {
                    "id": str(entry.id),
                    "text": entry.text,
                    "question": target,
                    "fromQuestion": str(entry.parent_id) if entry.parent_id else "",
                }
            )
    return matches, corrections


def snapshot(owner, workspace):
    entries = list(CleanupEntry.objects.filter(owner=owner).prefetch_related("tags"))
    messages = list(RawMessage.objects.filter(owner=owner))
    matches, corrections = reply_review(entries, messages)
    duplicate_groups = duplicate_question_groups(entries)
    active_questions = [e for e in entries if e.kind == "question" and not e.excluded]
    days = {}
    for entry in active_questions:
        days.setdefault(entry.day.isoformat(), []).append(str(entry.id))
    start = workspace.start or min((e.day for e in active_questions), default=None)
    end = workspace.end or max((e.day for e in active_questions), default=None)
    missing = []
    if start and end:
        for offset in range((end - start).days + 1):
            current = start + timedelta(days=offset)
            if current.isoformat() not in days:
                missing.append(current.isoformat())
    root = export_root()
    tag_usage = {}
    for entry in entries:
        if entry.kind == "question":
            for tag in entry.tags.all():
                tag_usage[tag.id] = tag_usage.get(tag.id, 0) + 1
    exports = (
        sorted(
            p.name
            for p in root.iterdir()
            if p.is_dir() and p.resolve().parent == root and (p / "report.json").is_file()
        )
        if root.is_dir()
        else []
    )
    return {
        "revision": workspace.revision,
        "timezone": workspace.timezone,
        "start": start.isoformat() if start else "",
        "end": end.isoformat() if end else "",
        "missingDays": missing,
        "multipleDays": {day: ids for day, ids in days.items() if len(ids) > 1},
        "duplicateQuestionCount": sum(len(group) - 1 for group in duplicate_groups),
        "exports": exports,
        "tags": [
            {
                "id": str(tag.id),
                "name": tag.name,
                "description": tag.description,
                "questionCount": tag_usage.get(tag.id, 0),
            }
            for tag in CleanupTag.objects.filter(owner=owner)
        ],
        "replyCorrections": corrections,
        "attachments": [
            {
                "id": str(item.id),
                "entry": str(item.entry_id) if item.entry_id else "",
                "source": str(item.source_id) if item.source_id else "",
                "name": item.name,
                "byteSize": item.byte_size,
                "url": f"/api/cleanup/attachments/{item.id}/",
            }
            for item in CleanupAttachment.objects.filter(owner=owner)
        ],
        "entries": [
            {
                "id": str(e.id),
                "kind": e.kind,
                "parent": str(e.parent_id) if e.parent_id else "",
                "text": e.text,
                "sentAt": e.sent_at.isoformat(),
                "day": e.day.isoformat(),
                "excluded": e.excluded,
                "favorite": e.favorite,
                "tags": [str(tag.id) for tag in e.tags.all()],
            }
            for e in entries
        ],
        "messages": [
            {
                "id": str(m.id),
                "sourceId": m.source_id,
                "namespace": m.namespace,
                "original": m.original,
                "issues": m.issues,
                "excluded": m.excluded,
                "entry": str(m.entry_id) if m.entry_id else "",
                "pairing": matches[str(m.id)],
                "media": [
                    {"name": item["name"], "url": f"/api/cleanup/media/{m.id}/{index}/"}
                    for index, item in enumerate(m.media)
                ],
            }
            for m in messages
        ],
    }


def import_export(owner, workspace, name):
    folder = export_folder(name)
    report, questions = read_json(folder / "report.json"), read_json(folder / "questions.json")
    if (
        not isinstance(report, dict)
        or report.get("format_version") != 1
        or not isinstance(report.get("chat_rowid"), int)
        or not isinstance(questions, list)
    ):
        raise ValidationError("Unsupported export format.")
    namespace = f"messages-chat:{report['chat_rowid']}"
    issues = {}
    for issue in report.get("review_items", []):
        if "message_id" in issue:
            issues.setdefault(str(issue["message_id"]), []).append(issue["kind"])
    originals = {}
    for question in questions:
        qid = str(question["question_message_id"])
        originals[qid] = {
            "message_id": question["question_message_id"],
            "text": question["question"],
            "timestamp": question["date"],
            "is_from_me": True,
            "text_status": question.get("question_text_status"),
            "links": question.get("question_links", []),
            "attachments": question.get("question_attachments", []),
        }
        for answer in question["answers"]:
            aid = str(answer["message_id"])
            originals[aid] = {**answer, "timestamp": answer["date"], "is_from_me": False}
    if (folder / "messages.json").is_file():
        full = read_json(folder / "messages.json")
        if not isinstance(full, list):
            raise ValidationError("messages.json must contain a message list.")
        originals.update({str(m["message_id"]): m for m in full})
    if report.get("pairing_version") == 2:
        if not (folder / "messages.json").is_file():
            raise ValidationError("Reply-aware exports require messages.json. Re-export first.")
    for source_id in issues:
        if source_id not in originals:
            originals[source_id] = {
                "message_id": int(source_id),
                "text": None,
                "timestamp": None,
                "recovery_required": True,
            }
    known = {m.source_id: m for m in RawMessage.objects.filter(owner=owner, namespace=namespace)}
    new_ids = set()
    for source_id, original in originals.items():
        if source_id in known:
            # Enrich legacy sources with reply metadata without replacing originals
            # or changing any reviewed assignment, text, media, or exclusion.
            if report.get("pairing_version") == 2:
                raw = known[source_id]
                metadata = {
                    key: original[key]
                    for key in (
                        "guid",
                        "reply_to_guid",
                        "thread_originator_guid",
                        "thread_originator_part",
                    )
                    if original.get(key) is not None
                }
                raw.original = {**raw.original, **metadata}
                raw.save()
            if not (
                known[source_id].original.get("recovery_required")
                and not original.get("recovery_required")
            ):
                continue
        media = []
        for attachment in original.get("attachments", []):
            source = (folder / attachment["path"]).resolve()
            if not source.is_relative_to(folder / "media") or not source.is_file():
                raise ValidationError("An exported attachment is missing or has an unsafe path.")
            with source.open("rb") as handle:
                checksum = hashlib.file_digest(handle, "sha256").hexdigest()
            if checksum != attachment["sha256"]:
                raise ValidationError("An exported attachment failed its checksum.")
            storage = f"cleanup/{owner.pk}/{checksum}"
            target = media_path(storage)
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists():
                shutil.copyfile(source, target)
            with target.open("rb") as handle:
                if hashlib.file_digest(handle, "sha256").hexdigest() != checksum:
                    raise ValidationError(
                        "A stored attachment failed its checksum. "
                        "Restore it from the original export."
                    )
            media.append({"name": source.name, "path": storage})
        if source_id in known:
            raw = known[source_id]
            raw.original, raw.media, raw.issues = original, media, issues.get(source_id, [])
            raw.save()
        else:
            raw = RawMessage.objects.create(
                owner=owner,
                namespace=namespace,
                source_id=source_id,
                original=original,
                issues=issues.get(source_id, []),
                media=media,
            )
            new_ids.add(source_id)
        known[source_id] = raw
    for source_id, raw in known.items():
        # Previously imported but deliberately detached/excluded messages stay that way.
        if raw.entry_id or raw.excluded or source_id not in new_ids:
            continue
        original = raw.original
        direction = original.get("is_from_me")
        sent = original.get("timestamp")
        if not eligible_source(raw):
            continue
        sent_at = timestamp(sent)
        entry = CleanupEntry.objects.create(
            owner=owner,
            kind="question" if direction else "answer",
            text=source_text(raw),
            sent_at=sent_at,
            day=sent_at.astimezone(ZoneInfo(workspace.timezone)).date(),
        )
        raw.entry = entry
        raw.save()
    for raw in known.values():
        for index, item in enumerate(raw.media):
            CleanupAttachment.objects.get_or_create(
                source=raw,
                source_index=index,
                defaults={
                    "owner": owner,
                    "entry": raw.entry,
                    "name": item["name"],
                    "storage_path": item["path"],
                    "mime_type": mimetypes.guess_type(item["name"])[0]
                    or "application/octet-stream",
                    "byte_size": media_path(item["path"]).stat().st_size,
                },
            )
    question_days = list(
        CleanupEntry.objects.filter(owner=owner, kind="question", excluded=False).values_list(
            "day", flat=True
        )
    )
    if question_days and (workspace.start is None or workspace.end is None):
        start, end = min(question_days), max(question_days)
        if (end - start).days > 36525:
            raise ValidationError(
                "Imported question dates span more than 100 years. Check the export."
            )
        workspace.start = workspace.start or start
        workspace.end = workspace.end or end
        workspace.save()


def reset_to_originals(owner, workspace):
    groups = {}
    for raw in RawMessage.objects.filter(owner=owner, entry__isnull=False):
        groups.setdefault(raw.entry_id, []).append(raw)
    combined = {key: sources for key, sources in groups.items() if len(sources) > 1}
    unassigned = [
        raw
        for raw in RawMessage.objects.filter(owner=owner, entry__isnull=True, excluded=False)
        if eligible_source(raw)
    ]
    for raw in unassigned:
        timestamp(raw.original["timestamp"])
    for sources in combined.values():
        for raw in sources:
            if type(raw.original.get("is_from_me")) is not bool or raw.original.get(
                "invalid_direction"
            ):
                raise ValidationError(
                    "A combined group has an unknown sender. Review its originals first."
                )
            timestamp(raw.original.get("timestamp"))
    recovery = settings.DATA_DIR / "cleanup-recovery" / str(owner.pk)
    recovery.mkdir(parents=True, exist_ok=True)
    path = recovery / f"revision-{workspace.revision - 1}-{uuid.uuid4().hex}.json"
    pending = path.with_suffix(".pending")
    records = [
        workspace,
        *CleanupEntry.objects.filter(owner=owner),
        *RawMessage.objects.filter(owner=owner),
        *CleanupAttachment.objects.filter(owner=owner),
        *CleanupTag.objects.filter(owner=owner),
    ]
    recovery_data = json.loads(serializers.serialize("json", records))
    recovery_data[0]["fields"]["revision"] -= 1
    try:
        with os.fdopen(
            os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600),
            "w",
            encoding="utf-8",
        ) as handle:
            json.dump(recovery_data, handle)
            handle.flush()
            os.fsync(handle.fileno())
        pending.replace(path)
    except OSError:
        pending.unlink(missing_ok=True)
        raise
    for answer in CleanupEntry.objects.filter(owner=owner, kind="answer", parent__isnull=False):
        answer.parent = None
        answer.save()
    for entry_id, sources in combined.items():
        entry = owned_entry(owner, entry_id)
        was_excluded = entry.excluded
        assignments = {}
        sources.sort(key=lambda raw: (raw.original["timestamp"], raw.source_id))
        for index, raw in enumerate(sources):
            sent_at = timestamp(raw.original["timestamp"])
            destination = entry if index == 0 else CleanupEntry(owner=owner)
            destination.kind = "question" if raw.original["is_from_me"] else "answer"
            destination.parent = None
            destination.text = source_text(raw)
            destination.sent_at = sent_at
            destination.day = sent_at.astimezone(ZoneInfo(workspace.timezone)).date()
            destination.excluded = was_excluded or raw.excluded
            destination.save()
            if destination.kind == "answer":
                destination.favorite = False
                destination.tags.clear()
                destination.save()
            raw.entry = destination
            raw.save()
            assignments[raw.pk] = destination
        for item in CleanupAttachment.objects.filter(owner=owner, entry_id=entry_id):
            item.entry = assignments.get(item.source_id)
            item.save()
    for raw in unassigned:
        sent_at = timestamp(raw.original["timestamp"])
        raw.entry = CleanupEntry.objects.create(
            owner=owner,
            kind="question" if raw.original["is_from_me"] else "answer",
            text=source_text(raw),
            sent_at=sent_at,
            day=sent_at.astimezone(ZoneInfo(workspace.timezone)).date(),
        )
        raw.save()
    return path.name


def mutate(owner, workspace, body):
    action = body.get("action")
    if action == "import":
        import_export(owner, workspace, body.get("export"))
    elif action == "tag-create":
        name, normalized = tag_name(body.get("name"))
        description = tag_description(body.get("description", ""))
        if CleanupTag.objects.filter(owner=owner, normalized_name=normalized).exists():
            raise ValidationError("A tag with this name already exists.")
        CleanupTag.objects.create(
            owner=owner, name=name, normalized_name=normalized, description=description
        )
    elif action == "tag-update":
        tag = owned_tag(owner, body.get("id"))
        name, normalized = tag_name(body.get("name"))
        description = tag_description(body.get("description"))
        if CleanupTag.objects.filter(owner=owner, normalized_name=normalized).exclude(
            pk=tag.pk
        ).exists():
            raise ValidationError("A tag with this name already exists.")
        tag.name = name
        tag.normalized_name = normalized
        tag.description = description
        tag.save()
    elif action == "tag-delete":
        owned_tag(owner, body.get("id")).delete()
    elif action in ("favorite", "tag-add", "tag-remove"):
        entry = owned_entry(owner, body.get("id"))
        require_question(entry)
        if action == "favorite":
            if type(body.get("favorite")) is not bool:
                raise ValidationError("Supply the favorite state.")
            entry.favorite = body["favorite"]
            entry.save()
        elif action == "tag-add":
            tag = (
                owned_tag(owner, body["tag"])
                if body.get("tag")
                else named_tag(owner, body.get("name"))
            )
            entry.tags.add(tag)
        else:
            entry.tags.remove(owned_tag(owner, body.get("tag")))
    elif action == "deduplicate-questions":
        entries = list(CleanupEntry.objects.filter(owner=owner))
        for group in duplicate_question_groups(entries):
            survivor = group[0]
            for duplicate in group[1:]:
                merge_metadata(duplicate, survivor)
                for raw in RawMessage.objects.filter(owner=owner, entry=duplicate):
                    raw.entry = survivor
                    raw.save()
                for answer in CleanupEntry.objects.filter(owner=owner, parent=duplicate):
                    answer.parent = survivor
                    answer.save()
                for item in CleanupAttachment.objects.filter(owner=owner, entry=duplicate):
                    item.entry = survivor
                    item.save()
                duplicate.delete()
    elif action == "pair":
        entry = owned_entry(owner, body.get("id"))
        if entry.kind != "answer" or entry.excluded:
            raise ValidationError("Choose an active answer.")
        if not isinstance(body.get("parent"), str):
            raise ValidationError("Choose a question or explicitly leave the answer unmatched.")
        entry.parent = parent_question(owner, body["parent"]) if body.get("parent") else None
        entry.save()
    elif action == "unpair-all":
        for entry in CleanupEntry.objects.filter(owner=owner, kind="answer", parent__isnull=False):
            entry.parent = None
            entry.save()
    elif action == "reset-originals":
        if body.get("confirmed") is not True:
            raise ValidationError(
                "Confirm replacement of combined text and removal of all pairings."
            )
        return reset_to_originals(owner, workspace)
    elif action == "attachment-assign":
        if not isinstance(body.get("target"), str):
            raise ValidationError("Choose an entry or explicitly detach the file.")
        try:
            item = CleanupAttachment.objects.filter(owner=owner, pk=body.get("id")).first()
        except (ValueError, ValidationError, TypeError) as exc:
            raise ValidationError("Invalid attachment ID.") from exc
        if item is None:
            raise ValidationError("Attachment not found.")
        entry = owned_entry(owner, body["target"]) if body.get("target") else None
        if entry and entry.excluded:
            raise ValidationError("Restore the entry before adding attachments.")
        item.entry = entry
        item.save()
    elif action == "apply-replies":
        ids = body.get("ids")
        if not isinstance(ids, list) or not ids or not all(isinstance(i, str) for i in ids):
            raise ValidationError("Select the answer corrections to apply.")
        entries = list(CleanupEntry.objects.filter(owner=owner))
        _, corrections = reply_review(entries, list(RawMessage.objects.filter(owner=owner)))
        available = {item["id"]: item for item in corrections}
        if any(value not in available for value in ids):
            raise ValidationError("Reply corrections changed. Reload and review them again.")
        for value in set(ids):
            answer = owned_entry(owner, value)
            answer.parent = parent_question(owner, available[value]["question"])
            answer.save()
    elif action == "settings":
        try:
            zone = ZoneInfo(body["timezone"])
        except (KeyError, TypeError, ValueError, ZoneInfoNotFoundError) as exc:
            raise ValidationError("Choose a valid IANA timezone, e.g. America/Toronto.") from exc
        start, end = calendar_day(body.get("start")), calendar_day(body.get("end"))
        if end < start or (end - start).days > 36525:
            raise ValidationError("Choose a date range of at most 100 years, in ascending order.")
        workspace.timezone, workspace.start, workspace.end = str(zone), start, end
        workspace.save()
    elif action in ("create", "edit"):
        text = body.get("text")
        if not isinstance(text, str) or len(text) > 100000:
            raise ValidationError("Text must be a string of at most 100,000 characters.")
        day = calendar_day(body.get("day"))
        sent_at = timestamp(body.get("sentAt"))
        if action == "create":
            kind = body.get("kind")
            if kind not in ("question", "answer"):
                raise ValidationError("Choose question or answer.")
            if kind == "answer" and "tags" in body:
                raise ValidationError("Tags can only be added to questions.")
            parent = (
                parent_question(owner, body["parent"])
                if kind == "answer" and body.get("parent")
                else None
            )
            entry = CleanupEntry(owner=owner, kind=kind, parent=parent)
        else:
            entry = owned_entry(owner, body.get("id"))
            if entry.kind == "answer":
                entry.parent = (
                    parent_question(owner, body["parent"]) if body.get("parent") else None
                )
        if not text.strip() and not (
            entry.pk
            and (
                RawMessage.objects.filter(entry=entry, owner=owner).exists()
                or CleanupAttachment.objects.filter(entry=entry, owner=owner).exists()
            )
        ):
            raise ValidationError("Enter text for a manual entry.")
        entry.text, entry.day, entry.sent_at = text, day, sent_at
        entry.save()
        if action == "create" and entry.kind == "question":
            selections = body.get("tags", [])
            if not isinstance(selections, list) or len(selections) > 2000:
                raise ValidationError("Invalid tag selection.")
            tags = []
            for selection in selections:
                if not isinstance(selection, dict) or set(selection) not in ({"id"}, {"name"}):
                    raise ValidationError("Choose an existing tag or supply a new name.")
                tags.append(
                    owned_tag(owner, selection["id"])
                    if "id" in selection
                    else named_tag(owner, selection["name"])
                )
            entry.tags.set(tags)
    elif action == "entry-exclude":
        entry = owned_entry(owner, body.get("id"))
        if not isinstance(body.get("excluded"), bool):
            raise ValidationError("Supply the exclusion state.")
        entry.excluded = body["excluded"]
        entry.save()
    elif action in ("assign", "raw-exclude", "group"):
        ids = body.get("ids")
        if not isinstance(ids, list) or not ids or len(ids) > 2000:
            raise ValidationError("Select messages first (at most 2,000).")
        try:
            records = list(RawMessage.objects.filter(owner=owner, pk__in=ids))
        except (ValueError, ValidationError) as exc:
            raise ValidationError("Invalid message IDs.") from exc
        if len(records) != len(set(ids)):
            raise ValidationError("One or more messages were not found.")
        if action == "raw-exclude":
            if not isinstance(body.get("excluded"), bool):
                raise ValidationError("Supply the exclusion state.")
            for raw in records:
                raw.excluded = body["excluded"]
                raw.save()
        elif action == "group":
            kind = body.get("kind")
            if kind not in ("question", "answer"):
                raise ValidationError("Choose question or answer.")
            validate_source_kind(records, kind)
            if any(raw.excluded or raw.original.get("recovery_required") for raw in records):
                raise ValidationError(
                    "Restore excluded sources or recover missing originals first."
                )
            records.sort(key=lambda raw: (raw.original.get("timestamp") or "", int(raw.source_id)))
            sent_at = timestamp(records[0].original.get("timestamp"))
            destination = CleanupEntry.objects.create(
                owner=owner,
                kind=kind,
                parent=parent_question(owner, body["parent"])
                if kind == "answer" and body.get("parent")
                else None,
                text="\n\n".join(source_text(raw) for raw in records if source_text(raw)),
                sent_at=sent_at,
                day=sent_at.astimezone(ZoneInfo(workspace.timezone)).date(),
            )
            for raw in records:
                raw.entry = destination
                raw.save()
        else:
            destination = owned_entry(owner, body.get("target")) if body.get("target") else None
            if destination and destination.excluded:
                raise ValidationError("Restore the target entry before assigning messages.")
            if destination:
                validate_source_kind(records, destination.kind)
            for raw in records:
                raw.entry = destination
                raw.save()
    elif action == "merge":
        source = owned_entry(owner, body.get("id"))
        target = owned_entry(owner, body.get("target"))
        if (
            source.id == target.id
            or source.kind != target.kind
            or target.excluded
            or source.excluded
        ):
            raise ValidationError("Choose two different active entries of the same kind.")
        for raw in RawMessage.objects.filter(owner=owner, entry=source):
            raw.entry = target
            raw.save()
        for item in CleanupAttachment.objects.filter(owner=owner, entry=source):
            item.entry = target
            item.save()
        if source.kind == "question":
            merge_metadata(source, target)
            for answer in CleanupEntry.objects.filter(owner=owner, parent=source):
                answer.parent = target
                answer.save()
        target.text = "\n\n".join(t for t in (target.text, source.text) if t)
        target.save()
        source.excluded = True
        source.save()
    else:
        raise ValidationError("Unknown cleanup action.")


def validate_source_kind(records, kind):
    expected = kind == "question"
    if any(
        raw.original.get("is_from_me") is not expected or raw.original.get("invalid_direction")
        for raw in records
    ):
        raise ValidationError(
            "Your messages can only be questions; his messages can only be answers. "
            "Messages with an unknown sender need review."
        )


@require_http_methods(["GET", "POST"])
@private
def workspace_view(request):
    workspace, _ = CleanupWorkspace.objects.get_or_create(owner=request.user)
    if request.method == "GET":
        return JsonResponse(snapshot(request.user, workspace))
    if request.content_type != "application/json":
        return error("Expected a JSON request.", 415)
    try:
        body = json.loads(request.body)
        if not isinstance(body, dict):
            raise ValidationError("Expected a JSON object.")
        with transaction.atomic():
            if type(body.get("revision")) is not int:
                raise ValidationError("Reload the workspace before saving.")
            changed = CleanupWorkspace.objects.filter(
                pk=workspace.pk, revision=body["revision"]
            ).update(revision=body["revision"] + 1)
            if not changed:
                return error("This workspace changed in another tab. Reload before saving.", 409)
            workspace.refresh_from_db()
            recovery = mutate(request.user, workspace, body)
            data = snapshot(request.user, workspace)
            if recovery:
                data["recoveryCopy"] = recovery
            return JsonResponse(data)
    except (ValueError, UnicodeError, ValidationError, KeyError, TypeError) as exc:
        message = (
            "; ".join(exc.messages)
            if isinstance(exc, ValidationError)
            else (
                "Invalid cleanup request or malformed export. Check the fields and export format."
            )
        )
        return error(message, 400)
    except OSError:
        logger.exception("Could not read or store cleanup data.")
        return error("Could not read or store cleanup data on this PC. Check the server log.", 500)


@require_GET
@private
def raw_media(request, record_id, index):
    raw = RawMessage.objects.filter(owner=request.user, pk=record_id).first()
    if raw is None or index >= len(raw.media):
        return error("Attachment not found.", 404)
    item = raw.media[index]
    return media_response(item["path"], item["name"], request.GET.get("preview") == "1")


def media_response(storage_path, name, preview):
    try:
        handle = media_path(storage_path).open("rb")
    except FileNotFoundError:
        return error("This attachment is missing from this PC. Restore it from the export.", 404)
    except (OSError, ValidationError):
        logger.exception("Could not open cleanup media.")
        return error("Could not open this attachment. Check the server log.", 500)
    raster_types = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
    }
    preview_type = raster_types.get(Path(name).suffix.lower())
    preview = preview and preview_type is not None
    response = FileResponse(
        handle,
        as_attachment=not preview,
        filename=name,
        content_type=preview_type if preview else "application/octet-stream",
    )
    response.headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
    return response
