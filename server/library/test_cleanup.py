import hashlib
import json
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings

from .models import CleanupAttachment, CleanupEntry, CleanupTag, CleanupWorkspace, RawMessage


@override_settings(ALLOWED_HOSTS=["testserver"])
class CleanupTests(TestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user("cleanup-owner")
        self.other = get_user_model().objects.create_user("cleanup-other")
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        settings = override_settings(DATA_DIR=self.root, MEDIA_ROOT=self.root / "private-media")
        settings.enable()
        self.addCleanup(settings.disable)
        self.folder = self.root / "exports" / "fixture"
        (self.folder / "media").mkdir(parents=True)
        (self.folder / "media" / "image.png").write_bytes(b"fixture")
        self.report = {
            "format_version": 1,
            "chat_rowid": 123,
            "review_items": [{"message_id": 4, "kind": "nonstandard_message"}],
        }
        self.questions = [
            {
                "question_message_id": 1,
                "date": "2026-03-08T04:30:00+00:00",
                "question": "First question",
                "question_attachments": [
                    {
                        "path": "media/image.png",
                        "sha256": hashlib.sha256(b"fixture").hexdigest(),
                    }
                ],
                "answers": [
                    {"message_id": 2, "date": "2026-03-08T08:30:00+00:00", "text": "Reply"}
                ],
            },
            {
                "question_message_id": 3,
                "date": "2026-03-09T14:00:00+00:00",
                "question": "Second question",
                "answers": [],
            },
        ]
        self.write_export()
        self.client = Client(enforce_csrf_checks=True, HTTP_ORIGIN="https://testserver")
        self.client.force_login(self.owner)
        self.csrf = self.client.get("/api/session/", secure=True).json()["csrfToken"]

    def write_export(self):
        (self.folder / "report.json").write_text(json.dumps(self.report), encoding="utf-8")
        (self.folder / "questions.json").write_text(json.dumps(self.questions), encoding="utf-8")

    def state(self):
        return self.client.get("/api/cleanup/", secure=True).json()

    def post(self, action, revision=None, **changes):
        return self.client.post(
            "/api/cleanup/",
            json.dumps(
                {
                    "action": action,
                    "revision": self.state()["revision"] if revision is None else revision,
                    **changes,
                }
            ),
            content_type="application/json",
            secure=True,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def imported(self):
        response = self.post("import", export="fixture")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_import_timezone_missing_days_media_and_reimport(self):
        state = self.imported()
        self.assertEqual(len(state["messages"]), 4)
        self.assertEqual(len(state["entries"]), 3)
        self.assertEqual(state["missingDays"], ["2026-03-08"])
        self.assertEqual(state["start"], "2026-03-07")
        missing = RawMessage.objects.get(source_id="4")
        self.assertTrue(missing.original["recovery_required"])
        raw = RawMessage.objects.get(source_id="1")
        response = self.client.get(f"/api/cleanup/media/{raw.id}/0/", secure=True)
        self.assertEqual(b"".join(response.streaming_content), b"fixture")
        response.close()
        response = self.client.get(f"/api/cleanup/media/{raw.id}/0/?preview=1", secure=True)
        self.assertEqual(response.headers["Content-Type"], "image/png")
        self.assertIn("inline;", response.headers["Content-Disposition"])
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        response.close()
        entry = raw.entry
        self.assertEqual(
            self.post(
                "edit",
                id=str(entry.id),
                text="Corrected",
                day="2026-03-08",
                sentAt=entry.sent_at.isoformat(),
            ).status_code,
            200,
        )
        self.post("favorite", id=str(entry.id), favorite=True)
        self.post("tag-add", id=str(entry.id), name="Retained")
        self.post("assign", ids=[str(raw.id)], target="")
        self.imported()
        entry.refresh_from_db()
        raw.refresh_from_db()
        self.assertEqual(entry.text, "Corrected")
        self.assertTrue(entry.favorite)
        self.assertEqual(list(entry.tags.values_list("name", flat=True)), ["Retained"])
        self.assertIsNone(raw.entry_id)
        self.assertEqual(raw.original["text"], "First question")
        self.assertEqual(CleanupEntry.objects.count(), 3)

    def test_tag_management_create_update_and_delete(self):
        question = CleanupEntry.objects.create(
            owner=self.owner,
            kind="question",
            text="Tagged question",
            sent_at=datetime(2026, 3, 8, tzinfo=timezone.utc),
            day=date(2026, 3, 8),
        )
        created = self.post(
            "tag-create", name="  Reading  ", description="  Books to discuss.  "
        )
        self.assertEqual(created.status_code, 200, created.content)
        tag_state = created.json()["tags"]
        self.assertEqual(len(tag_state), 1)
        tag = CleanupTag.objects.get(owner=self.owner)
        self.assertEqual((tag.name, tag.normalized_name, tag.description),
                         ("Reading", "reading", "Books to discuss."))
        self.assertEqual(tag_state[0]["questionCount"], 0)
        question.tags.add(tag)

        updated = self.post(
            "tag-update", id=str(tag.id), name="Books", description="Reading notes"
        )
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()["tags"][0], {
            "id": str(tag.id), "name": "Books", "description": "Reading notes",
            "questionCount": 1,
        })
        self.assertTrue(question.tags.filter(pk=tag.pk).exists())

        duplicate = CleanupTag.objects.create(
            owner=self.owner, name="Travel", normalized_name="travel"
        )
        conflict = self.post(
            "tag-update", id=str(tag.id), name=" travel ", description=""
        )
        self.assertEqual(conflict.status_code, 400)
        self.assertTrue(CleanupTag.objects.filter(pk=duplicate.pk).exists())

        revision = self.state()["revision"]
        deleted = self.post("tag-delete", id=str(tag.id), revision=revision)
        self.assertEqual(deleted.status_code, 200, deleted.content)
        self.assertFalse(CleanupTag.objects.filter(pk=tag.pk).exists())
        question.refresh_from_db()
        self.assertFalse(question.tags.exists())
        self.assertEqual(len(deleted.json()["tags"]), 1)

    def test_tag_management_rejects_stale_revision_and_other_owner(self):
        foreign = CleanupTag.objects.create(
            owner=self.other, name="Private", normalized_name="private"
        )
        revision = self.state()["revision"]
        created = self.post("tag-create", name="Local", description="", revision=revision)
        self.assertEqual(created.status_code, 200, created.content)
        stale = self.post("tag-delete", id=str(foreign.id), revision=revision)
        self.assertEqual(stale.status_code, 409)
        forbidden = self.post("tag-delete", id=str(foreign.id))
        self.assertEqual(forbidden.status_code, 400)
        self.assertTrue(CleanupTag.objects.filter(pk=foreign.pk).exists())

    def test_tag_management_validates_names_and_description_size(self):
        for changes in (
            {"name": "  ", "description": ""},
            {"name": "Valid", "description": "x" * 501},
        ):
            response = self.post("tag-create", **changes)
            self.assertEqual(response.status_code, 400)
        self.assertEqual(CleanupTag.objects.filter(owner=self.owner).count(), 0)

    def test_create_question_with_existing_and_new_tags(self):
        existing = CleanupTag.objects.create(
            owner=self.owner, name="Existing", normalized_name="existing"
        )
        response = self.post(
            "create",
            kind="question",
            text="A tagged question",
            day="2026-03-10",
            sentAt="2026-03-10T12:00:00Z",
            tags=[{"id": str(existing.id)}, {"name": "  New topic  "}],
        )
        self.assertEqual(response.status_code, 200, response.content)
        question = CleanupEntry.objects.get(owner=self.owner, text="A tagged question")
        self.assertEqual(
            set(question.tags.values_list("name", flat=True)),
            {"Existing", "New topic"},
        )
        self.assertEqual(response.json()["revision"], 1)

    def test_create_question_rejects_foreign_tag_and_rolls_back(self):
        foreign = CleanupTag.objects.create(
            owner=self.other, name="Private", normalized_name="private"
        )
        response = self.post(
            "create",
            kind="question",
            text="Must not persist",
            day="2026-03-10",
            sentAt="2026-03-10T12:00:00Z",
            tags=[{"name": "Temporary"}, {"id": str(foreign.id)}],
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(
            CleanupEntry.objects.filter(owner=self.owner, text="Must not persist").exists()
        )
        self.assertFalse(CleanupTag.objects.filter(owner=self.owner, name="Temporary").exists())

    def test_move_merge_exclude_restore_and_originals_unchanged(self):
        self.imported()
        first = RawMessage.objects.get(source_id="1").entry
        second = RawMessage.objects.get(source_id="3").entry
        reply = RawMessage.objects.get(source_id="2").entry
        original = RawMessage.objects.get(source_id="2").original
        response = self.post(
            "edit",
            id=str(reply.id),
            text="Corrected reply",
            day=reply.day.isoformat(),
            sentAt=reply.sent_at.isoformat(),
            parent=str(second.id),
        )
        self.assertEqual(response.status_code, 200)
        reply.refresh_from_db()
        self.assertEqual(reply.parent_id, second.id)
        self.assertEqual(
            self.post("merge", id=str(second.id), target=str(first.id)).status_code, 200
        )
        reply.refresh_from_db()
        self.assertEqual(reply.parent_id, first.id)
        first.refresh_from_db()
        second.refresh_from_db()
        self.assertEqual(first.text, "First question\n\nSecond question")
        self.assertTrue(second.excluded)
        self.assertEqual(self.state()["end"], "2026-03-09")
        self.assertEqual(RawMessage.objects.get(source_id="2").original, original)
        self.assertEqual(
            self.post("entry-exclude", id=str(first.id), excluded=True).status_code, 200
        )
        self.assertEqual(
            self.post("entry-exclude", id=str(first.id), excluded=False).status_code, 200
        )
        raw = RawMessage.objects.get(source_id="2")
        self.post("raw-exclude", ids=[str(raw.id)], excluded=True)
        self.imported()
        raw.refresh_from_db()
        self.assertTrue(raw.excluded)
        self.post("raw-exclude", ids=[str(raw.id)], excluded=False)
        raw.refresh_from_db()
        self.assertFalse(raw.excluded)

    def test_manual_entries_range_multi_day_and_validation(self):
        state = self.imported()
        response = self.post(
            "create",
            kind="question",
            text="Missing question",
            day="2026-03-08",
            sentAt="2026-03-08T14:00:00-04:00",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["missingDays"], [])
        self.post(
            "create",
            kind="question",
            text="Same day",
            day="2026-03-08",
            sentAt="2026-03-08T15:00:00-04:00",
        )
        self.assertEqual(len(self.state()["multipleDays"]["2026-03-08"]), 2)
        for changes in (
            {"day": "bad"},
            {"sentAt": "2026-03-08T12:00:00"},
            {"text": ""},
            {"kind": "unknown"},
        ):
            payload = dict(
                kind="question",
                text="valid",
                day="2026-03-08",
                sentAt="2026-03-08T12:00:00Z",
            )
            payload.update(changes)
            self.assertEqual(self.post("create", **payload).status_code, 400)
        self.assertEqual(
            self.post(
                "settings", timezone="Bad/Zone", start=state["start"], end=state["end"]
            ).status_code,
            400,
        )
        response = self.post(
            "settings", timezone="America/Toronto", start="2026-03-06", end="2026-03-10"
        )
        self.assertEqual(response.json()["missingDays"], ["2026-03-06", "2026-03-10"])
        response = self.post(
            "settings", timezone="America/Toronto", start="9999-12-31", end="9999-12-31"
        )
        self.assertEqual(response.json()["missingDays"], ["9999-12-31"])

    def test_permanent_duplicate_question_removal_preserves_sources_and_answers(self):
        earliest = CleanupEntry.objects.create(
            owner=self.owner,
            kind="question",
            text="What matters?",
            sent_at=datetime(2026, 3, 7, tzinfo=timezone.utc),
            day=date(2026, 3, 7),
        )
        duplicate = CleanupEntry.objects.create(
            owner=self.owner,
            kind="question",
            text="  WHAT   MATTERS?  ",
            sent_at=datetime(2026, 3, 9, tzinfo=timezone.utc),
            day=date(2026, 3, 9),
        )
        excluded = CleanupEntry.objects.create(
            owner=self.owner,
            kind="question",
            text="what matters?",
            sent_at=datetime(2026, 3, 10, tzinfo=timezone.utc),
            day=date(2026, 3, 10),
            excluded=True,
        )
        distinct = CleanupEntry.objects.create(
            owner=self.owner,
            kind="question",
            text="What matters!",
            sent_at=datetime(2026, 3, 11, tzinfo=timezone.utc),
            day=date(2026, 3, 11),
        )
        answer = CleanupEntry.objects.create(
            owner=self.owner,
            kind="answer",
            parent=duplicate,
            text="Keep this answer",
            sent_at=datetime(2026, 3, 12, tzinfo=timezone.utc),
            day=date(2026, 3, 12),
        )
        question_source = RawMessage.objects.create(
            owner=self.owner,
            namespace="fixture",
            source_id="duplicate-question",
            original={"text": "WHAT MATTERS?", "is_from_me": True},
            entry=duplicate,
        )
        answer_source = RawMessage.objects.create(
            owner=self.owner,
            namespace="fixture",
            source_id="duplicate-answer",
            original={"text": "Keep this answer", "is_from_me": False},
            entry=answer,
        )
        self.assertEqual(self.state()["duplicateQuestionCount"], 1)

        response = self.post("deduplicate-questions")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(CleanupEntry.objects.filter(pk=duplicate.pk).exists())
        answer.refresh_from_db()
        question_source.refresh_from_db()
        answer_source.refresh_from_db()
        self.assertEqual(answer.parent_id, earliest.id)
        self.assertEqual(answer.text, "Keep this answer")
        self.assertEqual(question_source.entry_id, earliest.id)
        self.assertEqual(answer_source.entry_id, answer.id)
        self.assertTrue(CleanupEntry.objects.filter(pk=excluded.pk).exists())
        self.assertTrue(CleanupEntry.objects.filter(pk=distinct.pk).exists())
        self.assertEqual(response.json()["duplicateQuestionCount"], 0)

    def test_auth_csrf_owner_and_revision_boundaries(self):
        state = self.imported()
        entry = state["entries"][0]
        self.assertEqual(
            self.post(
                "entry-exclude",
                revision=0,
                id=entry["id"],
                excluded=True,
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.post(
                "/api/cleanup/",
                "{}",
                content_type="application/json",
                secure=True,
            ).status_code,
            403,
        )
        self.client.force_login(self.other)
        self.assertEqual(self.state()["entries"], [])
        self.assertEqual(self.post("entry-exclude", id=entry["id"], excluded=True).status_code, 400)
        raw = RawMessage.objects.filter(owner=self.owner).first()
        self.assertEqual(self.post("assign", ids=[str(raw.id)], target="").status_code, 400)
        self.assertEqual(
            self.client.get(f"/api/cleanup/media/{raw.id}/0/", secure=True).status_code, 404
        )
        self.client.logout()
        self.assertEqual(self.client.get("/api/cleanup/", secure=True).status_code, 401)
        self.csrf = self.client.get("/api/session/", secure=True).json()["csrfToken"]
        self.assertEqual(
            self.client.post(
                "/api/cleanup/",
                "{}",
                content_type="application/json",
                secure=True,
                HTTP_X_CSRFTOKEN=self.csrf,
            ).status_code,
            401,
        )

    def test_invalid_export_rolls_back_and_rejects_traversal(self):
        self.assertEqual(self.post("import", export="..").status_code, 400)
        self.questions[1]["date"] = "invalid"
        self.write_export()
        self.assertEqual(self.post("import", export="fixture").status_code, 400)
        self.assertEqual(CleanupEntry.objects.count(), 0)
        self.assertEqual(RawMessage.objects.count(), 0)
        self.assertEqual(CleanupWorkspace.objects.get(owner=self.owner).revision, 0)
        self.questions[1]["date"] = "2026-03-09T14:00:00Z"
        self.questions[0]["question_attachments"][0]["path"] = "../report.json"
        self.write_export()
        self.assertEqual(self.post("import", export="fixture").status_code, 400)

    def test_full_export_retains_unpaired_and_recovers_old_placeholders(self):
        self.imported()
        raw_messages = [
            {
                "message_id": 4,
                "text": "Recovered reaction",
                "timestamp": "2026-03-08T14:00:00Z",
                "is_from_me": False,
                "nonstandard": True,
                "attachments": [],
            },
            {
                "message_id": 5,
                "text": "Unpaired reply",
                "timestamp": "2026-03-06T14:00:00Z",
                "is_from_me": False,
                "attachments": [],
            },
        ]
        (self.folder / "messages.json").write_text(json.dumps(raw_messages), encoding="utf-8")
        self.imported()
        raw = RawMessage.objects.get(source_id="4")
        self.assertEqual(raw.original["text"], "Recovered reaction")
        self.assertIsNone(raw.entry_id)
        unmatched = RawMessage.objects.get(source_id="5").entry
        self.assertEqual(unmatched.kind, "answer")
        self.assertIsNone(unmatched.parent_id)

    def test_grouping_selected_sources_and_rejecting_foreign_parent(self):
        self.imported()
        raw = RawMessage.objects.get(source_id="1")
        reply = RawMessage.objects.get(source_id="2")
        original = raw.original
        response = self.post("group", ids=[str(reply.id), str(raw.id)], kind="question")
        self.assertEqual(response.status_code, 400, response.content)
        second = RawMessage.objects.get(source_id="3")
        response = self.post("group", ids=[str(second.id), str(raw.id)], kind="question")
        self.assertEqual(response.status_code, 200, response.content)
        raw.refresh_from_db()
        self.assertEqual(raw.entry.text, "First question\n\nSecond question")
        self.assertEqual(raw.original, original)
        reply.refresh_from_db()
        self.assertNotEqual(reply.entry_id, raw.entry_id)
        foreign = CleanupEntry.objects.create(
            owner=self.other,
            kind="question",
            text="Other owner's question",
            day=raw.entry.day,
            sent_at=raw.entry.sent_at,
        )
        self.assertEqual(
            self.post(
                "group",
                ids=[str(raw.id)],
                kind="answer",
                parent=str(foreign.id),
            ).status_code,
            400,
        )

    def reply_export(self):
        self.report["pairing_version"] = 2
        self.write_export()
        messages = [
            {
                "message_id": 1,
                "guid": "q1",
                "text": "First question",
                "timestamp": self.questions[0]["date"],
                "is_from_me": True,
            },
            {
                "message_id": 2,
                "guid": "a1",
                "text": "Reply",
                "timestamp": "2026-03-10T12:00:00Z",
                "is_from_me": False,
                "thread_originator_guid": "q2",
            },
            {
                "message_id": 3,
                "guid": "q2",
                "text": "Second question",
                "timestamp": self.questions[1]["date"],
                "is_from_me": True,
            },
            {
                "message_id": 5,
                "guid": "unlinked",
                "text": "No link",
                "timestamp": "2026-03-10T13:00:00Z",
                "is_from_me": False,
            },
        ]
        (self.folder / "messages.json").write_text(json.dumps(messages), encoding="utf-8")

    def test_reply_aware_import_leaves_individual_answers_unmatched(self):
        self.reply_export()
        self.imported()
        answer = RawMessage.objects.get(source_id="2").entry
        self.assertIsNone(answer.parent_id)
        self.assertIsNone(RawMessage.objects.get(source_id="5").entry.parent_id)
        self.assertEqual(len(self.state()["replyCorrections"]), 1)

    def test_reimport_previews_correction_and_preserves_reviewed_data(self):
        self.imported()
        raw = RawMessage.objects.get(source_id="2")
        answer = raw.entry
        answer.parent = RawMessage.objects.get(source_id="1").entry
        answer.text = "My edited answer"
        answer.save()
        original = dict(raw.original)
        self.reply_export()
        state = self.imported()
        answer.refresh_from_db()
        raw.refresh_from_db()
        self.assertEqual(raw.original["text"], original["text"])
        self.assertEqual(raw.original["timestamp"], original["timestamp"])
        self.assertEqual(answer.text, "My edited answer")
        self.assertEqual(answer.parent_id, RawMessage.objects.get(source_id="1").entry_id)
        correction = state["replyCorrections"][0]
        self.assertEqual(correction["id"], str(answer.id))
        target = RawMessage.objects.get(source_id="3").entry_id
        self.assertEqual(correction["question"], str(target))
        revision = state["revision"]
        response = self.post("apply-replies", ids=[str(answer.id)], revision=revision)
        self.assertEqual(response.status_code, 200, response.content)
        answer.refresh_from_db()
        self.assertEqual(answer.parent_id, target)
        self.assertEqual(answer.text, "My edited answer")
        self.assertEqual(response.json()["replyCorrections"], [])
        self.assertEqual(
            self.post("apply-replies", ids=[str(answer.id)], revision=revision).status_code, 409
        )
        self.assertEqual(self.post("apply-replies", ids=[str(answer.id)]).status_code, 400)

    def test_excluded_and_combined_conflicting_answers_are_not_auto_corrected(self):
        self.imported()
        self.reply_export()
        self.imported()
        raw = RawMessage.objects.get(source_id="2")
        raw.excluded = True
        raw.save()
        self.assertEqual(self.state()["replyCorrections"], [])
        raw.excluded = False
        raw.save()
        other = RawMessage.objects.get(source_id="5")
        other.entry = raw.entry
        other.save()
        self.assertEqual(self.state()["replyCorrections"], [])
        other.entry = None
        other.save()
        parent = RawMessage.objects.get(source_id="1").entry
        raw.entry.parent = parent
        raw.entry.save()
        parent.excluded = True
        parent.save()
        self.assertEqual(self.state()["replyCorrections"], [])

    def test_sender_constraints_apply_to_assignments_and_unknown_sources(self):
        self.imported()
        question = RawMessage.objects.get(source_id="1")
        answer = RawMessage.objects.get(source_id="2")
        self.assertEqual(
            self.post("assign", ids=[str(answer.id)], target=str(question.entry_id)).status_code,
            400,
        )
        self.assertEqual(
            self.post("assign", ids=[str(question.id)], target=str(answer.entry_id)).status_code,
            400,
        )
        unknown = RawMessage.objects.get(source_id="4")
        self.assertEqual(
            self.post("assign", ids=[str(unknown.id)], target=str(question.entry_id)).status_code,
            400,
        )
        self.assertEqual(
            self.post(
                "group",
                ids=[str(RawMessage.objects.get(source_id="4").id)],
                kind="question",
            ).status_code,
            400,
        )

    def test_reply_preview_is_scoped_to_owner_and_source_namespace(self):
        self.imported()
        self.reply_export()
        self.imported()
        for owner, namespace in ((self.owner, "another-chat"), (self.other, "messages-chat:123")):
            RawMessage.objects.create(
                owner=owner,
                namespace=namespace,
                source_id="99",
                original={"message_id": 99, "guid": "q2", "is_from_me": True},
            )
        self.assertEqual(len(self.state()["replyCorrections"]), 1)

    def upload(self, files=None, revision=None, **fields):
        return self.client.post(
            "/api/cleanup/upload/",
            {
                "revision": self.state()["revision"] if revision is None else revision,
                "files": files or [SimpleUploadedFile("new.txt", b"private upload")],
                **fields,
            },
            secure=True,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_match_move_unpair_and_reimport_persist_without_text_changes(self):
        self.imported()
        answer = RawMessage.objects.get(source_id="2").entry
        first = RawMessage.objects.get(source_id="1").entry
        second = RawMessage.objects.get(source_id="3").entry
        original = RawMessage.objects.get(source_id="2").original
        self.assertIsNone(answer.parent_id)
        for parent in (str(first.id), str(second.id), ""):
            response = self.post("pair", id=str(answer.id), parent=parent)
            self.assertEqual(response.status_code, 200, response.content)
            persisted = next(
                entry for entry in self.state()["entries"] if entry["id"] == str(answer.id)
            )
            self.assertEqual(persisted["parent"], parent)
            self.assertEqual(persisted["text"], "Reply")
        self.imported()
        answer.refresh_from_db()
        self.assertIsNone(answer.parent_id)
        self.assertEqual(RawMessage.objects.get(source_id="2").original, original)
        self.assertEqual(
            self.post("pair", id=str(first.id), parent=str(second.id)).status_code, 400
        )
        second.excluded = True
        second.save()
        self.assertEqual(
            self.post("pair", id=str(answer.id), parent=str(second.id)).status_code, 400
        )
        self.assertEqual(self.post("pair", id=str(answer.id), parent="bad-id").status_code, 400)
        self.assertEqual(
            self.post("pair", id=str(answer.id), parent=str(first.id)).status_code, 200
        )
        self.assertEqual(self.post("unpair-all").status_code, 200)
        answer.refresh_from_db()
        self.assertIsNone(answer.parent_id)

    def test_reset_separates_groups_with_recovery_and_preserves_manual_entries(self):
        self.imported()
        first = RawMessage.objects.get(source_id="1").entry
        second = RawMessage.objects.get(source_id="3").entry
        answer = RawMessage.objects.get(source_id="2").entry
        manual = CleanupEntry.objects.create(
            owner=self.owner,
            kind="answer",
            parent=first,
            text="Manual edit",
            day=first.day,
            sent_at=first.sent_at,
        )
        self.post("merge", id=str(second.id), target=str(first.id))
        first.refresh_from_db()
        first.text = "Edited combined wording"
        first.save()
        self.post("pair", id=str(answer.id), parent=str(first.id))
        source = RawMessage.objects.get(source_id="1")
        source.excluded = True
        source.save()
        originals = {str(raw.id): raw.original for raw in RawMessage.objects.all()}
        before = self.state()
        self.assertEqual(self.post("reset-originals").status_code, 400)
        response = self.post("reset-originals", confirmed=True)
        self.assertEqual(response.status_code, 200, response.content)
        recovery = (
            self.root / "cleanup-recovery" / str(self.owner.pk) / response.json()["recoveryCopy"]
        )
        records = json.loads(recovery.read_text(encoding="utf-8"))
        self.assertTrue(
            any(record["fields"].get("text") == "Edited combined wording" for record in records)
        )
        self.assertEqual(records[0]["fields"]["revision"], before["revision"])
        first_raw = RawMessage.objects.get(source_id="1")
        second_raw = RawMessage.objects.get(source_id="3")
        self.assertNotEqual(first_raw.entry_id, second_raw.entry_id)
        self.assertEqual(first_raw.entry.text, "First question")
        self.assertEqual(second_raw.entry.text, "Second question")
        self.assertTrue(first_raw.entry.excluded)
        self.assertFalse(second_raw.entry.excluded)
        manual.refresh_from_db()
        self.assertEqual(manual.text, "Manual edit")
        self.assertIsNone(manual.parent_id)
        self.assertFalse(CleanupEntry.objects.filter(kind="answer", parent__isnull=False).exists())
        self.assertEqual({str(raw.id): raw.original for raw in RawMessage.objects.all()}, originals)
        ids = set(CleanupEntry.objects.values_list("id", flat=True))
        self.post("reset-originals", confirmed=True)
        self.assertEqual(set(CleanupEntry.objects.values_list("id", flat=True)), ids)
        self.imported()
        second_raw.refresh_from_db()
        self.assertEqual(second_raw.entry.text, "Second question")

    def test_reset_stops_if_recovery_cannot_be_saved(self):
        self.imported()
        answer = RawMessage.objects.get(source_id="2").entry
        question = RawMessage.objects.get(source_id="1").entry
        self.post("pair", id=str(answer.id), parent=str(question.id))
        revision = self.state()["revision"]
        with patch("library.cleanup.os.fsync", side_effect=OSError("Disk full")):
            with self.assertLogs("library.cleanup", level="ERROR"):
                response = self.post("reset-originals", confirmed=True)
        self.assertEqual(response.status_code, 500)
        answer.refresh_from_db()
        self.assertEqual(answer.parent_id, question.pk)
        self.assertEqual(self.state()["revision"], revision)

    def test_attachments_move_independently_and_reimport_keeps_decision(self):
        state = self.imported()
        item = CleanupAttachment.objects.get()
        raw = RawMessage.objects.get(source_id="1")
        answer = RawMessage.objects.get(source_id="2").entry
        self.assertEqual(state["attachments"][0]["entry"], str(raw.entry_id))
        for target in (str(answer.id), ""):
            response = self.post("attachment-assign", id=str(item.id), target=target)
            self.assertEqual(response.status_code, 200, response.content)
            item.refresh_from_db()
            self.assertEqual(str(item.entry_id) if item.entry_id else "", target)
            raw.refresh_from_db()
            self.assertNotEqual(raw.entry_id, answer.id)
            self.assertEqual(raw.original["text"], "First question")
        self.imported()
        item.refresh_from_db()
        self.assertIsNone(item.entry_id)
        self.assertEqual(CleanupAttachment.objects.count(), 1)

    def test_upload_multiple_large_files_and_attachment_only_entry(self):
        self.imported()
        content = b"x" * (30 * 1024 * 1024)
        response = self.upload(
            [SimpleUploadedFile("large.bin", content), SimpleUploadedFile("photo.png", b"picture")],
            newEntry=json.dumps(
                {
                    "kind": "answer",
                    "parent": "",
                    "text": "",
                    "day": "2026-03-08",
                    "sentAt": "2026-03-08T12:00:00Z",
                }
            ),
        )
        self.assertEqual(response.status_code, 200, response.content[:1000])
        large = CleanupAttachment.objects.get(name="large.bin")
        self.assertEqual(large.byte_size, len(content))
        self.assertEqual(large.entry.text, "")
        self.assertIsNone(large.entry.parent_id)
        photo = CleanupAttachment.objects.get(name="photo.png")
        self.assertEqual(photo.entry_id, large.entry_id)
        self.assertEqual(
            self.post(
                "edit",
                id=str(large.entry_id),
                text="",
                parent="",
                day="2026-03-08",
                sentAt="2026-03-08T12:00:00Z",
            ).status_code,
            200,
        )
        response = self.client.get(f"/api/cleanup/attachments/{large.id}/?preview=1", secure=True)
        self.assertEqual(response.headers["Content-Type"], "application/octet-stream")
        self.assertIn("attachment;", response.headers["Content-Disposition"])
        self.assertEqual(b"".join(response.streaming_content), content)
        response.close()
        response = self.client.get(f"/api/cleanup/attachments/{photo.id}/?preview=1", secure=True)
        self.assertEqual(response.headers["Content-Type"], "image/png")
        self.assertIn("inline;", response.headers["Content-Disposition"])
        response.close()

    def test_upload_stale_revision_invalid_metadata_and_disk_failure_leave_no_files(self):
        self.imported()
        count = CleanupAttachment.objects.count()
        revision = self.state()["revision"]
        self.assertEqual(self.upload(revision=0).status_code, 409)
        self.assertEqual(self.upload(entry="bad-id").status_code, 400)
        self.assertEqual(self.upload(newEntry="[]").status_code, 400)
        with patch("library.cleanup_files.os.fsync", side_effect=OSError("Disk full")):
            with self.assertLogs("library.cleanup_files", level="ERROR"):
                response = self.upload(
                    newEntry=json.dumps(
                        {
                            "kind": "question",
                            "day": "2026-03-08",
                            "sentAt": "2026-03-08T12:00:00Z",
                        }
                    )
                )
        self.assertEqual(response.status_code, 500)
        self.assertEqual(CleanupAttachment.objects.count(), count)
        self.assertEqual(self.state()["revision"], revision)
        self.assertEqual(list((self.root / "private-media").glob("cleanup/*/uploads/*")), [])

    def test_attachment_ownership_csrf_and_missing_file_errors(self):
        self.imported()
        item = CleanupAttachment.objects.get()
        foreign = CleanupEntry.objects.create(
            owner=self.other,
            kind="question",
            text="Foreign",
            day=date(2026, 3, 8),
            sent_at=datetime(2026, 3, 8, tzinfo=timezone.utc),
        )
        self.assertEqual(self.upload(entry=str(foreign.id)).status_code, 400)
        self.assertEqual(
            self.post("attachment-assign", id=str(item.id), target=str(foreign.id)).status_code, 400
        )
        self.assertEqual(
            self.client.post(
                "/api/cleanup/upload/",
                {"files": SimpleUploadedFile("file.txt", b"x")},
                secure=True,
            ).status_code,
            403,
        )
        self.client.force_login(self.other)
        self.assertEqual(
            self.post("attachment-assign", id=str(item.id), target="").status_code, 400
        )
        self.assertEqual(
            self.client.get(f"/api/cleanup/attachments/{item.id}/", secure=True).status_code, 404
        )
        self.client.logout()
        self.assertEqual(self.client.post("/api/cleanup/upload/", {}, secure=True).status_code, 403)
        self.assertEqual(
            self.client.get(f"/api/cleanup/attachments/{item.id}/", secure=True).status_code, 401
        )

    def test_reset_and_merge_preserve_independent_attachment_assignments(self):
        self.imported()
        first = RawMessage.objects.get(source_id="1").entry
        second = RawMessage.objects.get(source_id="3").entry
        self.assertEqual(self.upload(entry=str(second.id)).status_code, 200)
        uploaded = CleanupAttachment.objects.get(source__isnull=True)
        imported = CleanupAttachment.objects.get(source__isnull=False)
        self.post("merge", id=str(first.id), target=str(second.id))
        imported.refresh_from_db()
        self.assertEqual(imported.entry_id, second.id)
        response = self.post("reset-originals", confirmed=True)
        self.assertEqual(response.status_code, 200, response.content)
        uploaded.refresh_from_db()
        imported.refresh_from_db()
        self.assertIsNone(uploaded.entry_id)
        self.assertEqual(imported.entry_id, RawMessage.objects.get(source_id="1").entry_id)

    def test_reset_separates_combined_answers_and_moves_their_files(self):
        self.imported()
        answer = RawMessage.objects.get(source_id="2").entry
        other = RawMessage.objects.create(
            owner=self.owner,
            namespace="messages-chat:123",
            source_id="6",
            original={
                "text": "Separate follow-up",
                "is_from_me": False,
                "timestamp": "2026-03-10T12:00:00Z",
            },
            entry=answer,
        )
        item = CleanupAttachment.objects.get()
        item.source = other
        item.entry = answer
        item.save()
        answer.text = "Edited combined answer"
        answer.save()
        response = self.post("reset-originals", confirmed=True)
        self.assertEqual(response.status_code, 200, response.content)
        original_answer = RawMessage.objects.get(source_id="2").entry
        other.refresh_from_db()
        item.refresh_from_db()
        self.assertEqual(original_answer.text, "Reply")
        self.assertEqual(other.entry.text, "Separate follow-up")
        self.assertNotEqual(other.entry_id, original_answer.id)
        self.assertEqual(item.entry_id, other.entry_id)
        self.assertIsNone(other.entry.parent_id)

    def test_invalid_pair_and_attachment_targets_are_not_treated_as_unpair(self):
        self.imported()
        answer = RawMessage.objects.get(source_id="2").entry
        question = RawMessage.objects.get(source_id="1").entry
        self.post("pair", id=str(answer.id), parent=str(question.id))
        self.assertEqual(self.post("pair", id=str(answer.id), parent=0).status_code, 400)
        self.assertEqual(self.post("pair", id=str(answer.id)).status_code, 400)
        answer.refresh_from_db()
        self.assertEqual(answer.parent_id, question.id)
        item = CleanupAttachment.objects.get()
        self.assertEqual(self.post("attachment-assign", id=str(item.id), target=0).status_code, 400)
        item.refresh_from_db()
        self.assertEqual(item.entry_id, question.id)

    def test_reset_brings_eligible_old_unassigned_sources_onto_board_once(self):
        self.imported()
        answer = RawMessage.objects.get(source_id="2")
        answer.entry = None
        answer.save()
        excluded = RawMessage.objects.create(
            owner=self.owner,
            namespace="fixture",
            source_id="7",
            excluded=True,
            original={"text": "Excluded", "is_from_me": False, "timestamp": "2026-03-08T12:00:00Z"},
        )
        event = RawMessage.objects.create(
            owner=self.owner,
            namespace="fixture",
            source_id="8",
            original={
                "text": "Reaction",
                "is_from_me": False,
                "timestamp": "2026-03-08T12:00:00Z",
                "nonstandard": True,
            },
        )
        response = self.post("reset-originals", confirmed=True)
        self.assertEqual(response.status_code, 200, response.content)
        answer.refresh_from_db()
        self.assertEqual(answer.entry.text, "Reply")
        self.assertIsNone(answer.entry.parent_id)
        excluded.refresh_from_db()
        event.refresh_from_db()
        self.assertIsNone(excluded.entry_id)
        self.assertIsNone(event.entry_id)
        count = CleanupEntry.objects.count()
        self.post("reset-originals", confirmed=True)
        self.assertEqual(CleanupEntry.objects.count(), count)
