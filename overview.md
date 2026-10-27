# Calder Questions – Project Overview

## Goal
Extract a single iMessage thread (one question per day sent to a friend for ~1 year) from an iPhone and turn it into a structured collection of questions + answers, including attached images, video, audio, and links.

Maintain that collection in a private, mobile-friendly web app accessible from a PC or phone anywhere. Use the phone backup to seed the collection, then add questions and answers manually without requiring another phone backup.

## Environment
- **Phone:** iPhone 17, iOS 26.6.2, ~180 GB used (Apple Devices reports ~172 GB "Documents & Data")
- **PC:** Windows only, Python 3.13, Apple Devices app installed
- **Messages in iCloud:** ON but sync **paused** (iCloud full). Leave it as-is so message data stays local on the phone and is included in the backup.

## Key decisions
- **No way to export one thread directly** – iOS doesn't let Windows read Messages directly. The only practical route is a full local backup, then extract the Messages database (`sms.db`) and attachments from it.
- **No macOS VM** – Mac Messages only gets history via iCloud (paused), it would use the disk space the backup needs, and Apple's license doesn't allow it on non-Apple hardware.
- **Free approach chosen:** local backup + custom Python script in this folder.
- **Manager hosting chosen:** Cloudflare for the web app; Supabase for the database, authentication, and private attachment storage. Access from multiple devices anywhere, with forms for manually adding questions and answers.

## Question manager implementation
- Phase A implementation has started: the React/TypeScript/Vite app, email-link sign-in flow, and initial Supabase schema/policies are in place. Hosted account setup and end-to-end access verification remain.
- Recommended frontend: React + TypeScript + Vite, deployed using Cloudflare Workers Static Assets. This replaces the earlier Django/SQLite suggestion; the Python backup extractor remains a separate local tool.
- Supabase Postgres stores questions, individual answer messages, attachment metadata, and original message identifiers for duplicate-safe imports.
- Each question and answer keeps its text, sent timestamp, and created/updated timestamps. A question can have multiple answers or none; attachment-only messages are supported.
- Supabase Auth provides private sign-in with public registration disabled. Database row-level security restricts records to their owner.
- Confirmed sign-in method: email sign-in links. Verify production email delivery and callback behavior before release.
- Attachments live in a private Supabase Storage bucket with owner-scoped access policies, not in the frontend deployment. Use authenticated downloads or short-lived signed URLs.
- Browser code uses only the Supabase publishable key; secret/service-role keys must never be shipped to the browser.
- Initial UI: chronological question list, text search, date and answered/unanswered filters, question detail with answer history, and add/edit forms with uploads.
- Use word-based search across question and answer text. Initialize timezone from the browser, then save it as an account preference across devices.
- Use iMessage-inspired blue questions and gray answers with light and dark app modes.
- Import only the extracted conversation and its available attachments, never the full phone backup or backup password. Preserve source identifiers, report missing attachments, and allow manual pairing corrections.
- Preserve portability through JSON plus original-attachment exports; CSV is a convenience export. Back up database records and attachment files separately and test restoration.
- Before choosing a paid tier, measure extracted attachment size and check current storage, upload-size, bandwidth, and backup limits. Free hosting/database tiers are not a guarantee of free media storage or complete backups.
- Start with free tiers; ask before any paid upgrade or supporting service. Use an existing owned domain; the user will provide its name later.
- Build order: core manual manager and thread view, PNG exporter, historical import, remote deployment and restore testing, then optional conveniences.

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
- Keep backup decryption and extraction local. Review the extracted conversation before uploading it to Supabase.
- Preserve individual messages and their source identifiers while applying the question/answer pairing rule below.
- Report question/answer counts, imported attachments, missing attachments, duplicates, and records needing review; allow manual association corrections.
- Re-running an import must not duplicate existing messages or overwrite manual edits without an explicit resolution.
- Provide a complete downloadable ZIP containing JSON records and original attachments. CSV is a secondary spreadsheet-friendly export, not a complete representation of the library.
- Automate database and attachment backups to a separate destination, and verify restoration before relying on the app as the primary copy.
- Confirmed backup policy: weekly to the user's PC, retaining 8 successful weekly recovery points. Catch up missed runs and report failures; backups require PC availability. Exact folder and encryption/key recovery remain open.
- Deploy with HTTPS and authenticated attachment access; do not expose the Windows PC directly to the internet.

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
4. Deploy to Cloudflare and Supabase; verify owner-only data/media access, desktop and phone workflows, full exports, backups, and restoration.
5. Consider tags, favorites, unanswered reminders, or a calendar view later; these are optional ideas, not initial requirements.

### Decisions still open
- Exact visual details and search language/tokenization; main styling and PNG controls are confirmed above.
- Capacity needs after measuring extracted media and checking current free-tier limits; ask before any paid upgrade.
- Local backup folder, encryption/key recovery, and failure notifications.
- Exact existing domain/subdomain and production email delivery setup.
- Unusual iMessage event handling and large archive export method, based on actual backup data and media size.
- No infrastructure has been provisioned and no application code has been built yet.

See [plan.md](plan.md) for detailed implementation tasks, acceptance checks, and confirmed decisions.

## Backup setup (done 2026-10-27)
- Backup is **encrypted** (password kept by user – needed by the script; don't store it in this repo).
- Apple Devices backup folder is redirected to the external drive:
  - `C:\Users\cole\Apple\MobileSync\Backup` → **junction** → `D:\iPhoneBackup`
  - D: is an external exFAT drive, ~480 GB free. Keep it plugged in during backups.
- Old failed backup (June 2026, 0.2 GB, incomplete) renamed to `C:\Users\cole\Apple\MobileSync\Backup.old` – safe to delete after a successful backup.
- Device backup folder ID seen: `00008150-0019396626F8401C`.
- First full backup started 2026-10-27 ~12:40.

## Thread format
- One question per day sent by the user at ~9 AM.
- **Every message sent by the user is a question.**
- Answer = answers can be all responses from non-user immedialy after, or as a reply to a question much later. A question may have no answer

## Planned script (`export.py`) – not yet built
1. Open the encrypted backup (e.g. `iphone_backup_decrypt` Python lib) with the password.
2. Pull `HomeDomain/Library/SMS/sms.db` and the thread's attachments (`MediaDomain/Library/SMS/Attachments/...`).
3. Find the chat by the friend's phone number/email (`chat`, `handle`, `chat_message_join`, `message`, `attachment` tables).
4. Decode message text – many messages on newer iOS have `text` NULL and the text in a binary `attributedBody` field, which must be decoded.
5. Extract links, and link previews where available.
6. Pair questions → answers as described above.
7. Output:
   - `output/questions.json` and `output/questions.csv` (date, question, answers, links, attachment paths)
   - `output/media/` (attachments renamed by date)
   - Optional `output/index.html` for browsing
8. Re-runnable after future backups: `python export.py --backup <path> --contact <phone/email>`.

## Known caveats
- Older attachments may exist only in iCloud (Optimize Storage) and won't be in the backup; text will still be present.
- The iOS 26 database layout must be confirmed against the real `sms.db` before finalizing the script.

## Next steps
- [ ] Wait for the backup to finish; confirm "Last backup to this computer" shows today and that `Manifest.db` exists in `D:\iPhoneBackup\<device-id>\`.
- [ ] Provide the friend's phone number/email.
- [ ] Build and test `export.py`.
- [ ] Build the question manager according to the implementation milestones above; manual-entry work can proceed while the phone backup runs.
