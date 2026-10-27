import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q


class OwnedRecord(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)

    class Meta:
        abstract = True

    def clean(self):
        super().clean()
        for field in ("question", "answer"):
            if getattr(self, f"{field}_id", None):
                parent = getattr(self, field)
                if parent.owner_id != self.owner_id:
                    raise ValidationError({field: "The linked record must have the same owner."})

    def save(self, *args, **kwargs):
        # All write paths must use validated saves; bulk writes bypass ownership checks.
        self.full_clean()
        return super().save(*args, **kwargs)


class Message(OwnedRecord):
    text = models.TextField(blank=True)
    sent_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    source_order = models.BigIntegerField(default=0)

    class Meta:
        abstract = True
        ordering = ["sent_at", "source_order", "id"]


class Question(Message):
    class Meta(Message.Meta):
        indexes = [models.Index(fields=["owner", "sent_at", "source_order", "id"])]


class Answer(Message):
    question = models.ForeignKey(Question, on_delete=models.CASCADE, related_name="answers")

    class Meta(Message.Meta):
        indexes = [models.Index(fields=["owner", "question", "sent_at"])]


class MessageChild(OwnedRecord):
    question = models.ForeignKey(
        Question, null=True, blank=True, on_delete=models.CASCADE, related_name="%(class)ss"
    )
    answer = models.ForeignKey(
        Answer, null=True, blank=True, on_delete=models.CASCADE, related_name="%(class)ss"
    )

    class Meta:
        abstract = True
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(question__isnull=False, answer__isnull=True)
                    | Q(question__isnull=True, answer__isnull=False)
                ),
                name="%(class)s_exactly_one_parent",
            )
        ]


class Attachment(MessageChild):
    class Availability(models.TextChoices):
        PENDING = "pending"
        AVAILABLE = "available"
        FAILED = "failed"
        UNAVAILABLE = "unavailable"

    original_filename = models.CharField(max_length=255)
    mime_type = models.CharField(max_length=255)
    byte_size = models.BigIntegerField(validators=[MinValueValidator(0)])
    storage_path = models.CharField(max_length=500, blank=True)
    availability = models.CharField(
        max_length=16, choices=Availability.choices, default=Availability.PENDING
    )
    checksum = models.CharField(max_length=64, blank=True)

    def clean(self):
        super().clean()
        if self.storage_path:
            from .storage import media_path

            media_path(self.storage_path)
        if self.availability == self.Availability.AVAILABLE and not self.storage_path:
            raise ValidationError({"storage_path": "Available media requires a private file path."})


class Link(MessageChild):
    url = models.URLField(max_length=2048)
    label = models.CharField(max_length=255, blank=True)


class ImportReference(MessageChild):
    source_namespace = models.CharField(max_length=255)
    message_identifier = models.CharField(max_length=255)
    source_fingerprint = models.CharField(max_length=64)

    class Meta(MessageChild.Meta):
        constraints = [
            *MessageChild.Meta.constraints,
            models.UniqueConstraint(
                fields=["owner", "source_namespace", "message_identifier"],
                name="unique_source_message_per_owner",
            ),
        ]


class ImportRun(OwnedRecord):
    class Status(models.TextChoices):
        REVIEW = "review"
        RUNNING = "running"
        COMPLETED = "completed"
        FAILED = "failed"

    package_version = models.PositiveIntegerField()
    package_fingerprint = models.CharField(max_length=64)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.REVIEW)
    counts = models.JSONField(default=dict, blank=True)
    review_summary = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class Preference(models.Model):
    owner = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    timezone = models.CharField(max_length=64, default="UTC")
