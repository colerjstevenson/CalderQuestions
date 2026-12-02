import json
import shutil
import tempfile
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from library.models import CleanupAttachment, CleanupEntry, CleanupWorkspace
from library.storage import media_path


class Command(BaseCommand):
    help = "Export a public, read-only snapshot of the cleaned collection for a static build."

    def add_arguments(self, parser):
        parser.add_argument("--username", help="Required when more than one local account exists")
        parser.add_argument("--output", default=str(settings.BASE_DIR / "static-data"))
        parser.add_argument("--confirm-public", action="store_true")

    def handle(self, *args, **options):
        if not options["confirm_public"]:
            raise CommandError(
                "This exports publicly readable questions, answers, favorites, tags, and files. "
                "Review the collection, then use --confirm-public. Nothing is uploaded."
            )
        users = get_user_model().objects.all()
        if options["username"]:
            users = users.filter(username=options["username"])
        if users.count() != 1:
            raise CommandError("Select exactly one existing local account with --username.")
        owner = users.get()
        output = Path(options["output"]).resolve()
        if output.exists():
            raise CommandError(
                "Output already exists. Move it aside or choose a new --output folder."
            )
        try:
            output.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(prefix=".calder-export-", dir=output.parent) as temp:
                staging = Path(temp) / "snapshot"
                (staging / "media").mkdir(parents=True)
                with transaction.atomic():
                    workspace = CleanupWorkspace.objects.get(owner=owner)
                    questions = CleanupEntry.objects.filter(
                        owner=owner, kind="question", excluded=False
                    )
                    entries = list(
                        CleanupEntry.objects.filter(owner=owner, excluded=False)
                        .filter(Q(pk__in=questions) | Q(kind="answer", parent__in=questions))
                        .prefetch_related("tags")
                    )
                    # Private-tagged exchanges are exported as text-free stubs so stats
                    # still count them; the static list and detail pages hide them.
                    private = {
                        entry.pk for entry in entries
                        if entry.kind == "question"
                        and any(tag.normalized_name == "private" for tag in entry.tags.all())
                    }
                    private |= {entry.pk for entry in entries if entry.parent_id in private}
                    tags = {
                        str(tag.pk): {
                            "id": str(tag.pk),
                            "name": tag.name,
                            "description": tag.description,
                        }
                        for entry in entries if entry.kind == "question"
                        for tag in entry.tags.all()
                    }
                    files = []
                    for item in CleanupAttachment.objects.filter(
                        owner=owner, entry__in=entries
                    ).exclude(entry__in=private):
                        # Only raster previews retain an extension; active documents are downloads.
                        suffix = Path(item.name).suffix.lower()
                        if suffix not in (".png", ".jpg", ".jpeg", ".gif", ".webp"):
                            suffix = ".bin"
                        relative = f"media/{item.pk}{suffix}"
                        target = staging / "media" / f"{item.pk}{suffix}"
                        shutil.copyfile(media_path(item.storage_path), target)
                        files.append({
                            "id": str(item.pk), "entry": str(item.entry_id), "source": "",
                            "name": item.name, "byteSize": target.stat().st_size, "url": relative,
                        })
                    data = {
                        "version": 1,
                        "exportedAt": timezone.now().isoformat(),
                        "timezone": workspace.timezone,
                        "entries": [{
                            "id": str(entry.pk), "kind": entry.kind,
                            "parent": str(entry.parent_id) if entry.parent_id else "",
                            "text": "" if entry.pk in private else entry.text,
                            "sentAt": entry.sent_at.isoformat(),
                            "day": entry.day.isoformat(), "excluded": False,
                            "favorite": entry.favorite
                            if entry.kind == "question" and entry.pk not in private else False,
                            "tags": [str(tag.pk) for tag in entry.tags.all()]
                            if entry.kind == "question" else [],
                        } for entry in entries],
                        "tags": sorted(tags.values(), key=lambda tag: tag["name"].casefold()),
                        "attachments": files,
                    }
                    (staging / "library.json").write_text(
                        json.dumps(data, ensure_ascii=False), encoding="utf-8"
                    )
                    (staging / ".nojekyll").touch()
                staging.rename(output)
        except CleanupWorkspace.DoesNotExist as exc:
            raise CommandError("No cleanup workspace exists for this account.") from exc
        except ValidationError as exc:
            raise CommandError("; ".join(exc.messages)) from exc
        except OSError as exc:
            raise CommandError(
                "Export failed; no snapshot was published. Check attachment files, disk space, "
                "and output permissions."
            ) from exc
        self.stdout.write(self.style.SUCCESS(
            f"Exported {sum(entry.kind == 'question' for entry in entries)} questions "
            f"({sum(entry.kind == 'question' for entry in entries if entry.pk in private)} "
            "Private, text removed) "
            f"and {len(files)} files to {output}. "
            "Review these public files before publishing. Nothing was uploaded."
        ))
