from pathlib import Path, PureWindowsPath

from django.conf import settings
from django.core.exceptions import ValidationError


def media_path(relative_path: str) -> Path:
    root = Path(settings.MEDIA_ROOT).resolve()
    windows_path = PureWindowsPath(relative_path)
    parts = relative_path.replace("\\", "/").split("/")
    if (
        not relative_path
        or windows_path.drive
        or windows_path.root
        or any(part in ("", ".", "..") or ":" in part for part in parts)
    ):
        raise ValidationError("Invalid private media path.")
    resolved = root.joinpath(*parts).resolve()
    if not resolved.is_relative_to(root) or resolved == root:
        raise ValidationError("Media path is outside the private media directory.")
    return resolved
