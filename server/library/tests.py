import io
import json
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from axes.models import AccessAttempt
from cryptography import x509
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import IntegrityError, connection, transaction
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from .models import Answer, Attachment, ImportReference, ImportRun, Link, Preference, Question
from .storage import media_path

PASSWORD = "Synthetic-fixture-only-39!"


@override_settings(ALLOWED_HOSTS=["testserver", "localhost"])
class PrivateAccessTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_user("owner", password=PASSWORD)
        cls.other = get_user_model().objects.create_user("other", password=PASSWORD)
        cls.record = Question.objects.create(
            owner=cls.owner, text="Private fixture question", sent_at=timezone.now()
        )

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True, HTTP_ORIGIN="https://testserver")
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.override = override_settings(MEDIA_ROOT=Path(self.temp.name))
        self.override.enable()
        self.addCleanup(self.override.disable)
        (Path(self.temp.name) / "fixture.bin").write_bytes(b"fixture media")
        self.media = Attachment.objects.create(
            owner=self.owner,
            question=self.record,
            original_filename="fixture.bin",
            mime_type="application/octet-stream",
            byte_size=13,
            storage_path="fixture.bin",
            availability="available",
        )

    def token(self):
        return self.client.get("/api/session/", secure=True).json()["csrfToken"]

    def login(self, username="owner", password=PASSWORD):
        return self.client.post(
            "/api/login/",
            json.dumps({"username": username, "password": password}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.token(),
            secure=True,
        )

    def test_sign_in_restore_logout_and_password_hash(self):
        self.assertNotEqual(self.owner.password, PASSWORD)
        initial = self.client.get("/api/session/", secure=True)
        self.assertIsNone(initial.json()["user"])
        self.assertTrue(initial.cookies["csrftoken"]["secure"])
        self.assertTrue(initial.cookies["csrftoken"]["httponly"])
        self.assertEqual(self.login().status_code, 200)
        restored = self.client.get("/api/session/", secure=True)
        self.assertEqual(restored.json()["user"]["username"], "owner")
        self.assertEqual(restored.headers["Cache-Control"], "no-store")
        response = self.client.post(
            "/api/logout/", HTTP_X_CSRFTOKEN=restored.json()["csrfToken"], secure=True
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["user"])
        self.assertEqual(self.client.get("/api/questions/", secure=True).status_code, 401)

    def test_anonymous_and_second_user_cannot_read_records_or_media(self):
        paths = [
            "/api/questions/",
            f"/api/questions/{self.record.id}/",
            f"/api/attachments/{self.media.id}/",
        ]
        for path in paths:
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path, secure=True).status_code, 401)
        self.login("other")
        self.assertEqual(self.client.get(paths[0], secure=True).json(), {"questions": []})
        for path in paths[1:]:
            self.assertEqual(self.client.get(path, secure=True).status_code, 404)

    def test_owner_gets_typed_question_and_original_download(self):
        self.login()
        response = self.client.get(f"/api/questions/{self.record.id}/", secure=True)
        self.assertEqual(response.json()["question"]["id"], str(self.record.id))
        self.assertEqual(
            set(response.json()["question"]), {"id", "text", "sentAt", "createdAt", "updatedAt"}
        )
        response = self.client.get(f"/api/attachments/{self.media.id}/", secure=True)
        self.assertEqual(b"".join(response.streaming_content), b"fixture media")
        self.assertIn("attachment;", response.headers["Content-Disposition"])
        response.close()

    def test_expired_session_is_unauthorized(self):
        self.login()
        session = self.client.session
        session.set_expiry(timezone.now() - timedelta(seconds=1))
        session.save()
        self.assertEqual(self.client.get("/api/questions/", secure=True).status_code, 401)

    def test_csrf_origin_host_and_https_boundaries(self):
        payload = json.dumps({"username": "owner", "password": PASSWORD})
        response = self.client.post(
            "/api/login/", payload, content_type="application/json", secure=True
        )
        self.assertEqual(response.status_code, 403)
        response = self.client.post(
            "/api/login/",
            payload,
            content_type="application/json",
            secure=True,
            HTTP_X_CSRFTOKEN=self.token(),
            HTTP_ORIGIN="https://untrusted.invalid",
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(
            self.client.get(
                "/api/session/", secure=True, HTTP_HOST="untrusted.invalid"
            ).status_code,
            400,
        )
        self.assertEqual(self.client.get("/api/session/").status_code, 400)
        self.login()
        self.assertEqual(self.client.post("/api/logout/", secure=True).status_code, 403)

    def test_login_throttle_persists_and_can_be_recovered_locally(self):
        for _ in range(5):
            response = self.login(password="incorrect")
        self.assertEqual(response.status_code, 429)
        self.assertEqual(self.login().status_code, 429)
        self.assertEqual(response.headers["Retry-After"], "900")
        self.assertTrue(AccessAttempt.objects.exists())
        call_command("axes_reset", stdout=io.StringIO())
        self.assertEqual(self.login().status_code, 200)

    def test_input_validation_and_no_registration_or_write_api(self):
        token = self.token()
        for body in (
            "{",
            "[]",
            '{"username": 1, "password": "x"}',
            '{"username": "x", "password": "y", "owner": 2}',
        ):
            response = self.client.post(
                "/api/login/",
                body,
                content_type="application/json",
                HTTP_X_CSRFTOKEN=token,
                secure=True,
            )
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get("/api/register/", secure=True).status_code, 404)
        self.login()
        self.assertEqual(
            self.client.post(
                "/api/questions/",
                "{}",
                content_type="application/json",
                HTTP_X_CSRFTOKEN=self.token(),
                secure=True,
            ).status_code,
            405,
        )

    def test_missing_and_unavailable_media_are_explicit(self):
        self.login()
        self.media.availability = "unavailable"
        self.media.save()
        path = f"/api/attachments/{self.media.id}/"
        self.assertEqual(self.client.get(path, secure=True).status_code, 409)
        self.media.availability = "available"
        self.media.storage_path = "missing.bin"
        self.media.save()
        with self.assertLogs("library.views", level="ERROR"):
            self.assertEqual(self.client.get(path, secure=True).status_code, 404)

    def test_static_paths_never_expose_private_files_and_routes_load(self):
        with tempfile.TemporaryDirectory() as frontend:
            root = Path(frontend)
            (root / "index.html").write_text("<html>fixture app shell</html>", encoding="utf-8")
            with override_settings(FRONTEND_DIR=root):
                for path in ("/", "/questions", "/questions/fixture"):
                    response = self.client.get(path, secure=True)
                    self.assertEqual(response.status_code, 200)
                    self.assertIn(b"fixture app shell", b"".join(response.streaming_content))
                    response.close()
                for path in ("/media/fixture.bin", "/.env", "/library.sqlite3", "/assets/../.env"):
                    self.assertEqual(self.client.get(path, secure=True).status_code, 404)


class SchemaTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = get_user_model().objects.create_user("owner")
        cls.other = get_user_model().objects.create_user("other")
        cls.question = Question.objects.create(owner=cls.owner, sent_at=timezone.now())

    def test_parent_ownership_checked_on_every_validated_save(self):
        answer = Answer(owner=self.other, question=self.question, sent_at=timezone.now())
        with self.assertRaises(ValidationError):
            answer.save()
        for model, extra in [
            (Attachment, {"original_filename": "a", "mime_type": "text/plain", "byte_size": 0}),
            (Link, {"url": "https://example.invalid"}),
            (
                ImportReference,
                {
                    "source_namespace": "fixture",
                    "message_identifier": "1",
                    "source_fingerprint": "a" * 64,
                },
            ),
        ]:
            with self.subTest(model=model.__name__), self.assertRaises(ValidationError):
                model.objects.create(owner=self.other, question=self.question, **extra)
        answer = Answer.objects.create(
            owner=self.owner, question=self.question, sent_at=timezone.now()
        )
        with self.assertRaises(ValidationError):
            Link.objects.create(owner=self.other, answer=answer, url="https://example.invalid")

    def test_exactly_one_parent_is_a_database_constraint(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Link.objects.bulk_create([Link(owner=self.owner, url="https://example.invalid")])
        answer = Answer.objects.create(
            owner=self.owner, question=self.question, sent_at=timezone.now()
        )
        with self.assertRaises(IntegrityError), transaction.atomic():
            Link.objects.bulk_create(
                [
                    Link(
                        owner=self.owner,
                        question=self.question,
                        answer=answer,
                        url="https://example.invalid",
                    )
                ]
            )

    def test_source_reference_uniqueness_and_import_metadata(self):
        values = {
            "owner": self.owner,
            "question": self.question,
            "source_namespace": "fixture",
            "message_identifier": "message-1",
            "source_fingerprint": "a" * 64,
        }
        ImportReference.objects.create(**values)
        with self.assertRaises(ValidationError):
            ImportReference.objects.create(**values)
        run = ImportRun.objects.create(
            owner=self.owner, package_version=1, package_fingerprint="b" * 64
        )
        self.assertEqual(run.status, "review")
        Preference.objects.create(owner=self.owner)

    def test_safe_paths_reject_windows_and_unix_traversal(self):
        for path in (
            "../secret",
            "a/../secret",
            r"a\..\secret",
            r"C:\secret",
            "/secret",
            r"\\server\share",
            "file:stream",
            "",
            "./file",
        ):
            with self.subTest(path=path), self.assertRaises(ValidationError):
                media_path(path)
        self.assertEqual(media_path("owner/fixture.bin").name, "fixture.bin")

    def test_timestamps_ordering_and_fts5_available(self):
        sent = datetime(2025, 1, 1, tzinfo=UTC)
        first = Question.objects.create(owner=self.owner, sent_at=sent, source_order=1)
        second = Question.objects.create(owner=self.owner, sent_at=sent, source_order=2)
        self.assertEqual(
            list(Question.objects.filter(sent_at=sent).values_list("pk", flat=True)),
            [first.pk, second.pk],
        )
        self.assertGreater(first.created_at, first.sent_at)
        with connection.cursor() as cursor:
            cursor.execute("CREATE VIRTUAL TABLE temp.fts_probe USING fts5(text)")
            cursor.execute("DROP TABLE temp.fts_probe")


class ServingTests(TestCase):
    @patch("library.management.commands.create_local_user.getpass", return_value=PASSWORD)
    def test_interactive_account_creation_and_single_account_guard(self, password_prompt):
        call_command("create_local_user", "fixture", stdout=io.StringIO())
        user = get_user_model().objects.get(username="fixture")
        self.assertTrue(user.check_password(PASSWORD))
        self.assertFalse(user.is_superuser)
        with self.assertRaises(CommandError):
            call_command("create_local_user", "another")

    @patch("library.management.commands.create_local_user.getpass", side_effect=["one", "two"])
    def test_password_mismatch_does_not_create_account(self, password_prompt):
        with self.assertRaises(CommandError):
            call_command("create_local_user", "fixture")
        self.assertFalse(get_user_model().objects.exists())

    def test_certificate_covers_loopback_and_requested_private_ip(self):
        with tempfile.TemporaryDirectory() as folder, override_settings(HTTPS_DIR=Path(folder)):
            call_command("setup_https", lan_ip="192.168.1.25", stdout=io.StringIO())
            root = Path(folder)
            cert = x509.load_pem_x509_certificate((root / "server.pem").read_bytes())
            names = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
            self.assertIn("localhost", names.get_values_for_type(x509.DNSName))
            self.assertIn(
                "192.168.1.25", [str(ip) for ip in names.get_values_for_type(x509.IPAddress)]
            )
            original_ca = (root / "rootCA.cer").read_bytes()
            call_command("setup_https", stdout=io.StringIO())
            self.assertEqual(original_ca, (root / "rootCA.cer").read_bytes())
            with self.assertRaises(CommandError):
                call_command("setup_https", lan_ip="8.8.8.8")

    def test_servers_refuse_wildcard_or_public_binding(self):
        for host in ("0.0.0.0", "8.8.8.8", "::", "localhost"):
            with self.subTest(host=host), self.assertRaises(CommandError):
                call_command("serve_local", host=host)
        with self.assertRaises(CommandError):
            call_command("runserver", "0.0.0.0:8000", use_reloader=False)

    @patch("library.management.commands.serve_local.Server")
    def test_serve_requires_built_frontend(self, server):
        with (
            tempfile.TemporaryDirectory() as folder,
            override_settings(FRONTEND_DIR=Path(folder), ALLOWED_HOSTS=["127.0.0.1"]),
        ):
            with self.assertRaises(CommandError):
                call_command("serve_local")
        server.assert_not_called()
