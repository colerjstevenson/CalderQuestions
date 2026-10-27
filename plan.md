# Calder Questions - Detailed Implementation Plan

Status: Phase A implementation started. Frontend scaffold, local auth flow, and initial Supabase migration are in place; hosted Supabase setup and acceptance verification remain.

Source: [Project overview](overview.md). This document translates the agreed scope into implementation tasks, dependencies, and acceptance criteria. Proposed defaults and decisions requiring confirmation are identified below.

## 1. Outcome and scope

Build a private, mobile-friendly question-and-answer library accessible from a Windows PC or phone anywhere.

The initial iPhone backup seeds the historical collection. Afterward, the user can manually enter questions, answers, sent dates, links, and attachments without another phone backup.

### Required first-release features

- Private sign-in.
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
- Tags, favorites, unanswered reminders, and calendar views; revisit after the core app is working.

## 2. Architecture

| Layer | Planned implementation |
|---|---|
| Frontend | React, TypeScript, Vite; responsive browser application |
| Hosting | Cloudflare Workers Static Assets with HTTPS |
| Database | Supabase Postgres with versioned SQL migrations |
| Authentication | Supabase Auth email sign-in links; one private account initially, public registration disabled |
| Media | Private Supabase Storage bucket with owner-scoped policies |
| Backup extraction | Separate local Python 3.13 tool on Windows |
| Image export | Browser-side rendering of the shared text-bubble presentation |
| Recovery | Weekly database and object backups to the user's PC; retain 8 successful weekly recovery points |

### Boundaries

- The authenticated browser uses Supabase's publishable key and user session. Database and storage policies enforce access even if someone bypasses the interface.
- Never include a Supabase secret/service-role key, backup password, extracted conversation, or private media in frontend assets or source control.
- Do not add a custom API simply to proxy normal Supabase operations. Introduce server-side code only for a demonstrated requirement, such as a large streaming export that cannot run reliably in the browser or a local export tool.
- The Python tool decrypts locally and produces a versioned interchange package. It remains independent of the web interface.
- Upload only the reviewed conversation and related files, not the full backup.
- Do not expose the Windows PC to the internet.

### Proposed project layout

Keep the structure small; create folders only when their implementation begins.

```text
overview.md
plan.md
src\                      React application
  components\             Shared UI, message bubbles, attachment presentation
  features\               Questions, thread, import, export, authentication
  lib\                    Supabase client and shared utilities
supabase\
  migrations\             Schema, constraints, functions, and access policies
export.py                 Local backup extraction entry point
tests\                    Local extractor fixtures/tests where appropriate
```

Use the standard scaffold and package-manager lockfile. Keep frontend tests near their features if that is the chosen runner's convention. Ignore local secrets, decrypted databases, backup files, output media, and generated packages.

## 3. Data model and invariants

Use stable UUIDs for application records and timezone-aware Postgres timestamps. Generate creation/update timestamps consistently in the database; preserve original sent timestamps.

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
- Enforce same-owner relationships in database constraints/policies, not just form validation.
- All user-owned tables require owner-scoped SELECT, INSERT, UPDATE, and DELETE policies. Anonymous requests have no private-data access.
- Use unique owner/source/message references to prevent duplicate imports. The source namespace must remain stable across backups of the same conversation.
- Preserve source ordering for messages with identical timestamps; use a stable tie-breaker for manual records.
- Questions and answers may have empty text when they contain attachments or links. Reject genuinely empty completed entries explicitly.
- Model missing historical media as unavailable attachment records, distinct from pending uploads and failed uploads.
- Store object paths, not expiring signed URLs. Generate authenticated access or short-lived signed URLs when needed.
- Never reuse user-supplied filenames as storage paths. Use owner-scoped generated paths and retain original filenames as metadata.

### Dates, links, and text

- Store sent times as absolute timestamps; display them in the user's selected timezone.
- Manual date/time inputs must resolve to an explicit timezone. Handle daylight-saving ambiguity rather than silently shifting the time.
- Keep original message text and line breaks. Render it as text, not untrusted HTML.
- Preserve links in text and allow separately entered links. Restrict clickable URLs to supported safe schemes.
- Do not automatically fetch arbitrary link previews in the initial version.

## 4. Phase A - Foundation and private access

Dependencies: none. This phase can proceed while the phone backup runs.

### Tasks

- [ ] Confirm the outstanding choices in section 13 when they become implementation blockers.
- [x] Scaffold React/TypeScript/Vite and configure Cloudflare static assets and client-side routes.
- [x] Add package scripts for development, production build, type-checking, linting, and focused tests.
- [x] Create Supabase configuration and a versioned initial migration for the data model.
- [ ] Provision the private user account and disable public registration. Use email sign-in links, not a password form.
- [ ] Verify production email delivery, resend behavior, expiration, and mobile/desktop callbacks; obtain approval before any paid email service.
- [x] Implement sign-in links, session restoration, sign-out, and expired-link handling.
- [ ] Configure production/local authentication redirect URLs.
- [ ] Implement and test database and storage access policies.
- [ ] Generate TypeScript database types from the schema.
- [x] Add environment-variable documentation with placeholders only.

### Acceptance

- A clean install can build and type-check the scaffold.
- The authorized user can sign in and out; an unauthenticated visitor cannot read records or files.
- A second synthetic test user cannot access the first user's records or objects, including by guessed IDs or paths.
- Direct navigation to an application route loads correctly on Cloudflare.
- No private credentials or data are present in compiled frontend assets.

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
- [ ] Because database writes and object uploads are not one transaction, define a recoverable sequence and targeted cleanup for incomplete uploads; never report an incomplete operation as fully successful.
- [ ] Add word-based Postgres full-text search across question and answer text, returning matching questions without duplicates. Verify language/tokenization behavior; do not promise partial-word matching.
- [ ] Initialize timezone from the browser, then save it in an owner-scoped account preference shared across devices with a way to change it.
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

Dependencies: shared bubble presentation from Phase C.

### Tasks

- [ ] Add an export dialog for a selected question with a dedicated preview.
- [ ] Include the question by default; enable "Include answers" by default when replies exist, including all related answers in order. Disable it when none exist.
- [ ] Export at 1080 pixels wide with content-driven height.
- [ ] Show sent dates/times by default as small text above bubbles like a text thread; allow hiding them.
- [ ] Offer Light, Dark, and Transparent PNG themes independently of the app theme, defaulting to Light. Transparent removes the surrounding background, not bubble fills.
- [ ] Include images and labeled cards for other attachment types by default; allow attachment inclusion to be turned off.
- [ ] Render an independent exchange, not a screenshot of the currently visible thread or application controls.
- [ ] Select and test a browser-side PNG rendering library against the actual bubble layout before committing to it.
- [ ] Wait for fonts and included images to finish loading; resolve private images to renderable authenticated resources.
- [ ] Keep original media private; do not send content to third-party rendering services.
- [ ] Render still images when included; represent audio, video, and documents with clearly labeled static elements.
- [ ] Handle unavailable media and rendering failures visibly; never silently omit requested content.
- [ ] Detect export size limits before allocation. Split oversized exchanges into numbered PNG parts with no lost text; split an individual oversized bubble if necessary.
- [ ] Generate useful filenames and release temporary object URLs/resources after use.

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

- [ ] Validate package version, record shapes, timestamps, safe relative media paths, file sizes, and available checksums before uploading.
- [ ] Provide a review/dry-run summary with new, duplicate, changed, missing-media, and invalid records.
- [ ] Ask for explicit confirmation before uploading the reviewed conversation.
- [ ] Import under the signed-in owner's identity using the same access boundaries as manual entry.
- [ ] Upload media in bounded batches with visible progress and retryable failures.
- [ ] Persist source references atomically with the associated message records to enforce duplicate prevention.
- [ ] Make interrupted imports resumable; retrying must also repair pending media rather than skipping it because its message already exists.
- [ ] Detect changed source records using source fingerprints and distinguish them from manual edits.
- [ ] Surface conflicts for explicit resolution; never silently replace manual content or corrected associations.
- [ ] Produce a final report with counts and links to records needing review.

### Acceptance

- Import a small synthetic package before any real conversation.
- Importing the same package twice creates no duplicate questions, answers, or objects.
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
- [ ] Measure media size before choosing archive generation. Avoid loading the entire archive into browser memory.
- [ ] For collections too large for reliable browser export, provide a local authenticated streaming export tool, or a narrowly scoped server-side implementation if necessary.
- [ ] Configure weekly backups to the user's PC, retaining 8 successful weekly recovery points. Confirm the exact local folder and encryption/key-recovery controls before configuring the job.
- [ ] Use Windows scheduling with catch-up after missed runs. Report last success and failed/missed runs; backups depend on PC availability.
- [ ] Avoid duplicating unchanged media where practical; never prune objects referenced by retained recovery points or prune good backups after failed runs.
- [ ] Automate consistent database snapshots and attachment copies; account for files added or changed during backup.
- [ ] Record backup results and surface failures through the chosen operational notification method.
- [ ] Test restoration into an isolated environment, including authentication/access setup, schema, relationships, and private storage objects.

### Acceptance

- A complete export restores the same record counts, relationships, timestamps, and attachment checksums in an isolated environment.
- Missing historical attachments remain marked missing, not mistaken for failed backups.
- A simulated failed media download prevents a false "complete export" result.
- At least one scheduled backup and one full restore have succeeded before this app becomes the primary copy.
- The encrypted phone backup is retained until historical extraction/import verification is complete.

## 11. Phase H - Production deployment and release

Dependencies: Phases A-G for the complete first release. Preview deployments may happen earlier with synthetic data.

### Tasks

- [ ] Measure extracted media bytes, largest files, and expected usage against current Supabase storage, upload, bandwidth, and backup limits.
- [ ] Start with free tiers and check limits before uploading real media; obtain explicit approval before any paid upgrade or supporting service.
- [ ] Deploy the frontend to Cloudflare and apply reviewed Supabase migrations.
- [ ] Obtain the user's existing domain/subdomain and configure HTTPS and production auth redirects. Use a Cloudflare-provided address for previews if needed.
- [ ] Verify private bucket configuration, database policies, allowed origins where applicable, and secret handling.
- [ ] Ensure private content and signed URLs are not stored in public caches or analytics/error logs.
- [ ] Run production smoke tests with a small dataset before full historical import.
- [ ] Test on Windows desktop and the user's iPhone browser, including PNG download behavior.
- [ ] Document local setup, schema updates, deployment, import, export, backup restoration, and operational failures.
- [ ] Preserve a known-good application deployment and take a backup before risky data migrations; prefer additive migrations and an explicit recovery procedure.

### Release gate

Do not call the first release complete until:

- [ ] Manual entry, editing, search, filters, and thread browsing work on PC and phone.
- [ ] PNG exports match their previews and do not silently omit content.
- [ ] Historical import has been reconciled and can be safely rerun.
- [ ] Unauthorized database and media access tests pass.
- [ ] Production build, type-check, lint, and relevant automated tests pass.
- [ ] Complete export, automated backup, and isolated restoration have been verified.
- [ ] No secrets, backup files, decrypted conversation data, or private attachments are committed or publicly deployed.

## 12. Validation strategy

Use synthetic fixtures for automated tests; do not commit real conversations or attachments.

| Area | Required coverage |
|---|---|
| Dates and ordering | Timezones, daylight-saving boundaries, equal timestamps, stable page cursors |
| Record rules | No answer, many answers, attachment-only entries, invalid empty entries, same-owner relationships |
| Access control | Anonymous denial, second-user isolation, guessed record/object identifiers |
| Search | Matches in answers, duplicate suppression, composed filters, date boundaries |
| Uploads | Interrupted transfer, retry, unavailable media, orphan reconciliation |
| Thread | Long messages, narrow screens, pagination boundaries, scroll anchoring |
| PNG | Actual dimensions, answer toggle, emoji/fonts, private images, oversized exchange splitting |
| Extraction | Schema fixtures, text decoding, Apple timestamps, pairing, missing media, explicit unsupported cases |
| Import | Duplicate packages, interruptions, changed source, manual edits, invalid paths |
| Recovery | Manifest/count comparison, media checksums, complete isolated restore |

Choose lightweight test tooling during scaffolding: unit tests for pure logic and components, real database/storage policy integration tests, and browser tests for critical flows. Validate final PNG files visually as well as programmatically; a successful download alone is insufficient.

Run focused checks during each phase, then the complete release gate. Documentation-only changes do not require application builds.

## 13. Decisions and implementation checkpoints

### Confirmed choices (2026-10-27)

| Area | Decision |
|---|---|
| Sign-in | Email sign-in links; private account with public registration disabled |
| App appearance | iMessage-inspired blue questions and gray answers; light and dark modes |
| Search | Word-based search across question and answer text |
| Timezone | Initialize from browser, then save as account preference across devices |
| Website address | Existing owned domain; user will provide domain/subdomain later |
| PNG size | 1080 pixels wide, content-driven height |
| PNG themes | Light, Dark, and Transparent options; default Light |
| PNG answers | Included by default when present; optional toggle |
| PNG timestamps | On by default, small text above bubbles like a text thread; optional toggle |
| PNG attachments | Images and labeled cards included by default; optional toggle |
| Backups | User's PC, weekly, keep 8 successful weekly recovery points |
| Spending | Start with free tiers; ask before any paid upgrade |

### Remaining implementation checkpoints

These details are deferred until the relevant phase:

| Decision | Needed by | Proposed direction |
|---|---|---|
| Email delivery setup | Phase A | Verify sign-in link delivery and free limits; confirm provider/account setup |
| Exact visual details | Phases B-D | Validate confirmed themes and controls, especially transparent PNG readability |
| Search language/tokenization | Phase B | Verify word-based behavior with representative questions |
| Handling unusual iMessage events | Phase E | Decide from actual schema/data and report unsupported cases |
| Supabase capacity and media limits | Before real upload | Measure first; stay on free tiers unless paid upgrade is approved |
| Local backup folder and protection | Phase G | Confirm folder, encryption/key recovery, and failure notifications; schedule and retention are chosen |
| Large full-archive export method | Phase G | Measure size; prefer local streaming tool over unnecessary server complexity |
| Domain/subdomain name | Phase H | User owns a domain and will provide its name later |

## 14. Immediate next actions

1. Keep the current phone backup running; no app-planning task requires changing it.
2. Configure and verify the chosen email-link sign-in flow when starting Phase A.
3. Scaffold the app and implement private manual entry before depending on historical data.
4. Once the backup finishes, verify it and inspect the real Messages schema locally.
5. Follow the phases above, recording completion only after their acceptance checks pass.
