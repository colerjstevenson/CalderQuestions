from getpass import getpass

from django.contrib.auth import get_user_model, password_validation
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = (
        "Create the single private local account. Password is prompted, never a command argument."
    )

    def add_arguments(self, parser):
        parser.add_argument("username")

    def handle(self, *args, **options):
        users = get_user_model().objects
        if users.exists():
            raise CommandError(
                "An account already exists. Use changepassword for password recovery."
            )
        user = get_user_model()(username=options["username"])
        password = getpass("Password: ")
        if password != getpass("Confirm password: "):
            raise CommandError("Passwords do not match. No account was created.")
        try:
            password_validation.validate_password(password, user)
            user.set_password(password)
            user.full_clean()
        except ValidationError as exc:
            raise CommandError("; ".join(exc.messages)) from exc
        user.save()
        self.stdout.write(
            f"Local account '{user.username}' created. No public registration is enabled."
        )
