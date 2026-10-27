import ipaddress
from datetime import UTC, datetime, timedelta

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Create a local CA and HTTPS certificate. Does not install trust or change the firewall."

    def add_arguments(self, parser):
        parser.add_argument("--lan-ip", help="The PC's reserved RFC1918 IPv4 address (optional).")

    def handle(self, *args, **options):
        names = [
            x509.DNSName("localhost"),
            x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
            x509.IPAddress(ipaddress.ip_address("::1")),
        ]
        if options["lan_ip"]:
            try:
                address = ipaddress.IPv4Address(options["lan_ip"])
            except ipaddress.AddressValueError as exc:
                raise CommandError("Supply the PC's private IPv4 address.") from exc
            private_networks = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
            if not any(address in ipaddress.ip_network(net) for net in private_networks):
                raise CommandError("Only RFC1918 private LAN addresses are supported.")
            names.append(x509.IPAddress(address))
        directory = settings.HTTPS_DIR
        directory.mkdir(parents=True, exist_ok=True)
        ca_path, ca_key_path = directory / "rootCA.cer", directory / "rootCA.key"
        now = datetime.now(UTC)
        if ca_path.exists() != ca_key_path.exists():
            raise CommandError("Incomplete local CA. Restore both rootCA.cer and rootCA.key.")
        if ca_path.exists():
            ca = x509.load_pem_x509_certificate(ca_path.read_bytes())
            ca_key = serialization.load_pem_private_key(ca_key_path.read_bytes(), password=None)
            if ca.not_valid_after_utc < now + timedelta(days=398):
                raise CommandError("Local CA needs renewal. See README certificate recovery steps.")
        else:
            ca_key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
            subject = x509.Name(
                [x509.NameAttribute(NameOID.COMMON_NAME, "Calder Questions Local CA")]
            )
            ca = (
                x509.CertificateBuilder()
                .subject_name(subject)
                .issuer_name(subject)
                .public_key(ca_key.public_key())
                .serial_number(x509.random_serial_number())
                .not_valid_before(now - timedelta(minutes=5))
                .not_valid_after(now + timedelta(days=3650))
                .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
                .add_extension(
                    x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), critical=False
                )
                .add_extension(
                    x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()),
                    critical=False,
                )
                .add_extension(
                    x509.KeyUsage(
                        digital_signature=True,
                        content_commitment=False,
                        key_encipherment=False,
                        data_encipherment=False,
                        key_agreement=False,
                        key_cert_sign=True,
                        crl_sign=True,
                        encipher_only=False,
                        decipher_only=False,
                    ),
                    critical=True,
                )
                .sign(ca_key, hashes.SHA256())
            )
            ca_key_path.write_bytes(
                ca_key.private_bytes(
                    serialization.Encoding.PEM,
                    serialization.PrivateFormat.PKCS8,
                    serialization.NoEncryption(),
                )
            )
            ca_path.write_bytes(ca.public_bytes(serialization.Encoding.PEM))
        server_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        certificate = (
            x509.CertificateBuilder()
            .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")]))
            .issuer_name(ca.subject)
            .public_key(server_key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=5))
            .not_valid_after(now + timedelta(days=397))
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.SubjectAlternativeName(names), critical=False)
            .add_extension(
                x509.SubjectKeyIdentifier.from_public_key(server_key.public_key()), critical=False
            )
            .add_extension(
                x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()),
                critical=False,
            )
            .add_extension(
                x509.KeyUsage(
                    digital_signature=True,
                    content_commitment=False,
                    key_encipherment=True,
                    data_encipherment=False,
                    key_agreement=False,
                    key_cert_sign=False,
                    crl_sign=False,
                    encipher_only=False,
                    decipher_only=False,
                ),
                critical=True,
            )
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .sign(ca_key, hashes.SHA256())
        )
        (directory / "server.key").write_bytes(
            server_key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            )
        )
        (directory / "server.pem").write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
        self.stdout.write(f"HTTPS files created in {directory}")
        self.stdout.write(f"Trust only this PUBLIC certificate on your devices: {ca_path}")
        self.stdout.write("Never transfer either .key file. Restart the server after renewal.")
