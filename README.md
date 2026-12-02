# Calder Questions

A private question-and-answer library hosted on a Windows PC, with phone access
on the same trusted Wi-Fi. No Cloudflare, Supabase, public domain, Docker, email
service, or internet-facing listener is required.

**Implemented:** Phase A foundation: React/TypeScript frontend, Django/SQLite
schema and migrations, local password sign-in, persistent/expiring sessions,
sign-out, CSRF/origin protection, database-backed login throttling, owner-scoped
read endpoints, private attachment downloads, and a Windows-compatible HTTPS
server. A persistent **data cleanup workspace** now supports local export imports,
an individual-message matching board, explicit question/answer combining, direct answer matching/unpairing,
private file uploads and independent attachment assignment,
reversible exclusions, manual additions, duplicate-question cleanup, and daily gap detection. Duplicate cleanup
matches exact text across dates after case/whitespace normalization, keeps the earliest question, and permanently
removes extra cleaned entries while preserving their answers and original message records. This is a review
database separate from the foundation's read-only library endpoints; publishing a
reviewed collection into the final library remains future work.

**PNG export:** Collection now exports individual cleaned question/answer exchanges
with a local, exact-image preview, optional answers/timestamps/attachments, and
Light, Dark, or Transparent backgrounds. See [PNG export](#png-export).

The **Collection** and **Favorites** tabs show cleaned staging data. Open a question
to view and edit its full details; **Cleanup** contains import, matching, and
new-entry tools. Newly imported answers start unmatched, one entry
per eligible original message. Explicit iMessage thread links are suggestions
only; neither message order nor reply metadata silently assigns answers.

## Question details, favorites, and tags

- Click a question's text in Collection or Favorites for a linkable detail page.
  It shows full question/answer text, dates, exact timestamps, attachments,
  inclusion status, IDs, and expandable imported-message references. Excluded
  linked answers are shown explicitly. Back to list preserves that list's search
  and filters during in-app navigation; browser Back/Forward also works.
- Choose **Edit** in the top-right corner, then **Save** or **Discard**. All changes
  in that edit session save together: question and answer edits, inclusion,
  answer matching, attachment assignments/uploads, favorites, and tags.
  New files stay pending in the browser until Save. Discard writes nothing.
  Unsaved changes trigger a warning before leaving; saving blocks navigation.
- IDs, original imported messages, and file storage/provenance metadata remain
  read-only. Move or unlink existing answers, attach an unmatched answer, or add
  a manual answer while editing the question. Use **Add question** at the top
  of Collection to create a question directly; its date starts at the earliest
  missing day, or the day after the latest question when no gaps remain.
  Use **Add answer** at the top of Collection to answer the first unanswered
  question after the most recent answer, or choose another unanswered question.
  If no unanswered question follows the most recent answer, the first unanswered
  question is selected. New Collection questions and answers use noon UTC on
  their selected date; changing the date updates the timestamp automatically.
  New questions can also be tagged during creation by applying existing tags or
  creating a tag inline.
  Detaching a file preserves the stored file for reuse; it does not delete it.
- Sent timestamps must include `Z` or an explicit offset. Changing a timestamp
  automatically derives its assigned date in the workspace timezone, including
  daylight-saving changes. Date-only corrections are also allowed when the
  timestamp is unchanged. Existing Cleanup date controls are unchanged.
- Use the **star icon** at the top-right of a Collection card to favorite a question. The separate
  **Favorites** tab lists active favorite questions. Card favorite toggles and
  tag changes save immediately; those controls in the detail editor instead
  follow Save / Discard.
- Use a card's top-right **tag icon** to open its Tags controls, choose an existing tag or create and apply
  one inline. Tags are reusable, trimmed, case-insensitive, and limited to 50
  characters; the first saved spelling is retained. Removing a tag from a
  question does not delete the reusable tag.
- Open **Tags** in the workspace navigation to create and manage reusable tags.
  Edit a tag's name and optional 500-character description; names remain unique
  regardless of case. Deleting a tag removes it from all tagged questions but
  leaves the questions unchanged. Unsaved tag form edits are guarded when
  navigating away.
- Both lists have tag filters that match **all selected tags**, combined with
  text search and the unanswered filter. Collection and Favorites keep separate
  list state while the app remains open.
- Sort Collection and Favorites by date (oldest or newest first) or question
  text length (shortest or longest first). Length is measured in words using
  the same definition as Stats; date sorting defaults to oldest first.
- Exclusion hides a question from both lists without clearing favorites/tags.
  Question merges and duplicate cleanup preserve favorite status and combine
  tags on the survivor. Reset-to-originals retains metadata on the surviving
  question, not newly split entries or a survivor converted into an answer.
  Recovery snapshots include the tag definitions and assignments.
- Save conflicts never silently overwrite another tab. Errors retain the detail
  draft and offer an explicitly confirmed reload. If a connection is lost during
  Save, reload and inspect the saved state before retrying.

Existing installations: run `uv run python server\manage.py migrate` to add the
tag description field, and
`npm.cmd run build`, then restart the server. Existing tag assignments remain
unchanged and existing tags start with an empty description; imported originals
are unchanged.

## Collection stats

The **Stats** tab is available in both the private app and the static site. It
summarizes the entire saved Collection, independently of search, tag filters, or
Favorites. Excluded questions/answers, unmatched answers, and answers belonging
to excluded questions do not count. A combined cleaned entry counts once.
Static statistics describe only the exported snapshot; they never call the API.

- See question/answer totals, answered and unanswered question counts, the
  answered percentage, and average answers per question (including unanswered
  questions in the denominator).
- Question and answer word summaries show totals, averages, and linked
  shortest/longest entries. Words are whitespace-separated tokens containing a
  letter or number; punctuation-only and emoji-only tokens do not count.
  Attachment-only entries count as zero words, but **Shortest answer** skips
  zero-word answers (showing **No data** if none have words). Totals, averages,
  and histograms still include them. Ties show the earliest entry
  and the number tied. Undefined values show **No data**.
- Separate question and answer length histograms show the all-time word-count
  distribution, including zero-word entries. Both charts use fixed five-word
  buckets (0-4, 5-9, 10-14, and so on). Bars shrink to fit without horizontal
  scrolling; dense charts show fewer labels to avoid overlap. Bar tooltips and
  an expandable table provide exact counts; the horizontal axis is word count
  and the vertical axis is the number of entries.
- Per-tag counts include questions and their matched answers. Answers inherit
  their question's tags for these statistics. Multi-tag rows overlap, so their
  totals must not be summed; untagged questions have a separate row.
- An all-time monthly histogram groups currently unanswered questions by their
  assigned month, from the first included question's month to the last, including
  zero-count months. It is independent of the calendar year selector and is not
  a historical backlog chart. Bar tooltips and an expandable table show exact counts.
- A year selector controls twelve compact month calendars and monthly totals.
  It starts at the latest question's year, or the current workspace year when
  empty, and includes empty intervening years. Headline and tag stats remain
  all-time.
- Calendar dots show no question (neutral), question-only (red), or a question
  with answers (green). A green day may also contain unanswered questions.
  Select a day for exact counts and links to its questions.
- All daily and monthly counts use the **question's assigned date**, in the
  workspace's calendar, even if an answer was sent on another day or year.
  This is collection coverage, not an actual-message activity calendar.

## Question Map

The **Question Map** page is available in both the local app and static site.
It starts with all saved, non-excluded questions, independently of Collection
and Favorites filters. Questions carrying a tag named **Private** (ignoring case
and surrounding whitespace) are omitted entirely, even if they have other tags.
Answers are not separate points. Questions with no tags appear in **Untagged**,
a visual group rather than a saved tag.

- **Network** shows circular tag hubs and individual question dots with membership
  links. Hover or focus a dot to read the question, assigned date, and tags and
  highlight its connections. Position, distance, and circle overlap are not
  precise set boundaries: an arbitrary many-tag Venn diagram cannot be drawn
  accurately with circles.
- **Co-occurrence** is a tag-by-tag heatmap. Each cell counts questions carrying
  both tags (an **A + B** cell includes questions also tagged **C**); the
  diagonal is each tag's total. Tags are ordered by count.
- **Tags over time** is a tag-by-month heatmap using each question's assigned
  date, with an **All questions** row and per-tag totals. Months with no
  questions are still shown. A many-tag question counts in each of its rows.
- **Groups** shows one square per question, placed once under its least common
  tag (ties go alphabetically); purple squares carry more than one tag.
- Select a heatmap cell or group name to list its questions below the chart and
  highlight them when switching back to Network.
- Search question text and filter by **all selected tags**. All visualizations
  share these filters and show matching/eligible question counts. Tag checkboxes
  show matching/eligible counts for that tag.
- Drag the network background to pan, or focus it and use arrow keys. Use the
  zoom buttons (or `+` / `-` while the map is focused) and **Fit / reset map**.
  Accessible question links below the charts provide another way to open entries.
  Every matching question remains in the network; the map does not sample them.
- Click a dot or question link to open existing question details. **Back to map**
  and browser Back/Forward retain map filters, visualization, selection,
  and viewport while the viewer remains open.

**This is a map-only visibility rule in the local app.** In the static export,
Private-tagged questions and their answers are published as text-free stubs
(date, time, answer count, and tags only; no text, favorite flag, or files) so
Stats totals still add up. The static site hides them from lists, details, tag filters, and the Stats tag
table, and Stats lists them as unlinked "Private question" entries. Static
maps use only their saved snapshot and never call the API.

## PNG export

In **Collection**, find a question and choose **Export PNG**. This uses the saved,
cleaned question and its matched, non-excluded answers; it does not change or
publish any records. Unmatched answers stay in Cleanup.

- The preview is the actual generated PNG, not a screenshot of the page. Download
  saves the same image, including content below the preview's scroll viewport.
- Output is **1080 pixels wide**, with height determined by the content. Questions
  are blue/right-aligned; individual answers are gray/left-aligned in sent order.
- Answers are included by default when present. Turn them off for question-only
  export; the option is disabled for unanswered questions.
- Timestamps and attachments are included by default. Timestamps use the cleanup
  workspace timezone. Line breaks, emoji, and long URLs are preserved as text.
- Choose **Light**, **Dark**, or **Transparent**, independently of the app's theme.
  Transparent removes the surrounding background, not the bubble fills.
- PNG, JPEG, GIF, and WebP attachments appear as still images. Other formats,
  including HEIC, audio, video, and documents, appear as labeled filename cards;
  original media is not embedded as playable content or modified.
- All rendering happens in the browser using bundled code and authenticated
  local media. No conversation or media is sent to a rendering service.
- A missing/invalid requested image blocks the download with an explicit error.
  Correct the attachment in Cleanup, retry after signing in if needed, or
  deliberately turn off attachments.
- The current safe limit is **12,000 pixels high**. Larger exchanges produce an
  actionable error, not a clipped or partial PNG. Turn off attachments or answers
  to reduce the size. Automatic multi-part export is not implemented yet.
- Use **Download PNG**, or **Open PNG in a new tab** and the browser's image
  saving/sharing controls. On iPhone, use Share / Save Image if a direct download
  does not offer the desired destination. Real-iPhone download acceptance remains
  to be checked; desktop browser checks cover PNG bytes/dimensions, backgrounds,
  image inclusion, and narrow-screen layout.

### Batch image export (PNG ZIP or PowerPoint)

Open **Batch Image Export** in the private app to download several exchanges at once.
Search question dates/text and matched answer text, filter by Favorites,
unanswered/untagged questions or tags (all selected tags must match), and choose
individual questions with checkboxes. Changing filters keeps checked questions
selected; the selected count includes questions hidden by the current filters.
**Select all matching** includes every matching question, not just those above
**Show more**. Use **Deselect matching** or **Clear selection** to remove selections.

Choose one theme and answer/timestamp/attachment settings for the whole batch,
then select **Generate ZIP** or **Generate PowerPoint**. Each exchange uses the same rendering and size limits
as single-question export. Generation runs one exchange at a time on this device,
without changing records or sending content to a rendering service. Settings and
selection are locked during a run. Large batches still need browser memory; use
smaller selections if the browser cannot create the file.

**Download ZIP** saves one archive containing a separate, uniquely named PNG for
each successful exchange.

**Download PowerPoint** saves a `.pptx` with one selected question/exchange per
widescreen **16:9 slide**, in the current sort order, including selected questions
hidden by filters. Images are centered and fitted proportionally without cropping
or stretching. The slide background matches the theme: dark for Dark, white for
Light or Transparent. Transparent image pixels remain transparent over that slide
background.

In PowerPoint **slideshow mode**, the question is visible immediately. **One click
reveals all included answers together** with a simple Appear animation; the next
click advances to the next slide. The question stays in place because answer space
is reserved from the start. With answers disabled or no matched answers, the slide
has no animation or extra reveal click. Edit mode may show both image regions.
These are images, not editable PowerPoint text; long exchanges shrink to fit and
may be hard to read. Turn off answers for question-only slides if needed.
Browser checks cover generated files and image fidelity; native PowerPoint
slideshow playback still requires acceptance testing. Other viewers or imports
(such as Google Slides) may handle animations differently.

For either format, individual failures are listed without stopping the other
questions. **Retry failed questions** uses the original format and settings and
creates a separate retry file containing only newly successful exchanges;
download the first file before replacing it. The previous file stays available
while a retry runs. If every question fails, no empty file is offered.
**Cancel generation** stops the active render and offers completed exchanges as
an explicitly partial file. Final packaging may finish before cancellation takes
effect. Leaving the page stops rendering and releases generated files, with a
warning for active work or an undownloaded file. Page selections are not saved
across visits.

On iPhone, save the ZIP to Files and extract it to access its PNGs; real-iPhone
acceptance remains unverified. Batch export is not included in the static site.

PowerPoint generation uses lazy-loaded PptxGenJS plus a narrow local OOXML timing
addition for answer reveals. The `image-size` override selects a patched compatible
2.x dependency rather than the vulnerable version otherwise selected by PptxGenJS.

### Charts and data visuals as PNG

In the private app, use the single **Export all PNGs** button at the top, from
any page. Choose **Light**, **Dark**, or **Transparent** independently of the app
theme, then **Generate ZIP**. One ZIP contains 11 separately named PNGs: summary
cards together, three histograms, tag counts, year calendar, monthly totals,
and all four Question Map views, including views not currently open.
Transparent uses dark text for sharing on a light background.

Images include the visual's title, legend/interpretation notes, and relevant
year/filter context, without navigation, export controls, or question-detail
lists. Saved data is reloaded when export opens; unsaved drafts are not included.
Close and reopen to capture newer data. Stats keeps its all-Collection scope,
independent of list filters; its calendar and monthly totals use the selected
Stats year (or latest year when none was selected). Map images retain the map's
own search/tag filters, eligibility rules, and deliberate selection highlights.

Export layouts are independent of the screen: **Calendar layout** offers the
original three columns by four rows or **PowerPoint widescreen (16:9)**, with four
columns by three rows on an exact 1920 by 1080 pixel PNG. The widescreen image
keeps all twelve months, the legend, and year/context notes; insert the calendar
PNG from the ZIP onto a standard widescreen PowerPoint slide without cropping.
This option changes only the exported calendar, not the on-screen view or other
images. Its pixel dimensions remain fixed even when the browser is zoomed.
Summary cards use three columns, and tables/heatmaps
expand to include all rows and columns. Network export fits the entire filtered
network, including tag labels, regardless of current pan/zoom; it does not change
the on-screen viewport. Histograms omit exact-count disclosure tables and
shortest/longest question snippets. Groups include every displayed question square.

Rendering stays on this device and processes one image at a time, with progress
and cancellation. Empty visuals include explicit no-data messages. A failed
visual does not stop the rest; failures are listed and successful PNGs can be
downloaded as a clearly labeled partial ZIP. Cancellation also offers completed
images. If every visual fails, no empty ZIP is offered. Download a ZIP before
closing or replacing it; the browser warns about active work or undownloaded output.

Oversized exports fail explicitly instead of clipping: the limit is 12,000 pixels
per side and 24 million pixels total. Narrow map filters to reduce large exports,
then reopen export and try again. No records are changed, and the export button
is not available in the static site.

## Static GitHub Pages version

The separate static build includes **Collection**, **Favorites**, **Stats**, **Question Map**, and linkable,
read-only question details, with search, unanswered/tag filters, and attachment
previews/downloads. Favorites and tags are snapshots of the saved local collection:
there are no favorite toggles, editing, Cleanup, login, API calls, or running backend.
The existing private app is unchanged. PNG export is currently local-app-only.

**Treat everything published to GitHub Pages as public.** A private source repository
does not normally make its Pages site private. Questions, matched answers, dates,
favorites, applied tags, and attached files become downloadable. Excluded questions,
excluded answers, unmatched answers/files, unused tags, original imported messages,
user accounts, and private storage paths are not exported. Review text and the
contents/metadata of attachments before publishing. Removing something later cannot
recall copies already downloaded.

From the project directory, after saving your cleanup changes:

```powershell
uv run python server\manage.py export_static --confirm-public
npm.cmd run build:static
npm.cmd run preview:static
```

The export selects the only local account; add `--username YOUR_USERNAME` if needed.
It writes `static-data`, and fails rather than omit a missing attached file or
overwrite an existing snapshot. To refresh, move the previous `static-data` folder
outside the project (or to the ignored `static-data-previous` name if that name is
unused), then export/build again. No database changes or uploads happen. The
generated `dist-static` is ignored by Git; `static-data` is committed because it
is the deploy source.

Preview at the local URL printed by Vite (normally `http://127.0.0.1:4173`).
Check both tabs, detail links, and files.

### Automatic deployment

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) builds `dist-static`
from the committed `static-data` and deploys it to GitHub Pages on every push to
`main` (or manually from the Actions tab). One-time setup: under
**Settings > Pages > Build and deployment**, set **Source** to **GitHub Actions**.
To publish an update, re-export, then commit and push `static-data`.

**Committed snapshots stay in the public Git history.** Excluding a question
later removes it from the site but not from earlier commits; purging it requires
rewriting history. Each new snapshot also grows the repository.

Relative asset/data URLs support both `https://USER.github.io/REPOSITORY/` and a
custom-domain root without rebuilding. Detail links use URL hashes, so refreshing
or opening them directly needs no server-side routing. Non-raster files retain
their original download names but are stored as `.bin` to avoid serving active
HTML/SVG documents inline. Re-export, rebuild, and redeploy to publish updates;
the hosted copy cannot write back to your local library. Large media collections
may exceed GitHub Pages/repository limits; check the generated folder size before
choosing Pages for the full collection.

## Install on Windows

Requirements: Python 3.13+, Node.js 24 LTS, and [uv](https://docs.astral.sh/uv/).
Run from this project directory in PowerShell. Use `npm.cmd` if PowerShell blocks
the `npm.ps1` wrapper; no execution-policy changes are necessary.

```powershell
uv sync --locked
npm.cmd ci
Copy-Item .env.example .env
uv run python server\manage.py migrate
uv run python server\manage.py create_local_user YOUR_USERNAME
npm.cmd run build
uv run python server\manage.py setup_https
```

Choose a strong password at the hidden prompts, not as a command argument.
`create_local_user` creates one ordinary account, not an administrator, and refuses
to create another when an account exists. There is no registration endpoint.
Never use synthetic test passwords for your real account.

Configuration comes from `.env` or environment variables (environment wins).
By default all private state is under `%USERPROFILE%\CalderQuestionsData`.
Using the home directory also avoids Microsoft Store Python's AppData redirection,
so Python, Node, and PowerShell resolve the same files:

| Path | Purpose |
|---|---|
| `library.sqlite3` | Library, accounts, sessions, and login throttling |
| `media\` | Private original files; never public static assets |
| `secret-key` | Generated once; keep private and preserve across restarts |
| `https\rootCA.cer` | Public local CA certificate for your devices |
| `https\rootCA.key` | Private CA key; **never transfer to the phone** |
| `https\server.pem`, `https\server.key` | HTTPS listener certificate/key |

`CALDER_DATA_DIR` can choose another **local** disk folder outside this project.
Do not use a network share or synced folder for the live SQLite database.
Restrict this folder's Windows permissions to your Windows account and required
system/administrator accounts. Do not copy private data into `public`, `dist`,
source control, or this repository. A local account protects network access, not
someone who can read your Windows profile/disk. Use Windows sign-in and disk
encryption as appropriate.

## Trust HTTPS and start on the PC

The app generates its own local CA, not a certificate issued by a public service.
Installing a CA is a trust decision: only install the certificate generated on
**your** PC, and keep its private key private. Nothing automatically changes your
certificate store or firewall.

After inspecting the path and certificate, trust the **public** CA in your current
Windows user's store (not the machine-wide store):

```powershell
Import-Certificate -FilePath "$env:USERPROFILE\CalderQuestionsData\https\rootCA.cer" -CertStoreLocation Cert:\CurrentUser\Root
npm.cmd run serve
```

If you set a custom data directory, substitute its path in these commands.
Open **https://127.0.0.1:8443** or **https://localhost:8443**. Do not bypass browser
certificate warnings. Restart the browser if needed after installing trust.
The default listener is loopback-only, uses TLS 1.2+, and cannot receive phone
connections. Stop with Ctrl+C. Errors go to the terminal; no private request bodies
or passwords should be logged.

The built app and API are served from one origin. Direct links such as `/questions`
load the app shell; unknown API and filesystem-like paths do not fall back to HTML.
Data/media responses are not cached. Available attachments download as original
files. Cleanup supports private raster-image previews and new file uploads.

## Enable phone access on a trusted private LAN

1. Find the PC's Wi-Fi/Ethernet IPv4 address and network profile:

   ```powershell
   Get-NetIPConfiguration
   Get-NetConnectionProfile
   ```

   Use only your trusted home/private network. Reserve the PC's address in your
   router's DHCP settings so it does not change. Example below: `192.168.1.25`,
   subnet `192.168.1.0/24`; **replace both with your actual values**.
   Do not reclassify public/hotel/guest Wi-Fi as private to make this work.

2. Edit `.env`:

   ```dotenv
   CALDER_ALLOWED_HOSTS=localhost,127.0.0.1,[::1],192.168.1.25
   ```

   Host values have no scheme or port. No wildcard hosts, CORS, or extra trusted
   CSRF origins are needed: both frontend and API use the same local HTTPS origin.

3. Generate/renew the server certificate with that address. The existing CA is
   reused, so installed trust is preserved:

   ```powershell
   uv run python server\manage.py setup_https --lan-ip 192.168.1.25
   ```

4. Transfer **only `https\rootCA.cer`** to the iPhone using a trusted local file
   transfer, USB, or an already trusted device-management method. Do not upload
   keys, data, or conversation files to a certificate service. On iPhone install
   the downloaded profile in **Settings > General > VPN & Device Management**
   (or the "Profile Downloaded" entry), then enable this CA under
   **Settings > General > About > Certificate Trust Settings**. Verify that it is
   your "Calder Questions Local CA". Labels may vary with iOS version.

5. Start the server on **that exact LAN IP** in a normal PowerShell terminal:

   ```powershell
   uv run python server\manage.py serve_local --host 192.168.1.25
   ```

   Do not accept a generic broad Python firewall exception. Keep this terminal
   open. In a separate **administrator PowerShell**, inspect the listening process
   and add a rule restricted to its real executable, the local IP/port, private
   profile, and intended subnet:

   ```powershell
   $listener = Get-NetTCPConnection -LocalAddress 192.168.1.25 -LocalPort 8443 -State Listen
   $pythonProgram = (Get-Process -Id $listener.OwningProcess).Path
   $pythonProgram
   New-NetFirewallRule -DisplayName "Calder Questions LAN HTTPS" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8443 -LocalAddress 192.168.1.25 -RemoteAddress 192.168.1.0/24 -Profile Private -Program $pythonProgram -EdgeTraversalPolicy Block
   ```

   On Windows, especially Store Python, the actual process image can differ from
   `.venv\Scripts\python.exe`; a rule for the launcher would not allow the listener.
   Recheck after a Python installation/update. Verify that Private-profile
   firewall protection is enabled and there are no pre-existing broader Python
   allow rules; this narrow rule does not override them. Never forward router
   ports, use public tunnels, or bind to `0.0.0.0`.

6. With the phone on the same trusted Wi-Fi,
   Open **https://192.168.1.25:8443** on both the PC and phone. This mode binds only
   that interface, so `localhost` is not its address. Confirm no certificate
   warning, sign-in/sign-out work, and core library access still works when WAN
   internet is unavailable but Wi-Fi remains connected. Guest-network client
   isolation, VPNs, sleep, and a changed PC address can prevent phone access.

**The PC must remain running and awake.** No startup task is installed in Phase A.
Real iPhone trust, firewall scope, and no-internet behavior must be checked on
your network before treating LAN setup as complete.

The initial implementation was verified using explicit CA trust in a strict TLS
client. If Windows reports "UI is not allowed" during certificate installation,
run `Import-Certificate` yourself in an interactive terminal and approve its
trust prompt. A firewall "Access is denied" error requires an administrator
terminal. Neither error means the device/network setup succeeded.

To undo phone access, stop the server, return to its loopback default, and remove
only the rule above in administrator PowerShell:

```powershell
Get-NetFirewallRule -DisplayName "Calder Questions LAN HTTPS" | Remove-NetFirewallRule
```

Remove this project's CA from Windows/iPhone trust settings when no longer used.
Do not remove unrelated certificates or firewall rules.

## Password, lockout, and certificate recovery

```powershell
uv run python server\manage.py changepassword YOUR_USERNAME
# Clear login throttling locally if necessary (five failures/IP, 15-minute cooldown):
uv run python server\manage.py axes_reset
```

Password changes invalidate existing sessions. There is no email reset service.
Expired sessions return a visible sign-in prompt; unreachable servers show an
explicit connection error, not an apparently empty library.

Server certificates last 397 days. Rerun `setup_https` (with `--lan-ip` if used)
before expiry and restart both application/dev servers. The CA lasts 10 years.
When replacing an expired or compromised CA, stop servers, remove **only this
app's old CA** from each device's trust store, move its `https` folder into a
private recovery location, rerun setup, and explicitly trust the new public CA
on each device. Never disable TLS verification as a workaround.

## Extracting a Messages conversation

The local extractor reads an encrypted Apple Devices backup without modifying it.
Run it from the project directory:

```powershell
uv run python export.py --backup "D:\iPhoneBackup\<device-id>"
```

It prompts for the contact and the backup password; the password is hidden and
is not accepted as a command-line option. If more than one conversation matches,
rerun with `--chat-rowid`. Output defaults to
`%USERPROFILE%\CalderQuestionsData\exports\`; use `--output` to choose another
private local folder. Each new export contains `questions.json`, `questions.csv`,
`messages.json` (all decoded source records, including unpaired/nonstandard
messages), `report.json`, and linked media. Keep the encrypted backup unchanged until you
have reviewed the extraction and the report.

Messages whose `attributedBody` format is not recognized, unsupported event
types, and unavailable attachments appear in `report.json`; don't consider an
export complete until those review items are resolved against the phone.
The extractor now attempts to decode plist, UTF-8, and typedstream
`attributedBody` values. Validate the new decoder against the actual conversation
before relying on its output.

## Cleaning the imported conversation

After updating the code, migrate, build, and restart the HTTPS server:

```powershell
uv run python server\manage.py migrate
npm.cmd run build
```

Sign in and expand **Import a local export**, select an export folder, and import
it. The picker lists folders under `%USERPROFILE%\CalderQuestionsData\exports`
(or `CALDER_DATA_DIR\exports`). Exports saved elsewhere must first be copied into
that private folder, with their media subdirectory intact. You can also import
on the PC before opening the browser:

```powershell
uv run python server\manage.py import_cleanup --export messages-20261027-153142
```

In **Cleanup > Duplicate question tools**, **Remove duplicates** finds active questions with
non-empty exact matches across dates after ignoring case and whitespace. It keeps the earliest question,
moves its duplicate's answers and source links to that question, and permanently
deletes only the extra cleaned question entries. Original message records remain
available. Review the count and confirmation carefully; this action cannot be
undone.

### Matching and starting fresh

The matching board puts questions and answers in two columns, including on a phone.
Select an answer, then choose **Match here** on the correct question. Its current
question is shown before moving it. Use **Unpair** on an answer to return it to
**Unmatched answers**, without changing its text or files. Search both columns
independently, or filter answers to the selected question. **Unanswered questions**
and **unmatched answers** are different queues.

**Unpair all answers** only clears relationships; it does not split groups or
replace edited text. To also remove existing bundling, expand **Start fresh:
separate originals and unpair everything**. Review the displayed before/after
text, then confirm **Save recovery copy and start fresh**:

- Groups containing several original messages become individual question/answer
  entries using each original's text and timestamp.
- **Edited wording in those combined groups is replaced.** Single-message edits
  and manual entries without originals remain intact.
- All answers become unmatched. Existing exclusions and original messages are
  preserved. Files with no unambiguous successor become unattached rather than
  being assigned to an arbitrary message.
- Eligible, non-excluded originals that were previously unassigned become
  individual cards too. Special events, missing dates, and recovery items stay
  in Original message tools. Independently detached files stay in the file picker.
- A private JSON recovery snapshot containing the previous cleanup records is
  written and flushed to `CALDER_DATA_DIR\cleanup-recovery\<owner-id>\` first.
  If writing it fails, reset does not proceed. The success notice identifies it.
  Keep this snapshot for recovery of earlier text and assignments; there is no
  one-click restore UI. It references existing private media rather than copying
  file bytes, so it is not a substitute for backing up your data folder.
- Reset never runs on page load or during migration. Repeating it does not create
  extra copies of already-separated sources.

New imports now leave all eligible messages separate and answers unmatched.
Messages with unknown senders, missing dates, or undecodable originals remain
flagged in **Original message tools**. Reply links remain optional suggestions
under **Reply pairing suggestions**; applying them always requires your selection.

### Attachments

Use **Edit / Attach files** on a question or answer card. **Attach existing file**
opens a searchable picker for unattached files, or all other files. Choosing an
already-assigned file moves only that file; it does not move its original message
or other attachments. **Move** chooses another question/answer, and **Detach**
returns a file to the unattached picker without deleting it.

**Upload files to this question/answer** accepts multiple new files. To create an
attachment-only entry, use **+ Add question** or **+ Add answer**, set its date and
timestamp, then **Upload files and save new entry**. The blank entry and files are
saved together, with no placeholder text required. Save or cancel existing text
edits before changing matches or files. Assigned files also appear in Collection.

Uploads stream to temporary disk files and then private storage, with progress
shown in the browser. There is no application-level file-size cap; available
disk space, browser/network behavior, and server limits still apply. Keep the
page open until saving finishes. Errors and stale-tab conflicts are displayed,
not treated as successful uploads. After a lost connection, reload to check
whether files were saved before retrying. Other file formats download; only
supported raster images preview inline. Detaching does not permanently erase
uploaded files.

The command selects the sole existing local account; use `--username` if needed.
Only import exports of this same conversation: source identity currently uses
the chat row ID and message row ID, not a cross-device conversation identifier.
Re-imports preserve cleaned text, assignments, exclusions, and manually entered
dates. A richer export can recover placeholder originals without changing their
existing assignments or cleaned text.

- **Questions:** search by text/date, review unanswered questions or days with
  multiple questions, and open a question to edit its cleaned text, date, or sent
  timestamp. Use **Edit / Attach files** on an answer to edit its text; matching
  does not require opening the editor.
- **Combine groups:** merge a question into another question (moving its answers
  and sources), or an answer into another answer. Cleaned text is appended,
  source messages move, and the old entry is excluded. This is not an automatic
  undoable merge; its old cleaned text remains available in the excluded entry.
- **Original message tools:** choose **Your questions**, **His answers**, or
  **Unknown sender**, then filter unassigned messages or items needing review. Select
  messages, and create a question/answer from the selection or assign them to
  the current entry. Assigning/detaching sources deliberately does not overwrite
  manually corrected text. **Copy active originals into text** explicitly
  rebuilds the editor text; save it afterward. Review old groups after moving
  their sources, and exclude obsolete cleaned entries separately.
  Your source messages can only form questions; his can only form answers.
  Consecutive questions stay separate until you explicitly combine them.
- **Exclude, don't erase:** questions and individual answers can be excluded and
  restored. Excluded answers appear beneath their question; excluded questions
  have their own filter. A question's exclusion also hides its answers from
  active coverage. Exclude or restore entries directly from the question and
  answer lists in Cleanup. Source exclusions have a separate inbox filter;
  excluding a source does not erase words already copied into cleaned text.
- **Missing days:** the first import fixes the initial range to its first/last
  question dates in `America/Toronto`. Adjust the range to your actual daily
  question series, then click a missing date to add a question. Moving/excluding
  edge questions does not silently shorten the range. Question dates are
  independent of sent timestamps, so late-night/late-sent questions can be
  assigned to their intended day. Timezone changes apply to future imports and
  source-derived groups, not previously reviewed dates.

Original message contents are retained in SQLite, and imported media is copied
into private storage. Your export files are never edited. Legacy exports without
`messages.json` can only recover skipped messages' IDs/review flags: these appear
as recovery items, not invented content. Re-export using the updated extractor,
or add missing contents manually. Raster-image previews and original attachment
downloads remain private; other formats can be downloaded in their original form.

### Correct older chronological pairings

1. Run the updated exporter against the same encrypted backup into a **new**
   export folder, using the existing extraction instructions. The backup must
   contain the reply links; old JSON exports cannot reconstruct discarded links.
2. In **Cleanup > Import a local export**, import that new folder. Re-import adds
   GUID/thread metadata to existing source records without replacing their text,
   timestamps, media, exclusions, or current assignments.
3. Expand **Reply pairing suggestions**. Each proposed correction shows the current
   question and the explicitly linked question. Select the answers to move and
   click **Apply selected reply corrections**. Only the parent question changes;
   cleaned answer text, dates, and originals remain unchanged.
4. Review **Answers > Unmatched answers** on the board for unresolved cases.
   Select an answer and match it directly to a question. Use **Original message
   tools > His answers > Needs review** for source issues.

The exporter retains `guid`, `thread_originator_guid`, `thread_originator_part`,
and `reply_to_guid` when present. Only `thread_originator_guid` identifies inline
reply relationships: `reply_to_guid` may encode display order and is not used as
pairing evidence. Links to other answers are followed back to your question.
Missing targets, duplicate GUIDs, cycles, and unknown senders are not guessed.
New packages retain interchange format version 1 and declare `pairing_version: 2`;
older exports remain importable, but their chronological pairings are not applied.
Combined answers are only offered as explicit correction suggestions when all their sources
agree on one active question. Excluded sources/answers are not auto-corrected.
Previously detached sources stay detached on re-import.

Changes save to the PC, not browser storage. Stale-tab writes are rejected:
reload before retrying, preserving any unsaved text elsewhere first. Automated
backup/restore and final-library publication are not part of this workspace.
Keep the encrypted phone backup and original exports.

## Development and validation

```powershell
uv run python server\manage.py check
uv run python server\manage.py makemigrations --check --dry-run
uv run python server\manage.py test library
uv run ruff check server export.py tests
uv run python -m unittest discover -s tests -p "test_export.py"
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

Dependencies are locked in `uv.lock` and `package-lock.json`. `uv sync --locked`
and `npm.cmd ci` restore the same versions. Tests use synthetic records, temporary
media/certificates, and an isolated Django test database, not your conversation.
SQLite FTS5 availability is tested now; search/index maintenance is Phase B.
`check --deploy` additionally warns about HSTS and SSL redirects: the local
listener is HTTPS-only, plain HTTP application requests are rejected, and HSTS
is intentionally not applied to local hostnames/IPs. Clickjacking, secure cookies,
CSRF, and allowed-host checks remain enabled.

For frontend hot reload, first start the loopback HTTPS backend above, then:

```powershell
npm.cmd run dev
```

Open **https://127.0.0.1:5173**. Vite binds only loopback, uses the same local
certificate, and proxies `/api` to the verified loopback HTTPS backend while
preserving the browser's host/origin for CSRF checks. It fails if certificates
are absent; run `setup_https` first. Do not expose Vite to the LAN. Django's
`runserver` is also restricted to loopback and HTTP requests cannot use the app;
use `serve_local` for actual sign-in and LAN use.

All server writes must use validated model saves (and transactions when needed).
`bulk_create`, `bulk_update`, and queryset `update` bypass model ownership checks;
do not use them for user-owned relationships. Database constraints independently
enforce one-parent rules, foreign keys, and source-message uniqueness. Read APIs
always scope by the authenticated owner; browser-supplied owner IDs are never used.
The foundation question endpoint is read-only and capped at 50 records; Phase B
will add the full editing, filtering, and paginated library contract.

Full exports, scheduled backups, and tested restore tooling are later phases.
Do not make this app the only copy of your conversation yet. Retain the encrypted
phone backup and extraction originals until import/recovery verification.

See [plan.md](plan.md) for phase status and [overview.md](overview.md) for the
backup-extraction context.
