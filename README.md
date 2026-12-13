# OpenPad

A self-hosted, CoderPad-style platform for live technical interviews.

- **Roles:**
  - **Admin:** the bootstrap admin is provisioned by the infrastructure through env/secrets (and optionally `OIDC_ADMIN_EMAILS` for SSO), and more admins can be added in the app. Admins manage interviewer accounts and are the only ones who can delete interviews or problems.
  - **Interviewer:** an account an admin creates in the app, either with a password or as a single sign-on invite by email. Interviewers write problems and tests, create interviews and candidate links, and join any interview.
  - **Candidate:** has no account and joins through a secret link.
- **Candidate pad:** problem description, a Monaco editor, **Run** with a console for `console.log`/`print` output, and **Run tests** with per-test pass/fail results.
- **Real-time collaboration:** any number of interviewers and the candidate can edit the same code at once. Edits are merged by a Yjs CRDT, and everyone sees each other's cursors with names. Runs and their output show for everyone, along with who started them. Interviewers can add or change tests during the interview, share private notes, switch language, and end the interview, which makes the pad read-only.
- **Languages:** JavaScript (Node 24), TypeScript (Node type-stripping), Python 3.13, Java 25.
- **Review afterwards:** every interview keeps:
  - the candidate's start time, end time and time connected
  - every run, with the exact code that ran, its console output, and each test's pass/fail and error
  - who did what and when: joins and leaves, language switches, test changes, ending the interview
  - code snapshots you can scrub through
  - the final code and interviewer notes
- **Single sign-on:** Google Workspace (or any OpenID Connect provider) next to the password login. The infra admin's password always keeps working. See [Single sign-on](#single-sign-on-google-workspace).
- **SQLite or PostgreSQL:** SQLite runs out of the box. Point `DATABASE_URL` at any Postgres (a container, Cloud SQL, RDS…) to use that instead.
- **Code runs in Firecracker microVMs:** every run boots a fresh VM with its own kernel and no network device, then throws it away. A boot-run-shutdown cycle takes about 0.7 s. A hardened-container backend is available for hosts without KVM.

```
 browser ──HTTPS──▶ app (API + WebSocket + SPA)        read-only, non-root, no caps
                        │  internal network only, bearer token
                        ▼
                    executor (container: non-root, no caps, NO Docker socket, only /dev/kvm)
                        │  spawns, per run:
                        ▼
                    Firecracker microVM ── guest kernel 6.1, no NIC, read-only rootfs,
                                           user code as uid 65534 + no_new_privs,
                                           mem/pids/time/output limits, destroyed after the run
```

## Quick start (Docker Compose)

Requires a Linux x86_64 host with KVM (`/dev/kvm`) and Docker Engine 24+ with Compose v2.

```bash
cp .env.example .env

# 1. Admin password. Paste the output into ADMIN_PASSWORD_HASH in .env
#    Recommended: `npm run totp-secret` too, for ADMIN_TOTP_SECRET (authenticator-app code at login)
npm run hash-password            # or: docker run --rm -it -v "$PWD/scripts:/s" node:24-alpine node /s/hash-password.mjs

# 2. Shared secret between app and executor, and the GID owning /dev/kvm
echo "EXECUTOR_TOKEN=$(openssl rand -hex 32)" >> .env
echo "KVM_GID=$(stat -c %g /dev/kvm)" >> .env

# 3. Edit PUBLIC_ORIGIN (and COOKIE_SECURE / TRUST_PROXY) to match your URL

# 4. Build the runner images, then turn them into microVM assets in ./microvm
#    (Firecracker binary + guest kernel, both pinned and SHA-256 verified, + one ext4 rootfs per runner)
docker compose --profile runners build
./scripts/build-microvm-assets.sh

docker compose up -d --build
```

Open `http://localhost:8080` (or your `PUBLIC_ORIGIN`) and sign in as `ADMIN_USERNAME`. Go to **Users** to add interviewer accounts.

**No KVM?** For example, on a cloud VM without nested virtualization. Use the hardened-container backend instead: set `DOCKER_GID=$(stat -c %g /var/run/docker.sock)` in `.env` and run `docker compose -f docker-compose.yml -f docker-compose.docker-backend.yml up -d --build`. That gives the executor the Docker socket and runs each execution in a locked-down container (see below).

### Deploying on Google Cloud

**Terraform:** [`deploy/gcp`](deploy/gcp) provisions everything and deploys the app. It is built to **cost money only on interview days**: the Compute Engine VM (nested virtualization, Postgres on its disk with daily snapshots) powers itself off after 30 idle minutes. A small wake-up proxy on Cloud Run (scales to zero) owns the domain and starts the VM again when staff open OpenPad. Code still runs in one throw-away Firecracker microVM per Run/Test click. See [deploy/gcp/README.md](deploy/gcp/README.md). The notes below explain the constraints it is built around.


Firecracker needs `/dev/kvm`. On Google Cloud that means a Compute Engine VM with **nested virtualization**, or a bare-metal machine type.

| Option | Firecracker (default) | Container backend |
|---|---|---|
| Compute Engine, Intel series (N2, C3, …) with nested virtualization enabled | ✅ | ✅ |
| Compute Engine bare-metal machine types | ✅ (no nesting overhead) | ✅ |
| Compute Engine E2, AMD-based or Arm-based machines | ❌ (no nested virtualization) | ✅ |
| GKE | Possible with nested-virtualization node pools, but no manifests are provided yet | ⚠️ needs a Docker socket on the node |
| Cloud Run | ❌ (no KVM) | ❌ (no Docker daemon) |

Create the VM. Check the flag against [Google's guide](https://cloud.google.com/compute/docs/instances/enable-nested-virtualization-vm-instances).

```bash
gcloud compute instances create openpad \
  --machine-type=n2-standard-4 --enable-nested-virtualization \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud
```

Then on the VM: install Docker Engine and Node 24, confirm with `ls -l /dev/kvm`, and follow the Quick start above.

Notes:
- **Org policy:** if your organization enforces the `compute.disableNestedVirtualization` constraint, an admin has to lift it for the project.
- **Performance:** Google notes CPU-bound work in nested VMs can be [10% or more slower](https://cloud.google.com/compute/docs/instances/nested-virtualization/overview). For interview-sized runs this is negligible. Use bare metal for heavy concurrency.
- **Sizing:** each concurrent run needs about 350 MB of RAM (Java about 860 MB). An `n2-standard-4` (16 GB) comfortably handles the default `MAX_CONCURRENCY=4`.
- **Exposure:** don't open port 8080 to the internet. Keep `OPENPAD_BIND=127.0.0.1` and put a Google Cloud HTTPS load balancer, or Caddy/nginx on the VM, in front. Set `PUBLIC_ORIGIN=https://…`, `COOKIE_SECURE=true` and `TRUST_PROXY`.
- **Persistence:** by default the SQLite database lives in the `openpad-data` Docker volume on the VM's disk; snapshot the disk or back up the volume. For managed backups and point-in-time recovery, use **Cloud SQL for PostgreSQL** by setting `DATABASE_URL` (see [Database](#database)).
- If nested virtualization isn't available, use `docker-compose.docker-backend.yml`. It runs on any VM, but code shares the VM's kernel.

> **TLS.** In production, put OpenPad behind a TLS-terminating reverse proxy (Caddy, nginx, Traefik, a cloud LB). Set `PUBLIC_ORIGIN=https://…`, `COOKIE_SECURE=true` and `TRUST_PROXY=true` (or the proxy's IP or a hop count). The proxy must forward WebSockets on `/api/ws`. For a quick local test over plain HTTP, use `PUBLIC_ORIGIN=http://localhost:8080` and `COOKIE_SECURE=false`.

## Using it

0. **Users → Add user** (admin only). With [single sign-on](#single-sign-on-google-workspace) enabled, enter their work email and they sign in with Google. Otherwise share the generated credentials, which they can change after signing in.
1. **Problems → New problem.** Write a Markdown description, pick difficulty, and enable languages. For each language, set starter code and tests. Use "Run tests on starter" to check the tests against a reference solution before saving. "Tests visible to candidate" controls whether candidates can read the test code. Candidates can always run the tests.
2. **Interviews → New interview.** Pick a candidate name, a problem (or a blank pad), and a starting language. Copy the **candidate link** from the sidebar and send it to the candidate.
3. Other interviewers open the same interview from their **Interviews** list. Everyone, candidate included, edits the same document live, with named cursors. Ctrl/⌘+Enter runs the code.
4. In the interviewer view, the **Tests** tab lets you add or adjust tests for this interview only. "Save tests" applies them immediately, and the candidate's **Run tests** picks them up. Notes are shared among interviewers and never sent to the candidate.
5. **End interview** freezes the pad for everyone.
6. **Review** (Interviews list, or the button in the pad sidebar) shows the full record of the interview:
   - a summary: duration, time the candidate was connected, run counts, last and best test scores, languages used
   - a timeline of every event, relative to the candidate's start
   - run details: the exact code, console output, and each test's result and error
   - code playback with a slider
   - the final code and notes

### Permissions

| | Admin | Interviewer | Candidate (link) |
|---|---|---|---|
| Manage users (create, disable, reset password, change role) | ✅ | ❌ | ❌ |
| Create and edit problems and tests | ✅ | ✅ | ❌ |
| Delete problems / interviews | ✅ | ❌ | ❌ |
| Create interviews and candidate links, join any interview | ✅ | ✅ | ❌ |
| Edit code, run code and tests | ✅ | ✅ | ✅ (own interview, while active) |
| Add tests to a live interview, notes, end or reopen | ✅ | ✅ | ❌ |
| See hidden tests and notes | ✅ | ✅ | ❌ |
| Review interviews (timeline, runs, playback) | ✅ | ✅ | ❌ |

Infrastructure is configured only through env/secrets and Compose, never from the app: the executor backend, sandbox limits, and the bootstrap admin's credentials.

### Sample problems

Five ready-to-use problems ship with OpenPad, each in JavaScript, TypeScript, Python and Java. They are classic interview questions picked from the problems most often reported from LeetCode and HackerRank interviews, with original descriptions:

| Problem | Level | Classic name | Tests per language | Tests visible to candidate |
|---|---|---|---|---|
| Two Sum | easy | Two Sum | 4 | yes |
| Stock Profit | easy | Best Time to Buy and Sell Stock | 20 | yes |
| Balanced Brackets | medium | Valid Parentheses | 7 | no |
| Count Islands | medium | Number of Islands | 20 | no |
| Trapping Rain Water | hard | Trapping Rain Water | 20 | no |

- **Where they live:** problems are in `server/src/samples.ts`. The 20-test suites are generated by `scripts/generate-sample-tests.py`, with expected values computed by a reference implementation, so every language checks the same cases. They include edge cases and 2 000-element inputs.
- **How they're verified:** the executor test-suite proves, in the real sandbox, that a reference solution passes every test in every language, and that each starter compiles and runs.
- **Upgrades:** new installs get all five. Existing installs receive newly added samples on startup. A sample an admin deleted is not re-created, and interviewer edits are never overwritten.

### Writing tests

| Language | Syntax |
|---|---|
| JS / TS | `test("name", () => { assert.equal(fn(1), 2) })`. `assert.equal` is a deep comparison. Also available: `assert.ok`, `assert.throws`, and `expect(x).toBe / toEqual / toThrow / toBeTruthy`. Async tests are supported. |
| Python | `@test("name")` on a function, with `assert_equal(actual, expected)`, `assert_true`, `assert_raises(Exc, fn, *args)`. Plain `assert` also works. |
| Java | `public class Tests extends TestSuite { public void run() { test("name", () -> assertEquals(expected, actual)); } }`. Arrays are deep-compared. Candidate code must keep `public class Main`, and helper classes go in the same file, non-public. |

Tests run in the same process as the candidate code, appended after it. Line numbers in the candidate's stack traces still match the editor.

## Security model

User code is hostile by assumption.

### Firecracker backend (default): `executor/src/backends/firecracker.ts`, `runners/init.sh`

- **A new microVM per execution**, with its own guest kernel (Firecracker CI build of Linux 6.1). A kernel exploit in user code compromises only a throw-away VM, never the host kernel.
- **No network device at all.** The VM has no virtio-net interface, only loopback, so there is nothing to route, filter, or misconfigure.
- **Disks.** The root filesystem (the runner image as ext4) is attached **read-only** and shared by all VMs. The payload (code + tests) is a read-only virtio-blk device that only guest root can open. Results come back on a separate output device.
- **Inside the guest**, the init (PID 1) mounts `/tmp` as a 64 MB `noexec,nosuid,nodev` tmpfs and hides `/sys`. It sets `ulimit -u` (64, Java 256), `nofile`, `fsize`, and no core dumps. It then sets **no_new_privs** and drops to **uid/gid 65534** (nobody), which clears every capability. Setuid bits are stripped from the image, so nothing can regain root.
- **Limits:** VM memory is the language budget (256 MB, Java 768 MB) plus 96 MB for the guest, with 1 vCPU. There's a wall-clock timeout (10 s, Java 20 s), and the host kills the Firecracker process if the guest doesn't power off. Output is capped.
- **The Firecracker process** runs unprivileged with its built-in seccomp filters, using only `/dev/kvm`. In Compose it lives in a container with a read-only root, non-root uid, **zero capabilities**, no-new-privileges, an internal-only network, and **no Docker socket**. A VM escape still lands in that box, not on the host.
- **Supply chain:** the Firecracker release and guest kernel are pinned and SHA-256 verified by `scripts/build-microvm-assets.sh`.
- **Production hardening:** for multi-tenant scale, wrap Firecracker in its [jailer](https://github.com/firecracker-microvm/firecracker/blob/main/docs/jailer.md), which adds a chroot, its own uid per VM, cgroups, and namespaces. The jailer needs root to set up, so it isn't enabled in this non-root Compose deployment.

### Container backend (`EXECUTOR_BACKEND=docker`): `executor/src/backends/docker.ts`

For hosts without KVM. Each run gets a brand-new container with:
- `--network none` and a read-only rootfs
- uid 65534, `--cap-drop ALL` (bounding set empty), and `no-new-privileges`
- Docker's default seccomp and AppArmor profiles
- a `noexec` tmpfs as the only writable path
- memory with swap disabled, plus pids, CPU, nofile, fsize, time, and output limits

Code goes in via stdin, with no bind mounts. Optionally set `SANDBOX_RUNTIME=runsc` (gVisor) for a user-space kernel. This backend shares the host kernel, and the executor holds the Docker socket, which is root-equivalent. Prefer Firecracker when you can.

### Common to both
- One protocol (`runners/run.sh`): a tar payload goes in, and nonce-framed sections come out. The per-run nonce is deleted before user code starts, so programs can't forge the sandbox protocol.
- **Hidden tests and test results.** In "Run tests" the candidate's code and the tests share a process, so a trusted bootstrap reads the tests and a per-run signing key and deletes both from disk *before* any candidate code runs. The tests are never part of a file or module the candidate's code can read back (`open(__file__)`, `fs.readFileSync`, `arguments.callee`…), and errors in hidden tests are reported without echoing their source. Each result is HMAC-signed: lines the candidate's code writes to the result channel are ignored, Java's `test()` only accepts calls from the `Tests` class, and tests that never report (the program exited early or erased the results) count as failed. Limits: code in the same process can still inspect its own memory (`/proc/self/mem`, Python's `gc`/frames, Java reflection) or redefine equality (`__eq__`, `Object.is`) to fool assertions, and it can always print the arguments the tests pass in. That takes deliberate code, which is visible in the shared editor and stored with every run, so treat test scores as a signal and the code as the record.
- The **executor** is the only component that can start sandboxes. It sits on an `internal: true` network with no published ports and no internet. It accepts one narrow, token-authenticated request (`POST /v1/execute`) and hard-codes all sandbox settings. It has a global concurrency limit and a bounded queue.

### Web application
- The bootstrap admin's credentials come from the infrastructure (env/secrets) as an scrypt hash. Plain-text `ADMIN_PASSWORD` is refused when `NODE_ENV=production`. In-app accounts store scrypt hashes and need passwords of at least 12 characters. Disabling a user, resetting a password, or changing a role signs out all of that user's sessions.
- Roles are enforced on the server for every route and WebSocket. The UI only hides what the server would refuse anyway.
- Collaboration uses the server as the authority. Starter code is seeded only by the server, edits are rejected once an interview ends, and a flooding connection is cut off. Edits may only insert text into the pad's own languages (no other shared types, maps or embeds), each language is capped at 200k characters, and each connection may send at most 4 MB of edits per minute. Cursor labels are set by the server from the connection's real name and role, and a connection can only move its own cursors. Notes and hidden tests are sent only to staff connections.
- Single sign-on uses OIDC with PKCE, single-use browser-bound `state`, a `nonce`, and JWKS-verified ID tokens. Sign-in is restricted to allowed domains (and the Workspace `hd` claim for Google). It is invite-only by default. See [Single sign-on](#single-sign-on-google-workspace).
- **Two-factor for the infrastructure admin:** with `ADMIN_TOTP_SECRET` set, the break-glass login also needs a 6-digit code from an authenticator app (RFC 6238 TOTP, ±30 s clock drift). The code is asked for only after a correct password, so a guesser learns nothing. Each code works once: a replay is refused even within its 30 seconds. Every infra-admin login is logged with `"breakGlass": true`, so you can alert on it (Cloud Logging: `jsonPayload.breakGlass=true`).
- Login has a rate limit (10 per 15 min per IP). It does a constant-time comparison and runs a dummy hash for unknown usernames so timing doesn't reveal them.
- Sessions are 256-bit random tokens, stored only as SHA-256 hashes. Cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` in production. Logout invalidates the session server-side.
- CSRF protection: every mutating API call must send `X-OpenPad: 1` (cross-site forms can't set it, and cross-origin `fetch` would need CORS, which isn't enabled). It must also come from an allowed `Origin`. WebSocket upgrades are Origin-checked too.
- Candidate access uses a 256-bit unguessable capability link (`/pad/<token>`). It's redacted from logs and kept out of `Referer` headers (`no-referrer`). Candidates never see interviewer notes, hidden tests, or internal IDs. **Tests always come from the server's snapshot of the problem**, never from the client. A link stops working `CANDIDATE_LINK_GRACE_HOURS` (default 24) after the interview ends, and **New link** in the interview sidebar replaces it at any time (the old one stops working and a connected candidate is disconnected). `PUBLIC_ORIGIN` is required in production so links and Origin checks never depend on the request's `Host` header.
- Strict CSP (`script-src 'self'`, `frame-ancestors 'none'`, …), HSTS when secure, `nosniff`. Monaco is bundled locally, with no CDN. Problem Markdown is sanitized with DOMPurify.
- Rate limits on runs (30/min per pad, one run in flight per pad) and on WebSocket messages.

### Verifying it

```bash
npm install
./scripts/build-runners.sh && ./scripts/build-microvm-assets.sh
EXECUTOR_BACKEND=firecracker npm test -w executor   # 20 tests inside real microVMs
npm test -w executor                                 # same suite against the container backend
# (the executor suite also proves every sample exercise: reference solution passes all tests, starter compiles, in all 4 languages)
npm test -w server                                   # roles/permissions, auth, SSO (mock IdP), CSRF, candidate data exposure, 3-way Yjs co-editing, review trail
./scripts/test-postgres.sh                           # the same server suite against a throw-away PostgreSQL container
```

The executor suite runs all four languages and tries to break out. It checks the uid, capabilities, and no_new_privs; network access; writes outside `/tmp` and exec from `/tmp`; setuid and `su`; visibility of the Docker socket and host processes; infinite loops; fork bombs; memory exhaustion; output floods; protocol forgery; and, for microVMs, that the guest kernel is not the host's.

## Database

Without configuration, OpenPad stores everything in a SQLite file in the `openpad-data` volume, which is fine for a single server. To use PostgreSQL, set a connection string:

```env
DATABASE_URL=postgres://openpad:PASSWORD@db-host:5432/openpad?sslmode=require
```

The schema is created and migrated automatically on startup. Migrations hold a Postgres advisory lock, so several starting instances don't race. All SQL is portable, so the same code runs on both databases, and CI runs the full server test suite against each.

- **Postgres in a container:** `echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env`, then `docker compose -f docker-compose.yml -f docker-compose.postgres.yml up -d --build`. The database is only reachable on the internal network.
- **Google Cloud SQL:** create a PostgreSQL instance, a database, and a user. Then use either the private IP (`postgres://openpad:PASSWORD@10.x.x.x:5432/openpad?sslmode=require`) or the Cloud SQL Auth Proxy's unix socket (`postgres://openpad:PASSWORD@/openpad?host=/cloudsql/PROJECT:REGION:INSTANCE`).
- URL-encode special characters in passwords, or use a hex password.
- Pool size: `DATABASE_POOL_SIZE` (default 10).

**What is stored for review:**

| Table | Contents |
|---|---|
| `pads` | interview, candidate, problem snapshot, final code per language, notes, status, `created_at` / `started_at` (first candidate join) / `ended_at` |
| `runs` | every execution: who (role + name), language, mode, **exact code**, full result (stdout, stderr, exit code, duration, status, each test's name/pass/error/duration), `passed` / `total` |
| `pad_events` | timeline: created, joined/left (per connection), language switches, test edits (with the tests' content), runs, ended/reopened |
| `code_snapshots` | the shared code over time, stored when it changes, at most every `SNAPSHOT_INTERVAL_MS` (10 s) per language, plus a final snapshot when the interview ends |

The real-time collaboration hub keeps live documents in memory, so run one app instance (the database can still be managed or shared). Candidate data is personal data: decide on a retention period and delete old interviews (an admin action) accordingly.

To run the server tests against Postgres locally, use `./scripts/test-postgres.sh`. It starts and removes a throwaway container.

## Configuration reference

See [`.env.example`](.env.example). Key variables:

| Variable | Default | Purpose |
|---|---|---|
| `PUBLIC_ORIGIN` | request host | Base URL for candidate links and the allowed Origin |
| `DATABASE_URL` | – (SQLite) | PostgreSQL connection string. Empty means SQLite in `DATA_DIR` |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` | `admin` / – | Infrastructure admin login (`npm run hash-password`) |
| `ADMIN_TOTP_SECRET` | – | Two-factor code for that admin (`npm run totp-secret`). Recommended |
| `AUTH_PROVIDERS` | `password` | Enabled login methods: `password`, `oidc`, or `password,oidc` |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | – | OAuth client for single sign-on ([setup](#single-sign-on-google-workspace)) |
| `OIDC_ALLOWED_DOMAINS` | – | Required with SSO: email domains allowed to sign in (Google: Workspace `hd`) |
| `OIDC_ADMIN_EMAILS` | – | SSO users who are always admins |
| `OIDC_AUTO_PROVISION_ROLE` | – (invite only) | `interviewer` to create accounts for anyone in the allowed domains |
| `PASSWORD_LOGIN` | `everyone` | `infra-admin` enforces SSO for staff; only `ADMIN_USERNAME` keeps a password |
| `OIDC_ISSUER` / `OIDC_LABEL` | Google / `Google` | Another OIDC provider and its button text |
| `SESSION_TTL_HOURS` | `12` | Admin session lifetime |
| `COOKIE_SECURE`, `TRUST_PROXY` | prod: `true` / `false` | Settings for running behind a TLS proxy |
| `EXECUTOR_TOKEN` | – | Shared secret between app and executor (≥ 24 chars) |
| `EXECUTOR_BACKEND` | `firecracker` (Compose) | `firecracker` or `docker` |
| `KVM_GID` | – | GID owning `/dev/kvm` (Firecracker backend) |
| `MICROVM_DIR` | `./microvm` | Firecracker binary, kernel, and rootfs images |
| `DOCKER_GID`, `SANDBOX_RUNTIME` | – | Docker backend only: socket GID and optional OCI runtime (`runsc`) |
| `MAX_CONCURRENCY` / `MAX_QUEUE` | `4` / `32` | Executor capacity. Each concurrent VM uses its memory budget plus about 96 MB |
| `SEED_SAMPLE_PROBLEMS` | `true` | Seed two example problems on first start |

## Development

```bash
npm install
./scripts/build-runners.sh && ./scripts/build-microvm-assets.sh
export EXECUTOR_TOKEN=dev-token-dev-token-dev-token

EXECUTOR_BACKEND=firecracker npm run dev:executor      # :7070 (your user needs to be in the kvm group)
ADMIN_PASSWORD=dev-password-123 npm run dev:server      # :8080
npm run dev:web                                         # :5173 (proxies /api to :8080)
```

After changing anything under `runners/`, rebuild both the images and the microVM assets. `npm run typecheck` and `npm test` run across all workspaces. The server and executor are TypeScript run directly by Node 24 (type stripping), so they need no build step.

Layout:
- `server/`: Fastify API, SQLite via `node:sqlite`, Yjs collaboration hub
- `executor/`: sandbox backends and language harnesses
- `runners/`: runner images, the `run.sh` protocol, and the microVM `init.sh`
- `web/`: React + Vite + Monaco + y-monaco

## Single sign-on (Google Workspace)

Interviewers and admins can sign in with Google Workspace (or any OpenID Connect provider) next to the password login. The infrastructure-provisioned admin keeps working with its password, so you always have a way in if the identity provider is misconfigured or down.

**Requirements:** a Google Workspace organization (your company domain). Personal Gmail accounts can't use it: the "Internal" consent screen needs an organization, and OpenPad refuses accounts without a Workspace domain. The OAuth client can only be created in the Cloud console (gcloud can't make this kind of client). It's free.

**1. Create the OAuth client** (Google Cloud console, in a project owned by your Workspace organization):
1. **Google Auth Platform → Branding/Audience**: set the user type to **Internal**. Then only accounts in your Workspace organization can even reach the consent screen.
2. **Clients → Create client → Web application**:
   - Authorized redirect URI: `https://<your domain>/api/auth/oidc/callback`, exactly `PUBLIC_ORIGIN` + `/api/auth/oidc/callback`.
   - Authorized JavaScript origins: not needed.
3. Copy the client ID and secret.

**2. Configure OpenPad** (`.env`, or the Terraform `oidc_*` variables, see [deploy/gcp](deploy/gcp/README.md#single-sign-on)):

```bash
AUTH_PROVIDERS=password,oidc
OIDC_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
OIDC_CLIENT_SECRET=GOCSPX-...
OIDC_ALLOWED_DOMAINS=example.com          # required
OIDC_ADMIN_EMAILS=cto@example.com         # optional: always admin
# OIDC_AUTO_PROVISION_ROLE=interviewer    # optional, see below
```

Restart the app. The login page shows **Sign in with Google** above the password form.

**Who can sign in.** Nobody gets in just by being in your domain unless you choose that:
- **Invite (default):** an admin goes to **Users → Add user → Single sign-on** and enters the person's work email and role. On first sign-in the account is linked to their Google identity (the stable `sub` claim). After that, renaming their email doesn't break it, and a different identity that later claims the same email is refused.
- **`OIDC_ADMIN_EMAILS`:** these people always sign in as admins. Like the bootstrap admin, their role can't be changed in the app.
- **`OIDC_AUTO_PROVISION_ROLE=interviewer`:** anyone in `OIDC_ALLOWED_DOMAINS` gets an interviewer account on first sign-in.

**Enforcing SSO.** Once everyone has moved over, set `PASSWORD_LOGIN=infra-admin` (Terraform: `enforce_sso = true`). In-app password accounts then stop working, including their open sessions, and admins can only add people by email. The login page shows just the SSO button, plus a small **Administrator sign-in with password** link for the infrastructure admin (`ADMIN_USERNAME`), which keeps working as the break-glass account. Protect that account with an authenticator code (`ADMIN_TOTP_SECRET`, see [Security model](#web-application)). Turning the setting off restores password accounts as they were.

Disabling or deleting an SSO user in **Users** signs them out everywhere and blocks them, just like password users. Accounts can be mixed: some people on SSO, some with app passwords, plus the infra admin.

**How it's secured** (`server/src/auth/oidc.ts`):
- Authorization-code flow with **PKCE (S256)**, done server-side with the client secret.
- A single-use `state`, kept in the database with a 10-minute expiry and bound to the browser by an httpOnly cookie. This stops login CSRF and replays.
- A `nonce` that is checked inside the ID token.
- The ID token **signature is verified** against the provider's JWKS (discovered from the issuer), along with issuer, audience/`azp`, expiry, `email_verified`, and the email domain.
- Google only: the Workspace **`hd` claim** must be in `OIDC_ALLOWED_DOMAINS`. A personal Gmail account can't pass this, even one whose address uses your domain.
- After login, the redirect only goes to `/admin…` paths, so it can't be used as an open redirect. The session is the same SameSite=Strict cookie that password logins use.
- `npm test -w server` runs the whole flow against a mock identity provider that signs real RS256 tokens. It covers tampered nonce, signature, audience, issuer and expiry, a replayed or browser-less state, a foreign domain, unverified email, uninvited, disabled and conflicting accounts, and off-site `returnTo` values.

**Other providers** (Okta, Microsoft Entra ID, Keycloak, JumpCloud…): set `OIDC_ISSUER` to the issuer URL (it must serve `/.well-known/openid-configuration`) and `OIDC_LABEL` for the button text. The domain allow-list then applies to the verified `email` claim.

## Roadmap

- Firecracker jailer integration and snapshot-restore for faster cold starts
- a playback timeline of the candidate's edits (the Yjs history already records them)
- more languages (add a runner image plus an entry in `executor/src/languages.ts`)
- SCIM provisioning and group-based roles for SSO

## License

Copyright (c) 2026 Joaquim. All rights reserved. This repository is **source-available, not open source**. You may view the code, but you may not use, run, copy, modify or distribute it without written permission. See [LICENSE](LICENSE).
