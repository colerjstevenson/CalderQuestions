from django.core.management.base import CommandError
from django.core.management.commands.runserver import Command as DjangoRunserver


class Command(DjangoRunserver):
    def handle(self, *args, **options):
        addrport = options.get("addrport") or ""
        if options.get("use_ipv6") or (
            ":" in addrport and addrport.rsplit(":", 1)[0] not in ("127.0.0.1", "localhost")
        ):
            raise CommandError(
                "Development server is loopback-only. Use serve_local for LAN HTTPS."
            )
        return super().handle(*args, **options)
