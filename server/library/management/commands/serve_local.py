import ipaddress
import ssl

from cheroot.ssl.builtin import BuiltinSSLAdapter
from cheroot.wsgi import Server
from cryptography import x509
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.core.wsgi import get_wsgi_application


class Command(BaseCommand):
    help = (
        "Serve the built application using HTTPS; loopback-only unless an explicit LAN IP is given."
    )

    def add_arguments(self, parser):
        parser.add_argument("--host", default="127.0.0.1")
        parser.add_argument("--port", type=int, default=8443)

    def handle(self, *args, **options):
        host, port = options["host"], options["port"]
        try:
            address = ipaddress.IPv4Address(host)
        except ipaddress.AddressValueError as exc:
            raise CommandError("Bind to an explicit loopback or private IPv4 address.") from exc
        private_networks = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
        if not address.is_loopback and not any(
            address in ipaddress.ip_network(net) for net in private_networks
        ):
            raise CommandError("Refusing wildcard/public interface. Use the PC's private LAN IP.")
        if str(address) not in settings.ALLOWED_HOSTS:
            raise CommandError("Add this exact address to CALDER_ALLOWED_HOSTS in .env first.")
        if not 1024 <= port <= 65535:
            raise CommandError("Choose an unprivileged port between 1024 and 65535.")
        if not (settings.FRONTEND_DIR / "index.html").is_file():
            raise CommandError("Build the frontend first: npm run build")
        certificate, key = settings.HTTPS_DIR / "server.pem", settings.HTTPS_DIR / "server.key"
        if not certificate.is_file() or not key.is_file():
            raise CommandError("Run setup_https first, then trust its rootCA.cer on your devices.")
        cert = x509.load_pem_x509_certificate(certificate.read_bytes())
        names = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        if address not in names.get_values_for_type(x509.IPAddress):
            raise CommandError(
                "Certificate does not cover this address. Rerun setup_https --lan-ip."
            )
        call_command("migrate", check_unapplied=True, verbosity=0)
        server = Server((host, port), get_wsgi_application(), numthreads=8)
        adapter = BuiltinSSLAdapter(str(certificate), str(key))
        adapter.context.minimum_version = ssl.TLSVersion.TLSv1_2
        server.ssl_adapter = adapter
        self.stdout.write(f"Calder Questions: https://{host}:{port} (Ctrl+C to stop)")
        try:
            server.start()
        except KeyboardInterrupt:
            self.stdout.write("Stopping Calder Questions.")
        except OSError as exc:
            raise CommandError(f"Cannot bind HTTPS listener: {exc}") from exc
        finally:
            server.stop()
