import io
import json
import queue
import socket
import ssl
import tempfile
import threading
import time
from http.cookiejar import CookieJar
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, HTTPSHandler, Request, build_opener

from cheroot.wsgi import Server
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TransactionTestCase, override_settings


class HTTPSIntegrationTests(TransactionTestCase):
    def test_real_https_listener_session_csrf_and_client_routes(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "index.html").write_text("<html>local app shell</html>", encoding="utf-8")
            with override_settings(HTTPS_DIR=root, FRONTEND_DIR=root, ALLOWED_HOSTS=["127.0.0.1"]):
                call_command("setup_https", stdout=io.StringIO())
                password = "Synthetic-https-fixture-73!"
                get_user_model().objects.create_user("https-fixture", password=password)
                with socket.socket() as reservation:
                    reservation.bind(("127.0.0.1", 0))
                    port = reservation.getsockname()[1]
                servers = queue.Queue()
                errors = queue.Queue()

                def make_server(*args, **kwargs):
                    server = Server(*args, **kwargs)
                    servers.put(server)
                    return server

                def run_server():
                    try:
                        call_command(
                            "serve_local", port=port, stdout=io.StringIO(), skip_checks=True
                        )
                    except Exception as exc:
                        # Propagate thread failures to the test, not a success-shaped fallback.
                        errors.put(exc)

                with patch(
                    "library.management.commands.serve_local.Server", side_effect=make_server
                ):
                    thread = threading.Thread(target=run_server, daemon=True)
                    thread.start()
                    server = servers.get(timeout=10)
                    try:
                        deadline = time.monotonic() + 10
                        while not server.ready and time.monotonic() < deadline:
                            time.sleep(0.01)
                        self.assertTrue(server.ready, "HTTPS server did not become ready.")
                        base = f"https://127.0.0.1:{port}"
                        context = ssl.create_default_context(cafile=str(root / "rootCA.cer"))
                        browser = build_opener(
                            HTTPSHandler(context=context), HTTPCookieProcessor(CookieJar())
                        )
                        with browser.open(f"{base}/questions/fixture") as response:
                            self.assertIn(b"local app shell", response.read())
                        with self.assertRaises(HTTPError) as anonymous:
                            browser.open(f"{base}/api/questions/")
                        self.assertEqual(anonymous.exception.code, 401)
                        with browser.open(f"{base}/api/session/") as response:
                            initial = json.load(response)
                        request = Request(
                            f"{base}/api/login/",
                            json.dumps(
                                {"username": "https-fixture", "password": password}
                            ).encode(),
                            {
                                "Content-Type": "application/json",
                                "Origin": base,
                                "X-CSRFToken": initial["csrfToken"],
                            },
                        )
                        with browser.open(request) as response:
                            signed_in = json.load(response)
                        self.assertEqual(signed_in["user"]["username"], "https-fixture")
                        with browser.open(f"{base}/api/questions/") as response:
                            self.assertEqual(json.load(response), {"questions": []})
                        logout = Request(
                            f"{base}/api/logout/",
                            b"",
                            {"Origin": base, "X-CSRFToken": signed_in["csrfToken"]},
                        )
                        with browser.open(logout) as response:
                            self.assertIsNone(json.load(response)["user"])
                    finally:
                        server.stop()
                        thread.join(timeout=10)
                    self.assertFalse(thread.is_alive(), "HTTPS server did not stop.")
                    if not errors.empty():
                        raise errors.get_nowait()
