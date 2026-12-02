import json
import tempfile
from datetime import date, datetime, timezone
from io import StringIO
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from .models import CleanupAttachment, CleanupEntry, CleanupTag, CleanupWorkspace, RawMessage


class StaticExportTests(TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        settings = override_settings(MEDIA_ROOT=self.root / "private")
        settings.enable()
        self.addCleanup(settings.disable)
        self.owner = get_user_model().objects.create_user("static-owner")
        self.workspace = CleanupWorkspace.objects.create(owner=self.owner)
        self.question = self.entry("question", "Published question", favorite=True)
        self.answer = self.entry("answer", "Published answer", parent=self.question)
        self.output = self.root / "snapshot"

    def entry(self, kind, text, **kwargs):
        return CleanupEntry.objects.create(
            owner=kwargs.pop("owner", self.owner),
            kind=kind,
            text=text,
            day=date(2026, 3, 7),
            sent_at=datetime(2026, 3, 7, 12, tzinfo=timezone.utc),
            **kwargs,
        )

    def export(self, **kwargs):
        call_command(
            "export_static", output=str(self.output), confirm_public=True,
            stdout=StringIO(), **kwargs,
        )
        return json.loads((self.output / "library.json").read_text(encoding="utf-8"))

    def attachment(self, entry, name="photo.png", exists=True):
        media = self.root / "private" / "test-file"
        media.parent.mkdir(exist_ok=True)
        if exists:
            media.write_bytes(b"fixture bytes")
        return CleanupAttachment.objects.create(
            owner=self.owner, entry=entry, name=name, storage_path="test-file",
        )

    def test_only_active_owned_collection_and_metadata_are_exported(self):
        excluded = self.entry("question", "Excluded question", excluded=True)
        self.entry("answer", "Hidden child", parent=excluded)
        self.entry("answer", "Excluded answer", parent=self.question, excluded=True)
        self.entry("answer", "Unmatched answer")
        other = get_user_model().objects.create_user("other")
        self.entry("question", "Other owner's question", owner=other)
        tag = CleanupTag.objects.create(owner=self.owner, name="Travel", normalized_name="travel")
        self.question.tags.add(tag)
        CleanupTag.objects.create(owner=self.owner, name="Unused", normalized_name="unused")
        RawMessage.objects.create(
            owner=self.owner, namespace="private-import", source_id="private-id",
            original={"text": "Private original"}, entry=self.question,
        )
        self.attachment(self.question)
        self.attachment(excluded, exists=False)
        self.attachment(None, exists=False)
        data = self.export(username=self.owner.username)
        self.assertEqual({entry["id"] for entry in data["entries"]}, {
            str(self.question.pk), str(self.answer.pk),
        })
        question = next(entry for entry in data["entries"] if entry["kind"] == "question")
        self.assertTrue(question["favorite"])
        self.assertEqual(question["tags"], [str(tag.pk)])
        self.assertEqual(data["tags"], [{
            "id": str(tag.pk), "name": "Travel", "description": "",
        }])
        self.assertEqual(data["timezone"], self.workspace.timezone)
        self.assertEqual(len(data["attachments"]), 1)
        file = data["attachments"][0]
        self.assertEqual((self.output / file["url"]).read_bytes(), b"fixture bytes")
        self.assertEqual(file["source"], "")
        self.assertNotIn("storage_path", json.dumps(data))
        self.assertNotIn("private-import", json.dumps(data))
        self.assertNotIn("messages", data)
        self.assertTrue((self.output / ".nojekyll").exists())
        self.workspace.refresh_from_db()
        self.assertEqual(self.workspace.revision, 0)

    def test_private_tagged_exchanges_are_text_free_stubs(self):
        private = CleanupTag.objects.create(
            owner=self.owner, name="Private", normalized_name="private"
        )
        secret = self.entry("question", "Secret question", favorite=True)
        secret.tags.add(private)
        reply = self.entry("answer", "Secret answer", parent=secret)
        self.attachment(reply, name="secret.png")
        data = self.export()
        stubs = {entry["id"]: entry for entry in data["entries"]}
        self.assertEqual(stubs[str(secret.pk)]["text"], "")
        self.assertFalse(stubs[str(secret.pk)]["favorite"])
        self.assertEqual(stubs[str(secret.pk)]["tags"], [str(private.pk)])
        self.assertEqual(stubs[str(reply.pk)]["text"], "")
        self.assertEqual(stubs[str(self.answer.pk)]["text"], "Published answer")
        self.assertEqual(data["attachments"], [])
        self.assertNotIn("Secret", json.dumps(data))

    def test_missing_included_file_fails_without_partial_snapshot(self):
        self.attachment(self.answer, exists=False)
        with self.assertRaisesMessage(CommandError, "Export failed"):
            self.export()
        self.assertFalse(self.output.exists())
        self.assertEqual(list(self.root.glob(".calder-export-*")), [])

    def test_requires_public_confirmation_and_never_overwrites(self):
        with self.assertRaisesMessage(CommandError, "--confirm-public"):
            call_command("export_static", output=str(self.output))
        self.assertFalse(self.output.exists())
        self.export()
        before = (self.output / "library.json").read_bytes()
        with self.assertRaisesMessage(CommandError, "already exists"):
            self.export()
        self.assertEqual((self.output / "library.json").read_bytes(), before)

    def test_active_documents_are_named_as_binary_downloads(self):
        self.attachment(self.answer, name="document.html")
        data = self.export()
        self.assertTrue(data["attachments"][0]["url"].endswith(".bin"))
        self.assertEqual(data["attachments"][0]["name"], "document.html")

    def test_empty_collection_and_ambiguous_owner(self):
        self.question.excluded = True
        self.question.save()
        data = self.export()
        self.assertEqual(data["entries"], [])
        get_user_model().objects.create_user("other")
        with self.assertRaisesMessage(CommandError, "Select exactly one"):
            self.export()
