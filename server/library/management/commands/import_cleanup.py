from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import F

from library.cleanup import import_export
from library.models import CleanupWorkspace, RawMessage


class Command(BaseCommand):
    help = "Import a local conversation export into the persistent cleanup workspace."

    def add_arguments(self, parser):
        parser.add_argument("--export", required=True, help="Folder name inside DATA_DIR\\exports")
        parser.add_argument(
            "--username", help="Required only when more than one local account exists"
        )

    def handle(self, *args, **options):
        users = get_user_model().objects.all()
        if options["username"]:
            users = users.filter(username=options["username"])
        if users.count() != 1:
            raise CommandError("Select exactly one existing local account with --username.")
        owner = users.get()
        try:
            with transaction.atomic():
                workspace, _ = CleanupWorkspace.objects.get_or_create(owner=owner)
                CleanupWorkspace.objects.filter(pk=workspace.pk).update(revision=F("revision") + 1)
                workspace.refresh_from_db()
                import_export(owner, workspace, options["export"])
        except ValidationError as exc:
            raise CommandError("; ".join(exc.messages)) from exc
        except (ValueError, KeyError, TypeError) as exc:
            raise CommandError("Malformed export. Check its report and message files.") from exc
        except OSError as exc:
            raise CommandError("Could not read the export or store private media.") from exc
        messages = RawMessage.objects.filter(owner=owner)
        recovery = sum(bool(m.original.get("recovery_required")) for m in messages)
        self.stdout.write(
            self.style.SUCCESS(
                f"Cleanup import complete: {messages.count()} source records; "
                f"{recovery} require recovery. Existing corrections were preserved."
            )
        )
