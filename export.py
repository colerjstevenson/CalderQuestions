from __future__ import annotations

import argparse
import csv
import getpass
import hashlib
import json
import os
import plistlib
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath
from typing import Any

import typedstream
from iphone_backup_decrypt import DomainLike, EncryptedBackup, RelativePath
from typedstream.archiving import GenericArchivedObject, TypedGroup
from typedstream.types.foundation import NSArray, NSDictionary, NSString

from server.library.replies import resolve_replies

APPLE_EPOCH = datetime(2001, 1, 1, tzinfo=timezone.utc)
SMS_ATTACHMENTS_PREFIX = "Library/SMS/Attachments/"
URL_PATTERN = re.compile(r"https?://[^\s<>\"]+", re.IGNORECASE)
ATTRIBUTED_STRING_CLASSES = {b"NSAttributedString", b"NSMutableAttributedString"}


class ExportError(Exception):
    pass


def normalize_contact(value: str) -> str:
    stripped = value.strip()
    if "@" in stripped:
        return stripped.casefold()
    digits = re.sub(r"\D", "", stripped)
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    return digits


def contact_matches(identifier: str, contact: str) -> bool:
    normalized_identifier = normalize_contact(identifier)
    normalized_contact = normalize_contact(contact)
    if not normalized_identifier or not normalized_contact:
        return False
    if "@" in normalized_contact:
        return normalized_identifier == normalized_contact
    if len(normalized_identifier) < 10 or len(normalized_contact) < 10:
        return normalized_identifier == normalized_contact
    return normalized_identifier[-10:] == normalized_contact[-10:]


def apple_timestamp(value: Any) -> str | None:
    if value is None:
        return None
    try:
        timestamp = float(value)
    except (TypeError, ValueError):
        return None
    if timestamp > 10**12:
        timestamp /= 10**9
    elif timestamp > 10**10:
        timestamp /= 10**3
    try:
        return (APPLE_EPOCH + timedelta(seconds=timestamp)).isoformat()
    except OverflowError:
        return None


def _archived_strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for item in value.values() for text in _archived_strings(item)]
    if isinstance(value, (list, tuple)):
        return [text for item in value for text in _archived_strings(item)]
    return []


def _typedstream_string(value: Any, seen: set[int] | None = None) -> str | None:
    if isinstance(value, NSString):
        return value.value or None
    if isinstance(value, str):
        return value or None
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8") or None
        except UnicodeDecodeError:
            return None

    visited = seen if seen is not None else set()
    if id(value) in visited:
        return None
    visited.add(id(value))

    if isinstance(value, GenericArchivedObject):
        children = [value.super_object, *value.contents]
    elif isinstance(value, TypedGroup):
        children = value.values
    elif isinstance(value, NSDictionary):
        children = list(value.contents.values())
    elif isinstance(value, NSArray):
        children = value.elements
    elif isinstance(value, dict):
        children = list(value.values())
    elif isinstance(value, (list, tuple)):
        children = value
    else:
        return None

    for child in children:
        decoded = _typedstream_string(child, visited)
        if decoded is not None:
            return decoded
    return None


def _decode_typedstream(attributed_body: bytes) -> str | None:
    try:
        archived = typedstream.unarchive_from_data(attributed_body)
    except (LookupError, TypeError, ValueError, typedstream.stream.InvalidTypedStreamError):
        return None

    if isinstance(archived, NSString):
        return archived.value or None
    if not isinstance(archived, GenericArchivedObject):
        return None

    archived_class = archived.clazz
    while archived_class is not None:
        if archived_class.name in ATTRIBUTED_STRING_CLASSES:
            return _typedstream_string(archived.contents)
        archived_class = archived_class.superclass
    return None


def decode_message_text(text: Any, attributed_body: Any) -> tuple[str | None, str]:
    if isinstance(text, str) and text:
        return text, "text_column"
    if not isinstance(attributed_body, bytes) or not attributed_body:
        return None, "missing_text"

    try:
        archived = plistlib.loads(attributed_body)
    except (plistlib.InvalidFileException, ValueError, TypeError, OverflowError):
        archived = None

    if isinstance(archived, dict):
        strings = [item.strip() for item in _archived_strings(archived) if item.strip()]
        strings = [
            item
            for item in strings
            if item not in {"NSString", "NSAttributedString", "NSMutableAttributedString"}
        ]
        if len(strings) == 1:
            return strings[0], "attributed_body_plist"

    decoded = _decode_typedstream(attributed_body)
    if decoded is not None:
        return decoded, "attributed_body_typedstream"

    try:
        decoded = attributed_body.decode("utf-8")
    except UnicodeDecodeError:
        decoded = ""
    if decoded and decoded.isprintable():
        return decoded, "attributed_body_utf8"
    return None, "unsupported_attributed_body"


def _table_columns(connection: sqlite3.Connection, table: str) -> set[str]:
    return {row["name"] for row in connection.execute(f'PRAGMA table_info("{table}")')}


def _require_tables(connection: sqlite3.Connection, required: set[str]) -> None:
    available = {
        row["name"]
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    missing = required - available
    if missing:
        table_names = ", ".join(sorted(missing))
        raise ExportError(f"Messages database is missing required tables: {table_names}")


def find_chats(connection: sqlite3.Connection, contact: str) -> list[int]:
    _require_tables(connection, {"chat", "handle", "chat_handle_join"})
    chat_columns = _table_columns(connection, "chat")
    handle_columns = _table_columns(connection, "handle")
    join_columns = _table_columns(connection, "chat_handle_join")
    if not {"handle_id", "chat_id"} <= join_columns or "id" not in handle_columns:
        raise ExportError("Unsupported chat-to-handle schema in Messages database.")

    matching_handle_ids = {
        row["ROWID"]
        for row in connection.execute('SELECT ROWID, id FROM handle')
        if contact_matches(row["id"] or "", contact)
    }
    chat_ids = {
        row["chat_id"]
        for row in connection.execute("SELECT chat_id, handle_id FROM chat_handle_join")
        if row["handle_id"] in matching_handle_ids
    }

    if "chat_identifier" in chat_columns:
        chat_ids.update(
            row["ROWID"]
            for row in connection.execute("SELECT ROWID, chat_identifier FROM chat")
            if contact_matches(row["chat_identifier"] or "", contact)
        )
    return sorted(chat_ids)


def normalize_attachment_path(value: Any) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    path = value.strip().replace("\\", "/")
    marker = path.find(SMS_ATTACHMENTS_PREFIX)
    if marker >= 0:
        path = path[marker:]
    elif path.startswith("~/"):
        path = path[2:]
    pure_path = PurePosixPath(path)
    if (
        not path.startswith(SMS_ATTACHMENTS_PREFIX)
        or any(part in {"", ".", ".."} for part in pure_path.parts)
    ):
        return None
    return pure_path.as_posix()


def _hash_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _safe_output_name(attachment_id: int, relative_path: str) -> str:
    name = PurePosixPath(relative_path).name
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", name).strip("._") or "attachment"
    return f"{attachment_id}_{safe_name}"


def _find_attachment_manifest_domain(
    backup: EncryptedBackup, relative_path: str
) -> str | None:
    with backup.manifest_db_cursor() as cursor:
        domains = [
            row[0]
            for row in cursor.execute(
                "SELECT DISTINCT domain FROM Files WHERE relativePath = ? "
                "AND domain IN ('HomeDomain', 'MediaDomain')",
                (relative_path,),
            )
        ]
    if len(domains) > 1:
        raise ExportError(
            f"Attachment path exists in multiple backup domains: {relative_path}"
        )
    return domains[0] if domains else None


def extract_attachments(
    backup: EncryptedBackup,
    connection: sqlite3.Connection,
    message_ids: set[int],
    media_directory: Path,
) -> tuple[dict[int, list[dict[str, Any]]], list[dict[str, Any]]]:
    tables = {
        row["name"]
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    }
    if not {"attachment", "message_attachment_join"} <= tables:
        return {}, [
            {
                "kind": "attachments_unavailable",
                "reason": "attachment tables are absent from this Messages schema",
            }
        ]

    attachment_columns = _table_columns(connection, "attachment")
    join_columns = _table_columns(connection, "message_attachment_join")
    if not {"attachment_id", "message_id"} <= join_columns or "filename" not in attachment_columns:
        return {}, [
            {
                "kind": "attachments_unavailable",
                "reason": "attachment table layout is unsupported",
            }
        ]

    rows = connection.execute(
        """
        SELECT maj.message_id, a.ROWID AS attachment_id, a.filename
        FROM message_attachment_join AS maj
        JOIN attachment AS a ON a.ROWID = maj.attachment_id
        ORDER BY maj.message_id, a.ROWID
        """
    ).fetchall()
    by_message: dict[int, list[dict[str, Any]]] = {}
    review: list[dict[str, Any]] = []
    seen: set[int] = set()

    for row in rows:
        message_id = row["message_id"]
        attachment_id = row["attachment_id"]
        if message_id not in message_ids or attachment_id in seen:
            continue
        seen.add(attachment_id)
        relative_path = normalize_attachment_path(row["filename"])
        if relative_path is None:
            review.append(
                {
                    "kind": "attachment_path_unsupported",
                    "attachment_id": attachment_id,
                    "message_id": message_id,
                }
            )
            continue

        domain = _find_attachment_manifest_domain(backup, relative_path)
        if domain is None:
            review.append(
                {
                    "kind": "attachment_unavailable",
                    "attachment_id": attachment_id,
                    "message_id": message_id,
                    "source_path": relative_path,
                    "reason": "not present in the local backup",
                }
            )
            continue

        output_name = _safe_output_name(attachment_id, relative_path)
        output_path = media_directory / output_name
        backup.extract_file(
            relative_path=relative_path,
            domain_like=domain,
            output_filename=str(output_path),
        )
        item = {
            "attachment_id": attachment_id,
            "source_path": relative_path,
            "path": f"media/{output_name}",
            "sha256": _hash_file(output_path),
        }
        by_message.setdefault(message_id, []).append(item)

    return by_message, review


def pair_questions(
    messages: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    questions: list[dict[str, Any]] = []
    review: list[dict[str, Any]] = []
    by_id: dict[str, dict[str, Any]] = {}
    replies = resolve_replies(messages)

    for message in messages:
        if message["invalid_direction"]:
            review.append(
                {"kind": "invalid_message_direction", "message_id": message["message_id"]}
            )
            continue
        if message["nonstandard"]:
            review.append(
                {
                    "kind": "nonstandard_message",
                    "message_id": message["message_id"],
                    "message_type": message["message_type"],
                }
            )
            continue
        if message["timestamp"] is None:
            review.append(
                {"kind": "invalid_timestamp", "message_id": message["message_id"]}
            )
        decoded_statuses = {
            "text_column",
            "attributed_body_plist",
            "attributed_body_typedstream",
            "attributed_body_utf8",
        }
        if message["text_status"] not in decoded_statuses:
            review.append(
                {
                    "kind": message["text_status"],
                    "message_id": message["message_id"],
                }
            )

        if message["is_from_me"]:
            question = {
                "question_message_id": message["message_id"],
                "date": message["timestamp"],
                "question": message["text"],
                "question_text_status": message["text_status"],
                "question_links": message["links"],
                "question_attachments": message["attachments"],
                "answers": [],
            }
            questions.append(question)
            by_id[str(message["message_id"])] = question

    for message in messages:
        if message["is_from_me"] or message["invalid_direction"] or message["nonstandard"]:
            continue
        parent_id, reason = replies[str(message["message_id"])]
        if parent_id not in by_id:
            review.append({"kind": reason, "message_id": message["message_id"]})
        else:
            by_id[parent_id]["answers"].append(
                {
                    "message_id": message["message_id"],
                    "date": message["timestamp"],
                    "text": message["text"],
                    "text_status": message["text_status"],
                    "links": message["links"],
                    "attachments": message["attachments"],
                }
            )
    return questions, review


def _read_messages(connection: sqlite3.Connection, chat_id: int) -> list[dict[str, Any]]:
    _require_tables(connection, {"message", "chat_message_join"})
    message_columns = _table_columns(connection, "message")
    join_columns = _table_columns(connection, "chat_message_join")
    if not {"message_id", "chat_id"} <= join_columns:
        raise ExportError("Unsupported chat-to-message schema in Messages database.")
    if not {"date", "is_from_me"} <= message_columns:
        raise ExportError("Messages database is missing date or direction fields.")

    rows = connection.execute(
        """
        SELECT m.ROWID AS source_id, m.*
        FROM message AS m
        JOIN chat_message_join AS cmj ON cmj.message_id = m.ROWID
        WHERE cmj.chat_id = ?
        ORDER BY m.date, m.ROWID
        """,
        (chat_id,),
    ).fetchall()

    messages: list[dict[str, Any]] = []
    for row in rows:
        message = dict(row)
        text, text_status = decode_message_text(
            message.get("text"), message.get("attributedBody")
        )
        message_type = message.get("item_type", message.get("associated_message_type", 0))
        direction = message.get("is_from_me")
        nonstandard = bool(
            message_type
            or message.get("associated_message_guid")
            or message.get("is_deleted")
            or message.get("date_retracted")
            or direction not in (0, 1, False, True)
        )
        timestamp = apple_timestamp(message.get("date"))
        messages.append(
            {
                "message_id": message["source_id"],
                "guid": message.get("guid"),
                "reply_to_guid": message.get("reply_to_guid"),
                "thread_originator_guid": message.get("thread_originator_guid"),
                "thread_originator_part": message.get("thread_originator_part"),
                "timestamp": timestamp,
                "is_from_me": bool(direction),
                "invalid_direction": direction not in (0, 1, False, True),
                "text": text,
                "text_status": text_status,
                "links": URL_PATTERN.findall(text or ""),
                "message_type": message_type,
                "nonstandard": nonstandard,
            }
        )
    return messages


def _write_outputs(
    output_directory: Path,
    questions: list[dict[str, Any]],
    report: dict[str, Any],
) -> None:
    (output_directory / "questions.json").write_text(
        json.dumps(questions, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    with (output_directory / "questions.csv").open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(
            file,
            fieldnames=(
                "question_message_id",
                "date",
                "question",
                "answers",
                "links",
                "attachments",
            ),
        )
        writer.writeheader()
        for question in questions:
            writer.writerow(
                {
                    "question_message_id": question["question_message_id"],
                    "date": question["date"],
                    "question": question["question"],
                    "answers": json.dumps(question["answers"], ensure_ascii=False),
                    "links": json.dumps(
                        question["question_links"]
                        + [
                            link
                            for answer in question["answers"]
                            for link in answer["links"]
                        ],
                        ensure_ascii=False,
                    ),
                    "attachments": json.dumps(
                        question["question_attachments"]
                        + [
                            attachment
                            for answer in question["answers"]
                            for attachment in answer["attachments"]
                        ],
                        ensure_ascii=False,
                    ),
                }
            )
    (output_directory / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def run_export(
    backup_directory: Path,
    contact: str,
    output_directory: Path,
    chat_rowid: int | None,
    passphrase: str,
) -> dict[str, Any]:
    if not (backup_directory / "Manifest.plist").is_file() or not (
        backup_directory / "Manifest.db"
    ).is_file():
        raise ExportError("The selected folder is missing Manifest.plist or Manifest.db.")
    if output_directory.exists():
        raise ExportError(f"Output directory already exists: {output_directory}")
    output_directory.parent.mkdir(parents=True, exist_ok=True)

    working_directory = Path(
        tempfile.mkdtemp(prefix=".calder-extract-", dir=output_directory.parent)
    )
    try:
        sms_database = working_directory / "sms.db"
        media_directory = working_directory / "media"
        media_directory.mkdir()

        backup = EncryptedBackup(
            backup_directory=str(backup_directory),
            passphrase=passphrase,
        )
        backup.test_decryption()
        backup.extract_file(
            relative_path=RelativePath.TEXT_MESSAGES,
            domain_like=DomainLike.HOME_DOMAIN,
            output_filename=str(sms_database),
        )

        connection = sqlite3.connect(sms_database.as_uri() + "?mode=ro", uri=True)
        connection.row_factory = sqlite3.Row
        try:
            candidates = find_chats(connection, contact)
            if chat_rowid is not None:
                if chat_rowid not in candidates:
                    raise ExportError(
                        f"Chat rowid {chat_rowid} does not match the selected contact."
                    )
                selected_chat = chat_rowid
            elif len(candidates) == 1:
                selected_chat = candidates[0]
            elif not candidates:
                raise ExportError("No conversation matched the selected contact.")
            else:
                ids = ", ".join(str(candidate) for candidate in candidates)
                raise ExportError(
                    f"Contact matches multiple conversations (chat rowids: {ids}); "
                    "rerun with --chat-rowid."
                )

            messages = _read_messages(connection, selected_chat)
            message_ids = {message["message_id"] for message in messages}
            attachment_map, attachment_review = extract_attachments(
                backup, connection, message_ids, media_directory
            )
            for message in messages:
                message["attachments"] = attachment_map.get(message["message_id"], [])
            questions, message_review = pair_questions(messages)
            review = message_review + attachment_review
            report = {
                "format_version": 1,
                "pairing_version": 2,
                "source_database_sha256": _hash_file(sms_database),
                "chat_rowid": selected_chat,
                "counts": {
                    "messages": len(messages),
                    "questions": len(questions),
                    "answers": sum(len(question["answers"]) for question in questions),
                    "attachments_extracted": sum(
                        len(items) for items in attachment_map.values()
                    ),
                    "review_items": len(review),
                },
                "review_items": review,
            }
            _write_outputs(working_directory, questions, report)
            (working_directory / "messages.json").write_text(
                json.dumps(messages, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        finally:
            connection.close()

        sms_database.unlink(missing_ok=True)
        working_directory.rename(output_directory)
    finally:
        if working_directory.exists():
            shutil.rmtree(working_directory)

    return report


def _default_output_directory() -> Path:
    data_directory = Path(
        os.environ.get("CALDER_DATA_DIR", str(Path.home() / "CalderQuestionsData"))
    )
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return data_directory / "exports" / f"messages-{stamp}"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Extract one contact's Messages conversation from an encrypted iPhone backup."
    )
    parser.add_argument(
        "--backup",
        required=True,
        type=Path,
        help="Encrypted device backup folder",
    )
    parser.add_argument("--contact", help="Phone number or email; prompted if omitted")
    parser.add_argument(
        "--chat-rowid",
        type=int,
        help="Select a chat if the contact matches several",
    )
    parser.add_argument("--output", type=Path, default=_default_output_directory())
    arguments = parser.parse_args(argv)

    contact = arguments.contact or input("Contact phone number or email: ").strip()
    if not contact:
        parser.error("A contact phone number or email is required.")
    try:
        passphrase = getpass.getpass("Encrypted backup password: ")
    except (EOFError, KeyboardInterrupt):
        print("Password prompt cancelled.", file=sys.stderr)
        return 2
    if not passphrase:
        print("A backup password is required.", file=sys.stderr)
        return 2

    try:
        report = run_export(
            arguments.backup.resolve(),
            contact,
            arguments.output.resolve(),
            arguments.chat_rowid,
            passphrase,
        )
    except (ExportError, FileNotFoundError, ValueError, sqlite3.Error) as error:
        print(f"Extraction failed: {error}", file=sys.stderr)
        return 1

    print(f"Extraction saved to: {arguments.output.resolve()}")
    print(json.dumps(report["counts"], indent=2))
    if report["counts"]["review_items"]:
        print("Some records need review; see report.json.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
