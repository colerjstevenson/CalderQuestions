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
class QuestionDetailTests(TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        settings = override_settings(DATA_DIR=self.root, MEDIA_ROOT=self.root / "media")
        settings.enable()
        self.addCleanup(settings.disable)
        self.owner = get_user_model().objects.create_user("detail-owner")
        self.other = get_user_model().objects.create_user("detail-other")
        self.workspace = CleanupWorkspace.objects.create(owner=self.owner)
        self.question = self.entry("question", "Question")
        self.answer = self.entry("answer", "Answer", parent=self.question)
        self.destination = self.entry("question", "Other question")
        self.unmatched = self.entry("answer", "Unmatched")
        self.foreign = self.entry("question", "Private", owner=self.other)
        self.client = Client(enforce_csrf_checks=True, HTTP_ORIGIN="https://testserver")
        self.client.force_login(self.owner)
        self.csrf = self.client.get("/api/session/", secure=True).json()["csrfToken"]

    def entry(self, kind, text, **kwargs):
        return CleanupEntry.objects.create(
            owner=kwargs.pop("owner", self.owner),
            kind=kind,
            text=text,
            day=date(2026, 3, 7),
            sent_at=datetime(2026, 3, 8, 4, 30, tzinfo=timezone.utc),
            **kwargs,
        )

    def edit(self, entry, **changes):
        return {
            "id": str(entry.id),
            "text": entry.text,
            "day": entry.day.isoformat(),
            "sentAt": entry.sent_at.isoformat(),
            "excluded": entry.excluded,
            "parent": str(entry.parent_id) if entry.parent_id else "",
            **changes,
        }

    def body(self, **changes):
        self.workspace.refresh_from_db()
        return {
            "id": str(self.question.id),
            "revision": self.workspace.revision,
            "entries": [self.edit(self.question), self.edit(self.answer)],
            "newAnswers": [],
            "attachments": [],
            "uploads": [],
            "favorite": False,
            "tags": [],
            **changes,
        }

    def save(self, body, files=()):
        return self.client.post(
            "/api/cleanup/question-save/",
            {"changes": json.dumps(body), "files": list(files)},
            secure=True,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def quick(self, action, entry=None, **changes):
        self.workspace.refresh_from_db()
        return self.client.post(
            "/api/cleanup/",
            json.dumps(
                {
                    "action": action,
                    "revision": self.workspace.revision,
                    "id": str((entry or self.question).id),
                    **changes,
                }
            ),
            content_type="application/json",
            secure=True,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_round_trip_atomic_edit_metadata_answers_and_upload(self):
        body = self.body(
            entries=[
                self.edit(self.question, text="Edited", sentAt="2026-03-08T07:30:00Z"),
                self.edit(self.answer, text="Edited answer", parent=str(self.destination.id)),
                self.edit(self.unmatched, parent=str(self.question.id)),
            ],
            favorite=True,
            tags=[{"name": "  Ideas  "}, {"name": "ideas"}],
            uploads=[str(self.question.id)],
        )
        response = self.save(body, [SimpleUploadedFile("notes.txt", b"private bytes")])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["revision"], 1)
        self.question.refresh_from_db()
        self.answer.refresh_from_db()
        self.unmatched.refresh_from_db()
        self.assertEqual(self.question.text, "Edited")
        self.assertEqual(self.question.day, date(2026, 3, 8))
        self.assertTrue(self.question.favorite)
        self.assertEqual(list(self.question.tags.values_list("name", flat=True)), ["Ideas"])
        self.assertEqual(self.answer.parent, self.destination)
        self.assertEqual(self.unmatched.parent, self.question)
        item = CleanupAttachment.objects.get()
        self.assertEqual((self.root / "media" / item.storage_path).read_bytes(), b"private bytes")
        state = self.client.get("/api/cleanup/", secure=True).json()
        saved = next(e for e in state["entries"] if e["id"] == str(self.question.id))
        self.assertEqual(saved["tags"], [str(CleanupTag.objects.get().id)])
        self.assertTrue(saved["favorite"])

    def test_creates_manual_answer_and_upload_atomically(self):
        draft_id = "draft-answer-1"
        response = self.save(
            self.body(
                newAnswers=[{
                    "id": draft_id,
                    "text": "A manually added answer",
                    "day": "2026-03-08",
                    "sentAt": "2026-03-08T12:00:00Z",
                }],
                uploads=[draft_id],
            ),
            [SimpleUploadedFile("answer.txt", b"private answer bytes")],
        )
        self.assertEqual(response.status_code, 200, response.content)
        answer = CleanupEntry.objects.get(
            owner=self.owner, kind="answer", text="A manually added answer"
        )
        self.assertEqual(answer.parent, self.question)
        self.assertEqual(answer.day, date(2026, 3, 8))
        self.assertEqual(answer.sent_at, datetime(2026, 3, 8, 12, 0, tzinfo=timezone.utc))
        attachment = CleanupAttachment.objects.get()
        self.assertEqual(attachment.entry, answer)
        self.assertEqual(
            (self.root / "media" / attachment.storage_path).read_bytes(),
            b"private answer bytes",
        )

    def test_rejects_invalid_or_empty_manual_answers(self):
        invalid_text = "Invalid manual answer"
        for answer in (
            {
                "id": "invalid", "text": invalid_text, "day": "2026-03-08",
                "sentAt": "2026-03-08T12:00:00Z",
            },
            {
                "id": "draft-answer-1", "text": " ", "day": "2026-03-08",
                "sentAt": "2026-03-08T12:00:00Z",
            },
            {
                "id": "draft-answer-1", "text": invalid_text, "day": "2026-03-08",
                "sentAt": "2026-03-08T12:00:00",
            },
        ):
            with self.subTest(answer=answer):
                response = self.save(self.body(newAnswers=[answer]))
                self.assertEqual(response.status_code, 400, response.content)
                self.workspace.refresh_from_db()
                self.assertEqual(self.workspace.revision, 0)
                self.assertFalse(CleanupEntry.objects.filter(text=invalid_text).exists())

    def test_failed_tag_validation_rolls_back_entries_revision_and_uploaded_files(self):
        response = self.save(
            self.body(
                entries=[self.edit(self.question, text="Do not persist")],
                favorite=True,
                tags=[{"name": "Good"}, {"name": " "}],
                uploads=[str(self.question.id)],
            ),
            [SimpleUploadedFile("test.txt", b"bytes")],
        )
        self.assertEqual(response.status_code, 400)
        self.question.refresh_from_db()
        self.workspace.refresh_from_db()
        self.assertEqual(self.question.text, "Question")
        self.assertEqual(self.workspace.revision, 0)
        self.assertEqual(CleanupTag.objects.count(), 0)
        self.assertEqual(CleanupAttachment.objects.count(), 0)
        self.assertEqual(list((self.root / "media").rglob("*.*")), [])

    def test_storage_failure_is_explicit_and_rolls_back(self):
        with patch("library.cleanup_files.os.fsync", side_effect=OSError("disk full")):
            response = self.save(
                self.body(
                    entries=[self.edit(self.question, text="Do not persist")],
                    uploads=[str(self.question.id)],
                ),
                [SimpleUploadedFile("test.txt", b"bytes")],
            )
        self.assertEqual(response.status_code, 500)
        self.question.refresh_from_db()
        self.workspace.refresh_from_db()
        self.assertEqual(self.question.text, "Question")
        self.assertEqual(self.workspace.revision, 0)
        self.assertEqual(CleanupAttachment.objects.count(), 0)
        self.assertFalse(any(path.is_file() for path in (self.root / "media").rglob("*")))

    def test_revision_and_csrf_protection(self):
        body = self.body()
        self.assertEqual(self.save(body).status_code, 200)
        self.assertEqual(self.save(body).status_code, 409)
        response = self.client.post(
            "/api/cleanup/question-save/", {"changes": json.dumps(body)}, secure=True
        )
        self.assertEqual(response.status_code, 403)

    def test_invalid_entry_parent_tag_attachment_and_upload_scope(self):
        foreign_tag = CleanupTag.objects.create(
            owner=self.other, name="Secret", normalized_name="secret"
        )
        unrelated = self.entry("answer", "Unrelated", parent=self.destination)
        cases = [
            {"id": str(self.foreign.id)},
            {"entries": [self.edit(self.foreign)]},
            {"entries": [self.edit(unrelated)]},
            {"entries": [self.edit(self.answer, parent=str(self.foreign.id))]},
            {"entries": [self.edit(self.question, favorite=True)]},
            {"entries": [self.edit(self.question), self.edit(self.question)]},
            {"tags": [{"id": str(foreign_tag.id)}]},
            {"favorite": "true"},
            {"attachments": [{"id": "invalid", "entry": str(self.question.id)}]},
            {"uploads": [str(self.foreign.id)]},
        ]
        for changes in cases:
            with self.subTest(changes=changes):
                files = [SimpleUploadedFile("test.txt", b"x")] if "uploads" in changes else []
                response = self.save(self.body(**changes), files)
                self.assertEqual(response.status_code, 400, response.content)
                self.workspace.refresh_from_db()
                self.assertEqual(self.workspace.revision, 0)

    def test_attachment_moves_and_attachment_only_validation(self):
        item = CleanupAttachment.objects.create(
            owner=self.owner, entry=self.question, name="photo.png", storage_path="cleanup/photo"
        )
        body = self.body(entries=[self.edit(self.question, text="")])
        self.assertEqual(self.save(body).status_code, 200)
        response = self.save(
            self.body(
                entries=[self.edit(self.question, text="")],
                attachments=[{"id": str(item.id), "entry": ""}],
            )
        )
        self.assertEqual(response.status_code, 400)
        item.refresh_from_db()
        self.assertEqual(item.entry, self.question)
        response = self.save(
            self.body(
                entries=[self.edit(self.question, text="Restored text")],
                attachments=[{"id": str(item.id), "entry": str(self.answer.id)}],
            )
        )
        self.assertEqual(response.status_code, 200, response.content)
        item.refresh_from_db()
        self.assertEqual(item.entry, self.answer)

    def test_exclusion_and_timestamp_timezone_rules(self):
        for sent, expected in [
            ("2026-03-08T04:30:00Z", date(2026, 3, 7)),
            ("2026-03-08T07:30:00Z", date(2026, 3, 8)),
            ("2026-11-01T05:30:00Z", date(2026, 11, 1)),
            ("2026-11-01T06:30:00Z", date(2026, 11, 1)),
        ]:
            response = self.save(
                self.body(
                    entries=[
                        self.edit(
                            self.question,
                            sentAt=sent,
                            day="2026-03-07",
                        )
                    ]
                )
            )
            self.assertEqual(response.status_code, 200, response.content)
            self.question.refresh_from_db()
            self.assertEqual(self.question.day, expected)
        self.assertEqual(
            self.save(
                self.body(
                    entries=[self.edit(self.question, sentAt="2026-03-08T12:00:00")],
                )
            ).status_code,
            400,
        )
        self.assertEqual(
            self.save(
                self.body(
                    entries=[self.edit(self.question, excluded=True), self.edit(self.answer)],
                    favorite=True,
                    tags=[{"name": "Keep"}],
                )
            ).status_code,
            200,
        )
        self.question.refresh_from_db()
        self.assertTrue(self.question.favorite)
        self.assertEqual(self.question.tags.count(), 1)

    def test_quick_actions_tag_normalization_ownership_and_question_only(self):
        self.assertEqual(self.quick("tag-add", name="  Ideas ").status_code, 200)
        self.assertEqual(self.quick("tag-add", name="IDEAS").status_code, 200)
        self.assertEqual(CleanupTag.objects.count(), 1)
        self.assertEqual(self.question.tags.count(), 1)
        for name in ("", " ", "x" * 51):
            self.assertEqual(self.quick("tag-add", name=name).status_code, 400)
        for entry in (self.answer, self.foreign):
            self.assertEqual(self.quick("favorite", entry=entry, favorite=True).status_code, 400)
        tag = CleanupTag.objects.get()
        self.assertEqual(self.quick("tag-remove", tag=str(tag.id)).status_code, 200)
        self.assertTrue(CleanupTag.objects.filter(pk=tag.id).exists())
        self.assertEqual(self.quick("favorite", favorite=True).status_code, 200)

    def test_merge_and_deduplication_preserve_metadata(self):
        self.quick("tag-add", name="First")
        self.quick("favorite", favorite=True)
        self.quick("tag-add", entry=self.destination, name="Second")
        response = self.quick("merge", target=str(self.destination.id))
        self.assertEqual(response.status_code, 200, response.content)
        self.destination.refresh_from_db()
        self.assertTrue(self.destination.favorite)
        self.assertEqual(self.destination.tags.count(), 2)
        duplicate = self.entry("question", self.destination.text)
        self.quick("tag-add", entry=duplicate, name="Third")
        response = self.quick("deduplicate-questions")
        self.assertEqual(response.status_code, 200, response.content)
        survivor = CleanupEntry.objects.get(kind="question", excluded=False, text=duplicate.text)
        self.assertTrue(survivor.favorite)
        self.assertEqual(survivor.tags.count(), 3)

    def test_reset_preserves_question_metadata_and_recovery(self):
        self.quick("favorite", favorite=True)
        self.quick("tag-add", name="Preserved")
        for index in range(2):
            RawMessage.objects.create(
                owner=self.owner,
                namespace="test",
                source_id=str(index),
                entry=self.question,
                original={
                    "text": f"Original {index}",
                    "is_from_me": True,
                    "timestamp": f"2026-03-08T0{index}:00:00Z",
                },
            )
        response = self.quick("reset-originals", confirmed=True)
        self.assertEqual(response.status_code, 200, response.content)
        self.question.refresh_from_db()
        self.assertTrue(self.question.favorite)
        self.assertEqual(self.question.tags.count(), 1)
        split = CleanupEntry.objects.get(text="Original 1")
        self.assertFalse(split.favorite)
        self.assertEqual(split.tags.count(), 0)
        recovery = next((self.root / "cleanup-recovery").rglob("*.json"))
        records = json.loads(recovery.read_text())
        self.assertTrue(any(record["model"] == "library.cleanuptag" for record in records))
        question_record = next(
            record for record in records if record["pk"] == str(self.question.id)
        )
        self.assertEqual(len(question_record["fields"]["tags"]), 1)

    def test_reset_does_not_transfer_question_metadata_to_an_answer(self):
        self.quick("favorite", favorite=True)
        self.quick("tag-add", name="Question only")
        for index, direction in enumerate((False, True)):
            RawMessage.objects.create(
                owner=self.owner,
                namespace="mixed",
                source_id=str(index),
                entry=self.question,
                original={
                    "text": f"Mixed original {index}",
                    "is_from_me": direction,
                    "timestamp": f"2026-03-08T0{index}:00:00Z",
                },
            )
        response = self.quick("reset-originals", confirmed=True)
        self.assertEqual(response.status_code, 200, response.content)
        self.question.refresh_from_db()
        self.assertEqual(self.question.kind, "answer")
        self.assertFalse(self.question.favorite)
        self.assertEqual(self.question.tags.count(), 0)
        split_question = CleanupEntry.objects.get(text="Mixed original 1")
        self.assertEqual(split_question.kind, "question")
        self.assertFalse(split_question.favorite)
        self.assertEqual(split_question.tags.count(), 0)
