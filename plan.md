# Calder Questions - Detailed Implementation Plan

Status: Phase A code is implemented and locally tested. A user-approved cleanup workspace now adds persistent raw-message review, local export imports, editable question/answer groups, merges, answer reassignment, reversible exclusions, manual additions, and daily gap detection (see README). Collection now supports local PNG export of cleaned staging exchanges with an exact-image preview and the Phase D options below. It is staging data, not final-library publication; remaining Phase B/C features, multi-part PNG export, and later recovery/release work are still pending. Real-device trust/LAN and iPhone PNG-download acceptance remain local deployment checks.

Source: [Project overview](overview.md). This document translates the agreed scope into implementation tasks, dependencies, and acceptance criteria. Proposed defaults and decisions requiring confirmation are identified below.

### Cleanup usability and reply pairing update

- Collection and Cleanup have separate navigation; Collection previews existing
  cleaned staging data without publishing it into the final library.
- Cleanup separates your question sources, his answer sources, and unknown senders.
  Question/answer grouping and assignments enforce sender roles on the server.
- Reply-aware exports retain message GUIDs and inline-thread references. Explicit
  links, including answer chains, determine pairing rather than chronological proximity.
  Missing/ambiguous links remain unpaired; consecutive questions remain separate.
- Re-import enriches legacy reply metadata without overwriting cleaned data.
  Existing answer-parent corrections require an explicit preview and selection;
  conflicting combined groups and excluded sources are left for manual review.
- Import/coverage settings and original-message details are collapsible. Editing
  is explicit and unsaved changes block switching away from Cleanup.

## 1. Outcome and scope

Build a private, mobile-friendly question-and-answer library hosted on the user's Windows PC, accessible on that PC and from a phone on the same trusted Wi-Fi/LAN. The PC must be running and awake for phone access; access away from home is not required.

The initial iPhone backup seeds the historical collection. Afterward, the user can manually enter questions, answers, sent dates, links, and attachments without another phone backup.

### Required first-release features

- Private local sign-in; no email service or cloud account required.
- Create and edit questions and individual related answers.
- Preserve sent timestamps independently of entry/update timestamps.
- Support unanswered questions, multiple replies, and attachment-only messages.
- Upload and view private attachments while preserving original files.
- Chronological question list, question detail, search, date filters, and answered/unanswered filters.
- Scrollable text-thread presentation.
- PNG export of a selected question, optionally including its answers.
- Local extraction of the selected iMessage conversation and duplicate-safe import.
- Complete JSON/media export, convenience CSV export, automated backups, and tested restoration.

### Not in the initial scope

- Sending iMessages or automatically receiving new replies.
- Hosting or decrypting the full phone backup in the cloud.
- Public sharing, public registration, or collaborative editing.
- AI-generated images or sending conversation content to an image-generation service.
- Cloud hosting, hosted databases/storage, public domain setup, and remote access outside the local network. Revisit only if needed later.
- Tags, favorites, unanswered reminders, and calendar views; revisit after the core app is working.

## 2. Architecture

| Layer | Planned implementation |
|---|---|
| Frontend | React, TypeScript, Vite; responsive browser application |
| Local server | Django on Python 3.13, serving the built frontend and same-origin API through Cheroot; native local HTTPS for phone access |
| Database | SQLite on the PC's local disk with versioned Django migrations; no shared/network database file |
| Authentication | Django session authentication with one local username/password account; no public registration |
| Media | Original files in a private local data directory, served only through authenticated endpoints |
| Backup extraction | Separate local Python 3.13 tool on Windows |
| Image export | Browser-side rendering of the shared text-bubble presentation |
| Recovery | Weekly consistent database/media backups to a separate destination, preferably an external drive; retain 8 successful weekly recovery points |

### Boundaries

- The browser talks only to the local server. Authenticate and authorize every data/media request on the server; do not rely on the interface to hide private data.
- Never include application secrets, passwords, extracted conversation data, or private media in frontend assets or source control.
- Keep the backend small: database access, authenticated media, import/export, and recovery. No Supabase, Cloudflare, Docker, or cloud account is required.
- Serve the production frontend and API from one origin. Keep development servers loopback-only; do not expose Vite or Django's development server to the LAN.
- Enable LAN access only on the trusted private network with narrowly scoped Windows Firewall rules, explicit allowed hosts/origins, CSRF protection, secure sessions, and locally trusted HTTPS. Never forward a router port, enable a public tunnel, or expose the app to the internet.
- Document certificate trust setup on Windows and iPhone; do not ask users to bypass certificate warnings or silently fall back to HTTP for credentials and private content.
- The Python tool decrypts locally and produces a versioned interchange package. It remains independent of the web interface.
- Import only the reviewed conversation and related files into the local library, not the full backup.
- Normal library use must work without internet access after installation. No external fonts, analytics, or content-processing services; opening a user-entered external link is a separate action.

### Proposed project layout

Keep the structure small; create folders only when their implementation begins.

```text
overview.md
plan.md
src\                      React application
  components\             Shared UI, message bubbles, attachment presentation
  features\               Questions, thread, import, export, authentication
  lib\                    Local API client and shared utilities
server\                   Django application, API, and versioned migrations
export.py                 Local backup extraction entry point
tests\                    Local extractor fixtures/tests where appropriate
```

Use standard scaffolds and dependency lockfiles. Keep frontend tests near their features if that is the chosen runner's convention. Store the live SQLite database and private media outside the source tree and frontend/static directories. Ignore local secrets, certificates/keys, decrypted databases, backup files, output media, and generated packages.

## 3. Data model and invariants

Use stable UUIDs for application records and timezone-aware Django datetimes stored consistently as UTC in SQLite. Generate creation/update timestamps on the server; preserve original sent timestamps.

| Record | Main fields and relationships |
|---|---|
| Question | ID, owner ID, text, sent timestamp, created timestamp, updated timestamp |
| Answer | ID, owner ID, question ID, text, sent timestamp, created timestamp, updated timestamp |
| Attachment | ID, owner ID, question ID or answer ID, original filename, MIME type, byte size, storage path, availability, optional checksum |
| Link | ID, owner ID, question ID or answer ID, URL, optional display label |
| Import reference | Owner ID, source namespace, original message identifier, linked question or answer, source content fingerprint |
| Import run | ID, owner ID, package version/fingerprint, status, counts, review/conflict summary |

### Constraints and access

- An answer belongs to exactly one question.
- Attachments and links belong to exactly one question or answer, not both.
- Enforce parent relationships with database foreign keys/constraints and same-owner checks in shared server-side write paths, including imports; never trust client-supplied owner IDs.
- All user-owned records require owner-scoped server-side reads and writes. Anonymous requests have no private-data access. SQLite has no row-level security, so test these boundaries at API and media endpoints.
- Use unique owner/source/message references to prevent duplicate imports. The source namespace must remain stable across backups of the same conversation.
- Preserve source ordering for messages with identical timestamps; use a stable tie-breaker for manual records.
- Questions and answers may have empty text when they contain attachments or links. Reject genuinely empty completed entries explicitly.
- Model missing historical media as unavailable attachment records, distinct from pending uploads and failed uploads.
- Store relative media paths, not absolute PC paths or browser URLs. Resolve them inside the configured private media root and serve through authenticated endpoints.
- Never reuse user-supplied filenames as storage paths. Use owner-scoped generated paths and retain original filenames as metadata. Reject path traversal and do not expose the media directory as public static files.

### Dates, links, and text

- Store sent times as absolute timestamps; display them in the user's selected timezone.
- Manual date/time inputs must resolve to an explicit timezone. Handle daylight-saving ambiguity rather than silently shifting the time.
- Keep original message text and line breaks. Render it as text, not untrusted HTML.
- Preserve links in text and allow separately entered links. Restrict clickable URLs to supported safe schemes.
- Do not automatically fetch arbitrary link previews in the initial version.

## 4. Phase A - Foundation and private access

Dependencies: none. This phase can proceed while the phone backup runs.

### Tasks

- [x] Confirm the outstanding choices in section 13 when they become implementation blockers.
- [x] Scaffold React/TypeScript/Vite and the proposed Django backend; configure same-origin frontend/API serving and client-side routes.
- [x] Add package scripts for development, production build, type-checking, linting, and focused tests.
- [x] Create SQLite configuration and versioned Django migrations for the data model.
- [ ] Create one local account with a securely hashed password and no public registration; document local password recovery from the PC without email.
- [x] Implement sign-in, session restoration, sign-out, and expired-session handling.
- [x] Configure session/CSRF protection, login throttling, explicit allowed hosts/origins, and authenticated data/media endpoints.
- [x] Set up a Windows-compatible application server and local HTTPS; document certificate installation/trust on Windows and iPhone.
- [ ] Restrict the listening interface and Windows Firewall access to the intended private LAN; no public-network rule, router forwarding, or public tunnel.
- [x] Define typed API request/response shapes and server validation.
- [x] Document configuration with placeholders only, including local data paths and secret/certificate handling.

### Implementation notes (2026-10-27)

- Django 5.2 LTS, SQLite, django-axes database-backed login throttling, and Cheroot with native TLS implement the local backend. The old cloud-specific scaffold/configuration has been retired.
- Versioned migrations cover the six library record types plus local preferences; validated model saves enforce shared ownership, with database constraints for parent selection and duplicate source references.
- The foundation exposes session/login/logout APIs and read-only owner-scoped question/media endpoints. Full editing, uploads, previews, pagination, and search remain Phase B.
- Private data defaults to `%USERPROFILE%\CalderQuestionsData`, outside the repository. This avoids Microsoft Store Python's AppData redirection and keeps Python/Node/PowerShell paths consistent.
- The selected LAN is `192.168.2.18` / `192.168.2.0/24`. The ignored local configuration includes that exact host; checked-in examples remain generic. A certificate covering loopback and this LAN IP has been generated.
- Verified: 20 backend tests and 9 frontend tests, schema migration/checks, real HTTPS sign-in/sign-out with strict CA verification, clean dependency restoration, lint, type-check, production build, and LAN-bound route/session responses from this PC. Generated application/TLS secrets are absent from built frontend assets.
- Setup is not yet complete: no real account/password has been provisioned. The account command prompts privately on the PC. Windows rejected noninteractive certificate installation and denied the unelevated firewall change; neither is counted as successful. Follow [README.md](README.md) interactively, then install/trust only the public CA certificate on the iPhone and verify actual phone access.
- Test listeners are stopped after validation; start the app explicitly using the documented command. No Windows startup task, broad firewall exception, public tunnel, or router forwarding has been added.
- Development HTTPS and the same-origin Vite API proxy were also exercised with strict certificate verification, including a CSRF-validated login request. Both development listeners bind only `127.0.0.1`.

### Acceptance

- [x] A clean install can build and type-check the scaffold.
- The authorized user can sign in and out; an unauthenticated visitor cannot read records or files.
- [x] A second synthetic test user cannot access the first user's records or objects, including by guessed IDs or paths.
- Direct navigation to an application route loads correctly from the local server on PC and phone.
- Both devices trust local HTTPS without warnings; requests with unapproved hosts/origins and invalid CSRF tokens are rejected where applicable.
- Core library use works with internet access disconnected but the local network available; the service is not reachable through unintended interfaces/firewall scopes.
- [x] No private credentials or data are present in compiled frontend assets.

## 5. Phase B - Manual library and attachments

Dependencies: Phase A.

### Tasks

- [ ] Build chronological question list and question detail pages with loading, empty, and error states.
- [ ] Add question and answer forms with text, sent date/time, links, and multiple file selection.
- [ ] Support editing existing records and manually correcting an answer's question association.
- [ ] Allow questions to be saved without answers and answers to be added later.
- [ ] Implement private uploads with progress, explicit errors, and safe retry behavior.
- [ ] Preserve original files and display image previews, supported audio/video playback, and document download links.
- [ ] Show unavailable historical attachments explicitly. Offer downloads when the browser cannot preview an original format.
- [ ] Make upload state durable enough to distinguish completed, pending, and failed attachments.
- [ ] Because database writes and filesystem changes are not one transaction, define a recoverable staging/finalization sequence and targeted cleanup for incomplete uploads; never report an incomplete operation as fully successful.
- [ ] Add word-based SQLite FTS5 search across question and answer text, returning matching questions without duplicates. Verify FTS5 availability and language/tokenization behavior; keep the index synchronized on writes/imports and do not promise partial-word matching.
- [ ] Initialize timezone from the browser, then save it in a local owner-scoped preference shared by PC and phone with a way to change it.
- [ ] Add date and answered/unanswered filters that compose with search.
- [ ] Use stable paginated ordering; index owner IDs, parent relationships, sent times, and the chosen search query.
- [ ] Prevent accidental double submission; retain unsaved form input on recoverable failures.

### Acceptance

- Create, reload, and edit a question with no answer, one answer, and several answers.
- Each answer retains its own sent timestamp and attachments.
- Attachment-only entries work; truly empty entries receive a visible validation error.
- A failed upload is visible and retryable without duplicating successful files or losing entered text.
- Search finds terms appearing only in answers. Date and status filters return the expected records together.
- Unsupported preview formats still download as their original files.
- Forms are usable on a phone and with a keyboard.

## 6. Phase C - Text-thread view

Dependencies: Phase B.

### Tasks

- [ ] Extract a shared message-bubble component used by detail pages, thread view, and PNG export.
- [ ] Use iMessage-inspired blue question bubbles and gray answer bubbles, with light and dark application modes.
- [ ] Display question groups oldest to newest, with right-aligned outgoing questions and left-aligned incoming answers.
- [ ] Within each group, display individual answers in sent order with stable tie-breaking.
- [ ] Include date separators, timestamps, line breaks, links, and attachment presentation.
- [ ] Leave unanswered questions without fabricated response bubbles.
- [ ] Load additional question groups progressively; preserve the visible scroll anchor when adding content.
- [ ] Reserve media dimensions where known and lazy-load previews to reduce scroll jumps and unnecessary downloads.
- [ ] Provide a question-level action to open detail or export the exchange.
- [ ] Make long URLs, long messages, and large media fit a narrow phone screen.

### Acceptance

- Fixture data covering at least a year of daily questions can be browsed without downloading every original attachment.
- Page boundaries neither duplicate nor omit question groups.
- Loading preceding groups does not move the reader away from the currently viewed message.
- Questions and all related answers use the same presentation as the detail view.
- Equal timestamps, unanswered questions, and multiple replies display deterministically.

## 7. Phase D - PNG image exporter

Dependencies: shared bubble presentation from Phase C. Implemented early against
cleaned Collection data; the extracted `MessageBubbles` presentation can be reused
by the future library detail/thread pages without waiting for publication.

### Tasks

- [x] Add an export dialog for a selected question with a dedicated preview.
- [x] Include the question by default; enable "Include answers" by default when replies exist, including all related answers in order. Disable it when none exist.
- [x] Export at 1080 pixels wide with content-driven height.
- [x] Show sent dates/times by default as small text above bubbles like a text thread; allow hiding them.
- [x] Offer Light, Dark, and Transparent PNG themes independently of the app theme, defaulting to Light. Transparent removes the surrounding background, not bubble fills.
- [x] Include images and labeled cards for other attachment types by default; allow attachment inclusion to be turned off.
- [x] Render an independent exchange, not a screenshot of the currently visible thread or application controls.
- [x] Select and test a browser-side PNG rendering library against the actual bubble layout before committing to it.
- [x] Wait for fonts and included images to finish loading; resolve private images to renderable authenticated resources.
- [x] Keep original media private; do not send content to third-party rendering services.
- [x] Render still images when included; represent audio, video, and documents with clearly labeled static elements.
- [x] Handle unavailable media and rendering failures visibly; never silently omit requested content.
- [ ] Detect export size limits before allocation. Split oversized exchanges into numbered PNG parts with no lost text; split an individual oversized bubble if necessary.
- [x] Generate useful filenames and release temporary object URLs/resources after use.

The current implementation detects exchanges taller than 12,000 pixels before
canvas allocation and reports an actionable error. Multi-part splitting remains
pending. Desktop browser validation confirms actual PNG headers, 1080px width,
transparent/opaque background pixels, private-image pixels, and narrow-screen
dialog layout. Real-iPhone rendering and download behavior remain unverified.

### Acceptance

- Downloaded files are valid PNGs with the agreed pixel dimensions, not merely correctly named downloads.
- Question-only export contains no answer text. Enabled answer export includes every related answer in order.
- Exported text and media match the preview, including content outside the scroll viewport.
- Test short/long text, line breaks, long URLs, Unicode/emoji, multiple answers, attachment-only messages, and missing private media.
- No clipping occurs at ordinary sizes. Oversized content produces complete numbered parts or an actionable error, not a partial success.
- Verify downloads in desktop and phone browsers before accepting the feature.

## 8. Phase E - Local backup extraction

Dependencies: completed phone backup and the friend's phone number/email. Can be developed separately from the web app.

### Backup prerequisites

- [ ] Keep the external drive attached and leave the in-progress backup undisturbed.
- [ ] Confirm Apple Devices reports a completed backup dated today, and verify the expected manifest files under `D:\iPhoneBackup\<device-id>\`.
- [ ] Preserve the encrypted backup unchanged. Do not delete the old failed backup until successful extraction has been verified.
- [ ] Collect the contact identifier locally and prompt for the backup password without echoing or persisting it.

The current junction, device identifier, and backup context remain documented in [overview.md](overview.md).

### Extractor tasks

- [ ] Evaluate an encrypted-backup library for Python 3.13 compatibility against this backup before relying on it.
- [ ] Open the backup read-only and extract the Messages database and selected conversation's attachments to a separate local output location.
- [ ] Inspect the actual iOS database schema; do not assume older layouts or encoded text formats.
- [ ] Find the intended chat using contact identifiers and joins; require explicit selection if multiple conversations match.
- [ ] Decode ordinary text and `attributedBody`, keeping unsupported cases in an explicit review report rather than silently inventing or dropping text.
- [ ] Normalize Apple timestamps correctly and preserve source IDs, ordering, direction, and original filenames.
- [ ] Treat every user-sent message as a question; attach the friend's subsequent replies until the next user-sent message.
- [ ] Flag replies before the first question and unsupported event/message types for review.
- [ ] Inspect edits, reactions, unsent messages, and non-message events in the real data; define documented handling rather than treating every database row as a new answer.
- [ ] Extract links and available link-preview metadata without fetching external sites.
- [ ] Detect missing cloud-only media and record unavailable attachment metadata.
- [ ] Avoid filename collisions using stable identifiers in date-based media names.
- [ ] Write `questions.json`, convenience `questions.csv`, a media directory, and a machine-readable extraction report. Optional local HTML browsing is secondary.
- [ ] Include package/schema version, record IDs, media references, counts, and checksums needed to validate import.
- [ ] Document CLI usage and actionable failures; remove only known temporary decrypted files after their use.

### Acceptance

- Wrong passwords, incomplete backups, ambiguous contacts, and unsupported schema/decoding cases fail explicitly without altering the backup.
- Check a sample of questions, multi-message answers, timestamps, emoji, links, and attachments against the phone.
- Reconcile raw conversation counts with exported messages and explicitly categorized exclusions/review items.
- Missing attachments do not prevent text extraction and are reported accurately.
- Repeating extraction produces stable source references without media filename collisions.

## 9. Phase F - Historical import

Dependencies: Phase B and a validated Phase E package.

### Tasks

- [ ] Validate package version, record shapes, timestamps, safe relative media paths, file sizes, and available checksums before importing.
- [ ] Provide a review/dry-run summary with new, duplicate, changed, missing-media, and invalid records.
- [ ] Ask for explicit confirmation before importing the reviewed conversation into the local library.
- [ ] Import under the signed-in owner's identity using the same access boundaries as manual entry.
- [ ] Upload media in bounded batches with visible progress and retryable failures.
- [ ] Persist source references atomically with the associated message records to enforce duplicate prevention.
- [ ] Make interrupted imports resumable; retrying must also repair pending media rather than skipping it because its message already exists.
- [ ] Detect changed source records using source fingerprints and distinguish them from manual edits.
- [ ] Surface conflicts for explicit resolution; never silently replace manual content or corrected associations.
- [ ] Produce a final report with counts and links to records needing review.

### Acceptance

- Import a small synthetic package before any real conversation.
- Importing the same package twice creates no duplicate questions, answers, or media files.
- Interrupt and resume an import; the final result matches a completed uninterrupted import.
- Manual edits survive re-import unless the user explicitly resolves a conflict by replacing them.
- Owner-mismatched references and unsafe media paths are rejected.
- Imported counts reconcile with the extraction report and the thread displays the expected pairings.

## 10. Phase G - Portable export and recovery

Dependencies: Phase B for records; Phase F for testing imported records as well.

### Tasks

- [ ] Define a versioned JSON/media format that supports both complete export and restoration/import.
- [ ] Export all records, relationships, sent timestamps, source references, availability metadata, and original media in a ZIP.
- [ ] Include a manifest with counts and media checksums; never label a partial download as a complete archive.
- [ ] Add CSV export with documented flattening of multiple answers and attachments, correct quoting, and spreadsheet formula-injection protection.
- [ ] Generate full archives using the local backend or a local CLI with bounded-memory streaming; avoid loading the entire archive into browser memory.
- [ ] Configure weekly backups to a separate destination, preferably an external drive, retaining 8 successful weekly recovery points. Confirm the exact destination and encryption/key-recovery controls before configuring the job. A second folder on the live database's disk is not protection against disk failure.
- [ ] Use Windows scheduling with catch-up after missed runs. Report last success and failed/missed runs; backups depend on PC availability.
- [ ] Avoid duplicating unchanged media where practical; never prune files referenced by retained recovery points or prune good backups after failed runs.
- [ ] Automate consistent SQLite snapshots using its backup API or a coordinated write pause, plus matching attachment copies; do not blindly copy a live database file. Account for files added or changed during backup.
- [ ] Record backup results and surface failures through the chosen operational notification method.
- [ ] Test restoration into an isolated local data directory, including authentication/access setup, schema, relationships, preferences, and private media. Rebuild derived search indexes and document recreation of local configuration/certificates.

### Acceptance

- A complete export restores the same record counts, relationships, timestamps, and attachment checksums in an isolated environment.
- Missing historical attachments remain marked missing, not mistaken for failed backups.
- A simulated failed media download prevents a false "complete export" result.
- At least one scheduled backup and one full restore have succeeded before this app becomes the primary copy.
- The encrypted phone backup is retained until historical extraction/import verification is complete.

## 11. Phase H - Local installation and release

Dependencies: Phases A-G for the complete first release. Local previews may happen earlier with synthetic data.

### Tasks

- [ ] Measure extracted media, largest files, and free space for the live library, temporary imports/exports, and retained backups. Handle insufficient space explicitly.
- [ ] Install the built frontend and local backend on Windows; apply reviewed SQLite migrations and configure private data paths.
- [ ] Provide simple start/stop instructions and an explicit choice of manual startup or Windows startup task; document sleep/offline behavior and where local logs are stored.
- [ ] Establish a stable LAN address or hostname and document the phone's local HTTPS URL; no public domain or email provider is required.
- [ ] Verify certificate trust on both devices, private-network firewall scope, allowed hosts/origins, session/CSRF settings, authenticated media, and secret handling.
- [ ] Keep private responses out of shared caches and private content/credentials out of logs.
- [ ] Run installed-app smoke tests with synthetic data before full historical import.
- [ ] Test on Windows desktop and the user's iPhone browser, including PNG download behavior.
- [ ] Document installation, local startup, LAN access, schema updates, import, export, backup restoration, and operational failures.
- [ ] Preserve a known-good application version and take a backup before risky data migrations; prefer additive migrations and an explicit recovery procedure.

### Release gate

Do not call the first release complete until:

- [ ] Manual entry, editing, search, filters, and thread browsing work on PC and phone on the same trusted LAN without internet access.
- [ ] PNG exports match their previews and do not silently omit content.
- [ ] Historical import has been reconciled and can be safely rerun.
- [ ] Unauthorized database and media access tests pass.
- [ ] Production build, type-check, lint, and relevant automated tests pass.
- [ ] Complete export, automated backup, and isolated restoration have been verified.
- [ ] No secrets, backup files, decrypted conversation data, or private attachments are committed or exposed as static assets; no internet-facing deployment exists.

## 12. Validation strategy

Use synthetic fixtures for automated tests; do not commit real conversations or attachments.

| Area | Required coverage |
|---|---|
| Dates and ordering | Timezones, daylight-saving boundaries, equal timestamps, stable page cursors |
| Record rules | No answer, many answers, attachment-only entries, invalid empty entries, same-owner relationships |
| Access control | Anonymous denial, second-user isolation, guessed record/media identifiers, CSRF, traversal, allowed hosts/origins, LAN firewall scope |
| Local operation | PC/phone HTTPS trust, internet-disconnected use, startup/shutdown, sleep/unavailable host, insufficient disk space |
| Search | Matches in answers, duplicate suppression, composed filters, date boundaries |
| Uploads | Interrupted transfer, retry, unavailable media, orphan reconciliation |
| Thread | Long messages, narrow screens, pagination boundaries, scroll anchoring |
| PNG | Actual dimensions, answer toggle, emoji/fonts, private images, oversized exchange splitting |
| Extraction | Schema fixtures, text decoding, Apple timestamps, pairing, missing media, explicit unsupported cases |
| Import | Duplicate packages, interruptions, changed source, manual edits, invalid paths |
| Recovery | Manifest/count comparison, media checksums, complete isolated restore |

Choose lightweight test tooling during scaffolding: unit tests for pure logic and components, SQLite/backend integration tests for ownership and media access, and browser tests for critical flows. Validate final PNG files visually as well as programmatically; a successful download alone is insufficient.

Run focused checks during each phase, then the complete release gate. Documentation-only changes do not require application builds.

## 13. Decisions and implementation checkpoints

### Confirmed choices (2026-10-27)

| Area | Decision |
|---|---|
| Access scope | Local Windows PC and phone on the same trusted Wi-Fi/LAN; PC must be running; no remote hosting |
| Sign-in | Private local username/password account; no email sign-in or public registration |
| App appearance | iMessage-inspired blue questions and gray answers; light and dark modes |
| Search | Word-based search across question and answer text |
| Timezone | Initialize from browser, then save as local account preference shared by PC and phone |
| Website address | Local HTTPS address/hostname; public domain setup deferred |
| PNG size | 1080 pixels wide, content-driven height |
| PNG themes | Light, Dark, and Transparent options; default Light |
| PNG answers | Included by default when present; optional toggle |
| PNG timestamps | On by default, small text above bubbles like a text thread; optional toggle |
| PNG attachments | Images and labeled cards included by default; optional toggle |
| Backups | Weekly, keep 8 successful weekly recovery points; choose a separate destination, preferably an external drive |
| Spending | No paid hosting/services required; ask before any paid dependency or service |

This local-only scope supersedes the earlier Cloudflare/Supabase hosting and email-link sign-in decisions. React/TypeScript/Vite remains the frontend; Django/SQLite is now implemented for Phase A. Future remote access would require a separate deployment and security decision, not simply opening a router port.

### Remaining implementation checkpoints

These details are deferred until the relevant phase:

| Decision | Needed by | Proposed direction |
|---|---|---|
| Local serving and HTTPS setup | Phase A | Cheroot/native TLS and local certificate command implemented; finish interactive Windows trust, administrator firewall rule, and iPhone trust checks |
| Exact visual details | Phases B-D | Validate confirmed themes and controls, especially transparent PNG readability |
| Search language/tokenization | Phase B | Verify word-based behavior with representative questions |
| Handling unusual iMessage events | Phase E | Decide from actual schema/data and report unsupported cases |
| Local storage capacity | Before real import | Measure live media, staging/export space, and backup destination capacity |
| Backup destination and protection | Phase G | Confirm separate destination, encryption/key recovery, and failure notifications; schedule and retention are chosen |
| Large full-archive export method | Phase G | Stream from local backend or CLI; verify bounded memory and complete archives |
| Stable LAN address and startup | Phase H | Choose local address/hostname and manual versus Windows startup; document PC availability |

## 14. Immediate next actions

1. Keep the current phone backup running; no app-planning task requires changing it.
2. Finish Phase A setup in [README.md](README.md): create the real local account, approve certificate trust, add the narrowly scoped firewall rule as administrator, and verify iPhone access.
3. Begin Phase B manual entry only after Phase A's acceptance checks pass; do not depend on historical data for initial development.
4. Once the backup finishes, verify it and inspect the real Messages schema locally.
5. Follow the phases above, recording completion only after their acceptance checks pass.
