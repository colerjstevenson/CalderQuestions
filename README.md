# Calder Questions

A private question-and-answer library hosted on a Windows PC, with phone access
on the same trusted Wi-Fi. No Cloudflare, Supabase, public domain, Docker, email
service, or internet-facing listener is required.

**Implemented:** Phase A foundation: React/TypeScript frontend, Django/SQLite
schema and migrations, local password sign-in, persistent/expiring sessions,
sign-out, CSRF/origin protection, database-backed login throttling, owner-scoped
read endpoints, private attachment downloads, and a Windows-compatible HTTPS
server. Adding/editing questions and uploads are Phase B, not implemented yet.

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
files; media preview/upload UX will be added in Phase B.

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

## Development and validation

```powershell
uv run python server\manage.py check
uv run python server\manage.py makemigrations --check --dry-run
uv run python server\manage.py test library
uv run ruff check server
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
