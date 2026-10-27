"""Reply resolution shared by the local exporter and cleanup importer (no Django)."""

from typing import Any


def resolve_replies(messages: list[dict[str, Any]]) -> dict[str, tuple[str | None, str]]:
    by_id = {str(message["message_id"]): message for message in messages}
    by_guid: dict[str, list[str]] = {}
    for source_id, message in by_id.items():
        guid = message.get("guid")
        if isinstance(guid, str) and guid.strip():
            by_guid.setdefault(guid.strip().casefold(), []).append(source_id)

    results: dict[str, tuple[str | None, str]] = {}
    for source_id, message in by_id.items():
        if message.get("is_from_me") is not False or message.get("invalid_direction"):
            continue
        current = source_id
        seen: set[str] = set()
        while True:
            if current in seen:
                results[source_id] = (None, "Reply cycle")
                break
            seen.add(current)
            node = by_id[current]
            if (node.get("invalid_direction") or node.get("nonstandard")
                    or not isinstance(node.get("is_from_me"), bool)):
                results[source_id] = (None, "Reply target needs review")
                break
            if node.get("is_from_me") is True:
                results[source_id] = (current, "Explicit reply")
                break
            if current in results and current != source_id:
                results[source_id] = results[current]
                break
            # reply_to_guid can encode display ordering, not an inline reply.
            reference = node.get("thread_originator_guid")
            if not isinstance(reference, str) or not reference.strip():
                results[source_id] = (None, "No explicit reply link")
                break
            matches = by_guid.get(reference.strip().casefold(), [])
            if len(matches) != 1:
                results[source_id] = (None, "Reply target missing or ambiguous")
                break
            current = matches[0]
    return results
