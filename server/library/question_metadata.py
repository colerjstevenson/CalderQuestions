from django.core.exceptions import ValidationError

from .models import CleanupTag


def tag_name(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 50:
        raise ValidationError("Tag names must contain 1 to 50 characters.")
    name = value.strip()
    return name, name.casefold()


def tag_description(value):
    if not isinstance(value, str) or len(value) > 500:
        raise ValidationError("Tag descriptions must contain at most 500 characters.")
    return value.strip()


def named_tag(owner, value):
    name, normalized = tag_name(value)
    tag, _ = CleanupTag.objects.get_or_create(
        owner=owner, normalized_name=normalized, defaults={"name": name}
    )
    return tag


def owned_tag(owner, value):
    try:
        tag = CleanupTag.objects.filter(owner=owner, pk=value).first()
    except (ValueError, TypeError, ValidationError) as exc:
        raise ValidationError("Invalid tag ID.") from exc
    if tag is None:
        raise ValidationError("Tag not found.")
    return tag


def require_question(entry):
    if entry.kind != "question":
        raise ValidationError("Favorites and tags belong to questions only.")


def merge_metadata(source, target):
    if source.kind == "question":
        target.favorite = target.favorite or source.favorite
        target.tags.add(*source.tags.all())
        target.save()
