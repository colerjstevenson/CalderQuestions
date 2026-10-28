from datetime import date, datetime, timezone

from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class CleanupMigrationTests(TransactionTestCase):
    def test_metadata_defaults_preserve_existing_questions_and_answers(self):
        old = [("library", "0003_cleanup_matching_attachments")]
        new = [("library", "0004_question_metadata")]
        executor = MigrationExecutor(connection)
        executor.migrate(old)
        self.addCleanup(lambda: MigrationExecutor(connection).migrate(new))
        apps = executor.loader.project_state(old).apps
        owner = apps.get_model("auth", "User").objects.create(username="metadata-migration")
        Entry = apps.get_model("library", "CleanupEntry")
        question = Entry.objects.create(
            owner_id=owner.pk,
            kind="question",
            text="Unchanged",
            day=date(2026, 3, 8),
            sent_at=datetime(2026, 3, 8, tzinfo=timezone.utc),
        )
        answer = Entry.objects.create(
            owner_id=owner.pk,
            kind="answer",
            parent_id=question.pk,
            text="Reply",
            day=question.day,
            sent_at=question.sent_at,
        )
        executor = MigrationExecutor(connection)
        executor.migrate(new)
        apps = executor.loader.project_state(new).apps
        Entry = apps.get_model("library", "CleanupEntry")
        for previous in (question, answer):
            entry = Entry.objects.get(pk=previous.pk)
            self.assertFalse(entry.favorite)
            self.assertEqual(entry.tags.count(), 0)
            self.assertEqual(entry.text, previous.text)
            self.assertEqual(entry.sent_at, previous.sent_at)
            self.assertEqual(entry.day, previous.day)
            self.assertEqual(entry.parent_id, previous.parent_id)

    def test_existing_media_is_backfilled_without_changing_pairings(self):
        old = [("library", "0002_cleanupentry_cleanupworkspace_rawmessage_and_more")]
        new = [("library", "0003_cleanup_matching_attachments")]
        executor = MigrationExecutor(connection)
        executor.migrate(old)
        self.addCleanup(
            lambda: MigrationExecutor(connection).migrate([("library", "0004_question_metadata")])
        )
        apps = executor.loader.project_state(old).apps
        owner = apps.get_model("auth", "User").objects.create(username="migration-user")
        Entry = apps.get_model("library", "CleanupEntry")
        question = Entry.objects.create(
            owner_id=owner.pk,
            kind="question",
            text="Keep edited question",
            day=date(2026, 3, 8),
            sent_at=datetime(2026, 3, 8, tzinfo=timezone.utc),
        )
        answer = Entry.objects.create(
            owner_id=owner.pk,
            kind="answer",
            parent_id=question.pk,
            text="Keep answer",
            day=question.day,
            sent_at=question.sent_at,
        )
        raw = apps.get_model("library", "RawMessage").objects.create(
            owner_id=owner.pk,
            namespace="migration",
            source_id="1",
            entry_id=answer.pk,
            original={"text": "original"},
            media=[
                {"name": "photo.png", "path": "cleanup/1/photo"},
                {"name": "notes.pdf", "path": "cleanup/1/notes"},
            ],
        )
        executor = MigrationExecutor(connection)
        executor.migrate(new)
        apps = executor.loader.project_state(new).apps
        attachments = apps.get_model("library", "CleanupAttachment").objects
        self.assertEqual(attachments.count(), 2)
        item = attachments.get(source_id=raw.pk, source_index=0)
        self.assertEqual(item.entry_id, answer.pk)
        self.assertEqual(item.storage_path, "cleanup/1/photo")
        self.assertEqual(item.mime_type, "image/png")
        self.assertIsNone(item.byte_size)
        Entry = apps.get_model("library", "CleanupEntry")
        self.assertEqual(Entry.objects.get(pk=answer.pk).parent_id, question.pk)
        self.assertEqual(Entry.objects.get(pk=question.pk).text, "Keep edited question")
        Entry.objects.create(
            owner_id=owner.pk,
            kind="answer",
            text="New unmatched answer",
            day=question.day,
            sent_at=question.sent_at,
        )
