# Calder Questions – Project Overview

## Goal
Extract a single iMessage thread (one question per day sent to a friend for ~1 year) from an iPhone and turn it into a structured collection of questions + answers, including attached images, video, audio, and links.

Maintain that collection in a private, mobile-friendly web app running on the Windows PC, accessible from that PC and a phone on the same trusted Wi-Fi/LAN. The PC must be running and awake; access away from the local network is deferred. Use the phone backup to seed the collection, then add questions and answers manually without requiring another phone backup.

## Environment
- **Phone:** iPhone 17, iOS 26.6.2, ~180 GB used (Apple Devices reports ~172 GB "Documents & Data")
- **PC:** Windows only, Python 3.13, Apple Devices app installed
- **Messages in iCloud:** ON but sync **paused** (iCloud full). Leave it as-is so message data stays local on the phone and is included in the backup.

## Key decisions
- **No way to export one thread directly** – iOS doesn't let Windows read Messages directly. The only practical route is a full local backup, then extract the Messages database (`sms.db`) and attachments from it.
- **No macOS VM** – Mac Messages only gets history via iCloud (paused), it would use the disk space the backup needs, and Apple's license doesn't allow it on non-Apple hardware.
- **Free approach chosen:** local backup + custom Python script in this folder.
- **Manager scope updated:** local-only on the Windows PC, with phone access on the same trusted Wi-Fi/LAN. This supersedes Cloudflare/Supabase hosting and email-link sign-in; no cloud account or public domain is needed.

## Question manager (Phase A foundation implemented)
- Keep React + TypeScript + Vite for the responsive frontend. The local backend is Django on Python 3.13, serving the built frontend and same-origin API through Cheroot with native TLS; the backup extractor remains a separate local tool.
- SQLite on the PC's local disk stores questions, individual answer messages, attachment metadata, and original message identifiers for duplicate-safe imports. Use versioned migrations; do not share the database file over the network.
- Each question and answer keeps its text, sent timestamp, and created/updated timestamps. A question can have multiple answers or none; attachment-only messages are supported.
- Use a private local username/password account with Django sessions, no public registration, and PC-based password recovery without email.
- Authorize every data/media request on the backend, including owner-scoped reads and writes; SQLite has no row-level security.
- Keep original attachments in a private local data directory outside source/frontend assets. Serve them only through authenticated endpoints; reject unsafe paths.
- Keep application secrets, local certificates/keys, backup passwords, and private data out of source control and frontend assets.
- Initial UI: chronological question list, text search, date and answered/unanswered filters, question detail with answer history, and add/edit forms with uploads.
- Use word-based SQLite FTS5 search across question and answer text; verify tokenizer behavior and index synchronization. Initialize timezone from the browser, then save it as a local account preference shared by PC and phone.
- Use iMessage-inspired blue questions and gray answers with light and dark app modes.
- Import only the extracted conversation and its available attachments, never the full phone backup or backup password. Preserve source identifiers, report missing attachments, and allow manual pairing corrections.
- Preserve portability through JSON plus original-attachment exports; CSV is a convenience export. Back up database records and attachment files separately and test restoration.
- Measure extracted attachment size and local free space for live data, temporary imports/exports, and retained backups. Handle insufficient disk space explicitly.
- No paid hosting or services are required; ask before any paid dependency or service. Public domain setup and remote deployment are deferred.
- Use locally trusted HTTPS for PC and iPhone, secure sessions/CSRF protection, explicit allowed hosts/origins, and narrowly scoped private-network Windows Firewall access. Document certificate trust setup; no bypassing warnings, public tunnels, router port forwarding, or LAN-exposed development servers.
- Core library use must work without internet access after installation; bundle assets locally and avoid external analytics/content services.
- Build order: local foundation and private LAN access, core manual manager and thread view, PNG exporter, historical import, local installation and restore testing, then optional conveniences.

### Everyday workflow
- Browse questions chronologically with sent dates and answer previews; search both question and answer text, and filter by date or answered/unanswered status.
- Open a question to see its complete answer history, links, and attachments.
- Add or edit a question using a form with text, date/time sent, attachment uploads, and links in the text or entered separately.
- Add or edit individual answers using the same fields. A question can be saved immediately and answered days later.
- Saving a question or answer only records it in the library; the app does not send iMessages or automatically receive new replies.
- The manually usable app must work independently of backup extraction. Future backup imports are optional, not part of routine entry.

### Data records
| Record | Planned contents |
|---|---|
| Question | Stable ID, owner, text, sent timestamp, created/updated timestamps |
| Answer | Stable ID, owner, related question, text, sent timestamp, created/updated timestamps |
| Attachment | Stable ID, owner, related question or answer, original filename, media type, private storage path, availability |
| Import reference | Source and original message identifier linked to the imported record, with uniqueness enforced to prevent duplicates |

- Store timestamps consistently with timezone awareness and display them in the user's preferred timezone. Sent time is distinct from entry/import time.
- Preserve original attachment files; thumbnails and previews do not replace them.
- Support images, video, audio, documents, and links. Missing backup attachments remain visible as unavailable records rather than silently disappearing.

### Historical import, exports, and recovery
- Keep backup decryption and extraction local. Review the extracted conversation before importing it into the local library.
- Preserve individual messages and their source identifiers while applying the question/answer pairing rule below.
- Report question/answer counts, imported attachments, missing attachments, duplicates, and records needing review; allow manual association corrections.
- Re-running an import must not duplicate existing messages or overwrite manual edits without an explicit resolution.
- Provide a complete downloadable ZIP containing JSON records and original attachments. CSV is a secondary spreadsheet-friendly export, not a complete representation of the library.
- Automate database and attachment backups to a separate destination, and verify restoration before relying on the app as the primary copy.
- Backup policy: weekly, retaining 8 successful weekly recovery points, to a separate destination, preferably an external drive. A second folder on the live disk does not protect against disk failure. Catch up missed runs and report failures, including a disconnected destination; backups require PC availability. Exact destination and encryption/key recovery remain open.
- Use consistent SQLite snapshots and matching attachment copies; do not blindly copy a live database. Verify restoration in an isolated local data directory.
- Serve with locally trusted HTTPS and authenticated attachment access; do not expose the Windows PC to the internet. Document startup, the phone's LAN address, and PC sleep/offline behavior.

### Text-thread scroll view
- A continuous, chronological view of questions and their related answers, styled like a text conversation: outgoing question bubbles on the right, incoming answer bubbles on the left.
- Show each answer message separately in sent order beneath its question. Unanswered questions appear without a fabricated reply.
- Include date separators and sent timestamps, preserve line breaks, and support long messages, links, attachment previews, and explicit missing-attachment indicators.
- Load older/later entries progressively without losing scroll position; do not download all original media just to browse the thread.
- Provide an export action for each question. Reuse the same bubble presentation in the thread, question detail, and export preview.

### PNG image exporter
- Select a question and preview a downloadable PNG styled as text-message bubbles, rather than a screenshot of the application's controls.
- Include the question by default. "Include answers" is on by default when replies exist, adding all related answer messages in order as separate reply bubbles; disable it when none exist.
- Export at 1080 pixels wide with content-driven height. Offer Light, Dark, and Transparent themes independently of the app theme, defaulting to Light; transparent removes the surrounding background, not bubble fills.
- Show sent dates/times by default as small text above bubbles like a text thread, with an option to hide them.
- Render the selected exchange independently of the scroll viewport so off-screen content is included. Wrap long text without truncating it and export at a resolution suitable for sharing.
- Generate images in the browser, without sending conversation content to an external image-generation service. Wait for fonts and any included images to load; report rendering or media failures explicitly.
- Include still images using authenticated access and labeled cards for video, audio, and documents by default; allow attachment inclusion to be turned off.
- For exchanges exceeding browser image-size limits, offer numbered PNG parts rather than silently clipping content.
- Validate downloaded PNGs against the preview, including multiple replies, unanswered questions, long text, Unicode/emoji, and private or unavailable attachments.

### Implementation milestones
1. Build the private manual manager: login, question/answer forms, uploads, browsing, search, filters, and shared text-bubble/thread presentation.
2. Build the PNG preview and download workflow with optional answers and timestamps.
3. Build and test the local backup extractor and duplicate-safe historical import; reconcile import counts and missing-media reports.
4. Install locally on Windows; verify trusted-LAN PC/phone access, owner-only data/media endpoints, internet-disconnected workflows, full exports, backups, and restoration.
5. Consider tags, favorites, unanswered reminders, or a calendar view later; these are optional ideas, not initial requirements.

### Decisions still open
- Exact visual details and search language/tokenization; main styling and PNG controls are confirmed above.
- Capacity needs after measuring extracted media, temporary workspace, and backup space.
- Separate backup destination, encryption/key recovery, and failure notifications.
- Local application server/HTTPS tooling, stable LAN address/hostname, and manual versus Windows startup.
- Unusual iMessage event handling and large archive export method, based on actual backup data and media size.
- Phase A's local foundation is implemented: Django/SQLite migrations, React sign-in/session UX, protected owner-scoped read/media endpoints, and local HTTPS serving. Manual entry remains Phase B. Real-account creation, interactive Windows/iPhone certificate trust, the administrator firewall rule, and phone acceptance checks remain; see [README.md](README.md).

See [plan.md](plan.md) for detailed implementation tasks, acceptance checks, and confirmed decisions.

## Backup setup (done 2026-10-27)
- Backup is **encrypted** (password kept by user – needed by the script; don't store it in this repo).
- Apple Devices backup folder is redirected to the external drive:
  - `C:\Users\cole\Apple\MobileSync\Backup` → **junction** → `D:\iPhoneBackup`
  - D: is an external exFAT drive, ~480 GB free. Keep it plugged in during backups.
- Old failed backup (June 2026, 0.2 GB, incomplete) renamed to `C:\Users\cole\Apple\MobileSync\Backup.old` – safe to delete after a successful backup.
- Device backup folder ID seen: `00008150-0019396626F8401C`.
- First full backup started 2026-10-27 ~12:40.
- Backup status is now `finished`; `Manifest.db`, `Manifest.plist`, `Info.plist`,
  and `Status.plist` are present. Apple reports `IsFullBackup: false`, so the
  snapshot is incremental even though it completed successfully.

## Thread format
- One question per day sent by the user at ~9 AM.
- **Every message sent by the user is a question.**
- Answer = all of the friend's replies after a question, up to the user's next message. A question may have no answer.

## Local extractor (`export.py`)
1. Open the encrypted backup (e.g. `iphone_backup_decrypt` Python lib) with the password.
2. Pull `HomeDomain/Library/SMS/sms.db` and the thread's attachments from the local backup.
3. Find the chat by the friend's phone number/email (`chat`, `handle`, `chat_message_join`, `message`, `attachment` tables).
4. Decode ordinary `text`, plist-backed and typedstream `attributedBody`, and plain UTF-8 bodies; flag unrecognized archive formats for review.
5. Extract URLs. Link-preview metadata is not included in the initial exporter.
6. Pair questions → answers as described above.
7. Output:
   - `questions.json` and `questions.csv` (date, question, answers, links, attachment paths)
   - `media/` (attachments named with stable source IDs and original filenames)
   - Optional `output/index.html` for browsing
8. Re-runnable after future backups: `uv run python export.py --backup <path>`.
   The contact and backup password are prompted locally.

## Known caveats
- Older attachments may exist only in iCloud (Optimize Storage) and won't be in the backup; text will still be present.
- Typedstream `attributedBody` decoding is implemented but must be confirmed against the real iOS 26 `sms.db`; unsupported bodies are explicitly reported.

## Next steps
- [x] Confirm the backup is finished and its manifest files are present.
- [x] Provide the contact identifier for the extractor.
- [ ] Run `export.py` against the real encrypted backup and validate the actual iOS schema.
- [ ] Review unsupported `attributedBody` values and event types in `report.json`; do not treat the export as complete until reviewed.
- [ ] Build the question manager according to the implementation milestones above.
