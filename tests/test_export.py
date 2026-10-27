import plistlib
import sqlite3
import unittest

from export import (
    _read_messages,
    apple_timestamp,
    contact_matches,
    decode_message_text,
    normalize_attachment_path,
    normalize_contact,
    pair_questions,
)
from server.library.replies import resolve_replies


class ExportHelpersTests(unittest.TestCase):
    def test_normalizes_phone_numbers_and_emails(self):
        self.assertEqual(normalize_contact("+1 (780) 915-8667"), "7809158667")
        self.assertEqual(normalize_contact("Friend@Example.COM"), "friend@example.com")
        self.assertTrue(contact_matches("+1 780 915 8667", "7809158667"))
        self.assertTrue(contact_matches("friend@example.com", "FRIEND@example.com"))

    def test_apple_timestamp_handles_seconds_and_nanoseconds(self):
        self.assertEqual(apple_timestamp(0), "2001-01-01T00:00:00+00:00")
        self.assertEqual(
            apple_timestamp(700_000_000),
            apple_timestamp(700_000_000_000_000_000),
        )
        self.assertIsNone(apple_timestamp("not a timestamp"))

    def test_decodes_text_column_and_single_string_archive(self):
        self.assertEqual(decode_message_text("Hello", None), ("Hello", "text_column"))
        archive = plistlib.dumps({"text": "Archived message"})
        self.assertEqual(
            decode_message_text(None, archive),
            ("Archived message", "attributed_body_plist"),
        )

    def test_decodes_typedstream_attributed_string(self):
        archive = (
            b"\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84"
            b"\x08NSString\x01\x84\x84\x08NSObject\x00\x85\x84\x01+"
            b"\x0cstring value\x86"
        )
        archive = archive.replace(
            b"\x08NSString",
            bytes([len(b"NSAttributedString")]) + b"NSAttributedString",
            1,
        )
        self.assertEqual(
            decode_message_text(None, archive),
            ("string value", "attributed_body_typedstream"),
        )

    def test_reports_unrecognized_attributed_body(self):
        self.assertEqual(
            decode_message_text(None, b"\x00\x01\xff"),
            (None, "unsupported_attributed_body"),
        )

    def test_normalizes_only_safe_sms_attachment_paths(self):
        self.assertEqual(
            normalize_attachment_path(
                "~/Library/SMS/Attachments/ab/cd/photo.jpg"
            ),
            "Library/SMS/Attachments/ab/cd/photo.jpg",
        )
        self.assertIsNone(normalize_attachment_path("../../private/photo.jpg"))

    def test_pairs_questions_with_explicit_replies(self):
        messages = [
            {
                "message_id": 1,
                "guid": "question-guid",
                "timestamp": "2026-01-01T09:00:00+00:00",
                "is_from_me": True,
                "text": "Question?",
                "text_status": "attributed_body_typedstream",
                "links": [],
                "attachments": [],
                "message_type": 0,
                "nonstandard": False,
                "invalid_direction": False,
            },
            {
                "message_id": 2,
                "thread_originator_guid": "question-guid",
                "timestamp": "2026-01-01T09:05:00+00:00",
                "is_from_me": False,
                "text": "Answer.",
                "text_status": "text_column",
                "links": [],
                "attachments": [],
                "message_type": 0,
                "nonstandard": False,
                "invalid_direction": False,
            },
        ]
        questions, review = pair_questions(messages)
        self.assertEqual(review, [])
        self.assertEqual(questions[0]["question"], "Question?")
        self.assertEqual(questions[0]["answers"][0]["text"], "Answer.")

    def message(self, source_id, mine, **metadata):
        return {
            "message_id": source_id, "guid": f"guid-{source_id}", "is_from_me": mine,
            "timestamp": f"2026-01-01T09:{source_id:02}:00+00:00",
            "text": f"Message {source_id}", "text_status": "text_column",
            "links": [], "attachments": [], "message_type": 0,
            "nonstandard": False, "invalid_direction": False, **metadata,
        }

    def test_out_of_order_replies_and_reply_chains_ignore_latest_question(self):
        messages = [
            self.message(1, True), self.message(2, True),
            self.message(3, False, thread_originator_guid="guid-1"),
            self.message(4, False, thread_originator_guid="guid-3", reply_to_guid="guid-2"),
            self.message(5, False, thread_originator_guid="guid-2"),
        ]
        questions, review = pair_questions(messages)
        self.assertEqual(review, [])
        self.assertEqual([a["message_id"] for a in questions[0]["answers"]], [3, 4])
        self.assertEqual([a["message_id"] for a in questions[1]["answers"]], [5])
        # Resolution is independent of traversal order.
        self.assertEqual(resolve_replies(messages), resolve_replies(list(reversed(messages))))

    def test_unlinked_missing_ambiguous_and_cyclic_replies_stay_unpaired(self):
        messages = [
            self.message(1, True), self.message(2, False, reply_to_guid="guid-1"),
            self.message(3, False, thread_originator_guid="missing"),
            self.message(4, False, thread_originator_guid="guid-5"),
            self.message(5, False, thread_originator_guid="guid-4"),
            self.message(6, True, guid="duplicate"),
            self.message(7, True, guid="duplicate"),
            self.message(8, False, thread_originator_guid="duplicate"),
        ]
        questions, review = pair_questions(messages)
        self.assertTrue(all(not question["answers"] for question in questions))
        self.assertEqual({item["message_id"] for item in review}, {2, 3, 4, 5, 8})

    def test_unknown_sender_and_reactions_are_not_reply_targets(self):
        messages = [
            self.message(1, True, nonstandard=True),
            self.message(2, False, thread_originator_guid="guid-1"),
            self.message(3, True, invalid_direction=True),
            self.message(4, False, thread_originator_guid="guid-3"),
        ]
        questions, _ = pair_questions(messages)
        self.assertEqual(questions, [])
        self.assertTrue(all(target is None for target, _ in resolve_replies(messages).values()))

    def test_database_reader_preserves_reply_columns_and_keeps_replies_standard(self):
        with sqlite3.connect(":memory:") as connection:
            connection.row_factory = sqlite3.Row
            connection.executescript("""
                CREATE TABLE message (
                    date INTEGER, is_from_me INTEGER, text TEXT, guid TEXT,
                    thread_originator_guid TEXT, thread_originator_part TEXT,
                    reply_to_guid TEXT, associated_message_guid TEXT, item_type INTEGER
                );
                CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
                INSERT INTO message VALUES (1, 1, 'Q', 'q-guid', NULL, NULL, NULL, NULL, 0);
                INSERT INTO message VALUES (2, 0, 'A', 'a-guid', 'q-guid', '0:0', NULL, NULL, 0);
                INSERT INTO message VALUES
                    (3, 0, NULL, 'tapback', NULL, NULL, NULL, 'p:0/q-guid', 0);
                INSERT INTO chat_message_join VALUES (10, 1), (10, 2), (10, 3);
            """)
            messages = _read_messages(connection, 10)
        self.assertEqual(messages[1]["thread_originator_guid"], "q-guid")
        self.assertEqual(messages[1]["thread_originator_part"], "0:0")
        self.assertFalse(messages[1]["nonstandard"])
        self.assertTrue(messages[2]["nonstandard"])
        for message in messages:
            message["attachments"] = []
        questions, _ = pair_questions(messages)
        self.assertEqual(questions[0]["answers"][0]["message_id"], 2)


if __name__ == "__main__":
    unittest.main()
