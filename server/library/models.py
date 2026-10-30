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


class CleanupWorkspace(OwnedRecord):
    timezone = models.CharField(max_length=64, default="America/Toronto")
    start = models.DateField(null=True, blank=True)
    end = models.DateField(null=True, blank=True)
    revision = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["owner"], name="one_cleanup_workspace_per_owner")
        ]


class CleanupTag(OwnedRecord):
    name = models.CharField(max_length=50)
    description = models.CharField(max_length=500, blank=True, default="")
    normalized_name = models.CharField(max_length=150)

    class Meta:
        ordering = ["normalized_name", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "normalized_name"], name="unique_cleanup_tag_per_owner"
            )
        ]


class CleanupEntry(OwnedRecord):
    kind = models.CharField(max_length=8, choices=[("question", "Question"), ("answer", "Answer")])
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="answers"
    )
    text = models.TextField(blank=True)
    sent_at = models.DateTimeField()
    day = models.DateField()
    excluded = models.BooleanField(default=False)
    favorite = models.BooleanField(default=False)
    tags = models.ManyToManyField(CleanupTag, blank=True)

    class Meta:
        ordering = ["day", "sent_at", "id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(kind="question", parent__isnull=True) | Q(kind="answer"),
                name="cleanup_entry_parent_kind",
            )
        ]

    def clean(self):
        super().clean()
        if self.parent_id and (
            self.parent.owner_id != self.owner_id or self.parent.kind != "question"
        ):
            raise ValidationError("Answers must belong to one of your questions.")


class RawMessage(OwnedRecord):
    namespace = models.CharField(max_length=255)
    source_id = models.CharField(max_length=255)
    original = models.JSONField()
    issues = models.JSONField(default=list, blank=True)
    media = models.JSONField(default=list, blank=True)
    entry = models.ForeignKey(
        CleanupEntry, null=True, blank=True, on_delete=models.PROTECT, related_name="messages"
    )
    excluded = models.BooleanField(default=False)

    class Meta:
        ordering = ["source_id"]
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "namespace", "source_id"], name="unique_cleanup_source"
            )
        ]

    def clean(self):
        super().clean()
        if self.entry_id and self.entry.owner_id != self.owner_id:
            raise ValidationError("The message group must have the same owner.")


class CleanupAttachment(OwnedRecord):
    entry = models.ForeignKey(
        CleanupEntry,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="attachments",
    )
    source = models.ForeignKey(
        RawMessage,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="attachments",
    )
    source_index = models.PositiveIntegerField(null=True, blank=True)
    name = models.CharField(max_length=255)
    storage_path = models.CharField(max_length=500)
    mime_type = models.CharField(max_length=255, default="application/octet-stream")
    byte_size = models.PositiveBigIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["name", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["source", "source_index"],
                name="unique_cleanup_source_attachment",
            ),
            models.CheckConstraint(
                condition=Q(source__isnull=True, source_index__isnull=True)
                | Q(source__isnull=False, source_index__isnull=False),
                name="cleanup_attachment_source_index",
            ),
        ]

    def clean(self):
        super().clean()
        from .storage import media_path

        media_path(self.storage_path)
        if self.entry_id and self.entry.owner_id != self.owner_id:
            raise ValidationError("The attachment entry must have the same owner.")
        if self.source_id and self.source.owner_id != self.owner_id:
            raise ValidationError("The attachment source must have the same owner.")
