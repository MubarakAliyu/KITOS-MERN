# KITOS 2.0 — Kids In Tech Operating System

The learning management system behind **Kids In Tech**, a STEM programme by
[StarNova Labs](https://www.starnovalabs.com) that teaches coding to children aged 8–18 through
bootcamps in Birnin Kebbi and Sokoto, Nigeria. Three cohorts have completed and more than 111 students
have been trained.

KITOS supports the online half of that: courses and lessons, live and hybrid sessions, attendance,
assignments and quizzes, certificates, parent payments, and chat — with child-safety and parental
consent built into the server rather than bolted onto the interface.

It is also the case study for the GoMyCode MSc checkpoint **Cloud-Based Web System Design**.

## Submission

| | |
|---|---|
| **Live URL** | _pending deployment_ — the Vercel project URL goes here |
| **API URL** | _pending deployment_ — the Render service URL goes here |
| **Repository** | https://github.com/MubarakAliyu/KITOS-MERN |
| **Checkpoint** | GoMyCode MSc Software Engineering — *Cloud-Based Web System Design* |
| **Report** | [`docs/REPORT-SUBMISSION.md`](docs/REPORT-SUBMISSION.md) |
| **Demo script** | [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md) |

**Demo accounts.** The deployed site is seeded with one account per role — administrator,
instructor, parent and student. The student signs in with an **admission number**
(`KIT/26/001`), not an email, because children on this platform are not required to have one.
Credentials are supplied with the submission rather than printed here: the demo administrator can
read every child's record, so they do not belong in a public repository.

**First load takes 30–50 seconds.** The API is on Render's free tier and sleeps after about fifteen
minutes idle; the site shows a "Waking the server…" notice while it wakes. Every request after that
is normal.

> **Status.** All three batches are built. Batch 3 — real-time chat, payments, admin analytics and
> deployment preparation — is complete in code and **not yet deployed**: that needs accounts only
> the author can create. [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) has the remaining steps and a
> 25-row production test report, with every row left ⏳ until it has actually been run.
> See [`docs/PROGRESS.md`](docs/PROGRESS.md).

---

## The problem

Learning stops when a bootcamp ends. Online sessions run on scattered tools, parents have no single
view of their child's progress, attendance and payments, and children's data is handled without the
enforced consent the Nigeria Data Protection Act 2023 requires.

A frontend for all of this already existed — about 60 screens across four roles — but it ran entirely
on mock data, and the PHP backend behind it could not be deployed: its JWT signature verification was
disabled, its secrets were hard-coded, and its field names disagreed with the frontend.

**KITOS 2.0 keeps that frontend exactly as designed and replaces the backend.**

## Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js 16, React 19, Tailwind v4, NextAuth | Already built and complete (ADR-001) |
| API | Node.js 22, Express 5 | Matches the frontend's language; one set of conventions |
| Database | MongoDB Atlas via Mongoose 8 | Replica set, so multi-document transactions are available |
| Validation | Zod | Runtime validation on every body, param and query |
| Auth | `jsonwebtoken` HS256, bcrypt cost 12 | Verified on every request, with a token version for revocation |
| Real-time | Socket.IO 4 | Batch 3 |
| Tests | Vitest, Supertest, `mongodb-memory-server`, Playwright, axe | |
| Hosting | Vercel (client) · Render (API) · Atlas (data) | Batch 3 |

JavaScript throughout, not TypeScript: the frontend is JavaScript, and matching it keeps one set of
conventions (ADR-003).

## Layout

```
KITOS-MERN/
├── client/              Next.js frontend — retained design, see client/README.md
│   ├── e2e/             Playwright: smoke, journeys, and axe over every screen
│   ├── public/brand/    KIT and StarNova logo files (built, not hand-made)
│   ├── scripts/         prepare-brand, screenshots, certcheck, layoutcheck
│   └── src/
├── server/              Express 5 API
│   ├── scripts/         db-local.mjs — a local MongoDB replica set
│   ├── src/
│   │   ├── config/      env (zod), db, permissions, constants
│   │   ├── controllers/ unpack the request, call one service, respond
│   │   ├── services/    every business rule lives here
│   │   ├── models/      one file per collection
│   │   ├── middleware/  authenticate, requirePermission, validate, rateLimit, error
│   │   ├── routes/      the frontend's contract, path for path
│   │   ├── lib/         tokens, numbering, pagination, mailer, audit, serialize
│   │   └── seed/        the demo world
│   └── test/            Vitest + Supertest
├── docs/                PRD, API, decisions, progress, screenshots
└── .github/workflows/   CI
```

Requests flow **route → controller → service → model**. Controllers hold no business logic and
services never see `req`, so every rule is testable without an HTTP layer.

## Running it locally

Node 22 and npm. Nothing else — no Atlas account, no SMTP, no Flutterwave keys.

```bash
npm --prefix server install
npm --prefix client install
```

Copy the example environments and fill them in:

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env.local
```

For a local run, `server/.env` needs only:

```
MONGODB_URI=mongodb://127.0.0.1:27027/?directConnection=true
JWT_SECRET=<32+ characters, e.g. openssl rand -base64 48>
```

and `client/.env.local`:

```
NEXTAUTH_URL=http://localhost:3004
NEXTAUTH_SECRET=<openssl rand -base64 32>
NEXT_PUBLIC_API_URL=http://localhost:4000
```

Then, in three terminals:

```bash
npm run db:local     # MongoDB replica set on :27027, data kept in server/.local
npm run seed         # the demo world
npm run dev          # API on :4000 and client on :3004
```

Open <http://localhost:3004>.

A replica set rather than a plain `mongod` because KITOS uses transactions — a parent adding a child
writes three records that only make sense together. The first run downloads a MongoDB binary.

### Demo accounts (development only)

| Role | Sign in with | Password |
|---|---|---|
| Admin | `admin@kidsintech.school` | `KIT@admin2025` |
| Instructor | `instructor@kidsintech.school` | `KIT@teach2025` |
| Parent | `parent@kidsintech.school` | `KIT@parent2025` |
| Student | `KIT/26/001` | `KIT@learn2025` |
| Forced-reset demo | `amina@gmail.com` | `default1234` |

Students sign in with an **admission number**, everyone else with an email address.

Two seeded accounts exist to exercise the unhappy paths: `KIT/26/003` is deactivated, and `KIT/26/008`
has no parental consent on record, so neither can sign in.

**These passwords are published — this table is the whole of their secrecy.** They are for a
database on your own machine, and two guards keep them off a live one:

- **The destination.** The seed refuses to run against a database that is not on this machine —
  any `mongodb+srv://` URI, or a `mongodb://` host that is not loopback — unless
  `NODE_ENV=production`. This exists because the other guard is not enough on its own: a seed run
  against Atlas with `NODE_ENV` unset takes the development branch, ignores the passwords it was
  given, and writes the table above to a live site, reporting success. `NODE_ENV` is a thing
  someone forgets; the host in the connection string is a fact about where the data is going.
- **The credentials.** With `NODE_ENV=production` the seed additionally requires
  `ALLOW_DEMO_SEED=true` and `DEMO_ADMIN_PASSWORD`, `DEMO_STAFF_PASSWORD` and
  `DEMO_FAMILY_PASSWORD`, each at least 10 characters. It then writes them to a git-ignored
  `docs/DEMO-ACCOUNTS.md` rather than printing them, so they are not left in a terminal scrollback.

Whichever ran, the summary says which: `DEMO_*_PASSWORD environment variables`, or `development
defaults (client/src/HANDOFF.md)`. On a deployed site that line is the difference between a seeded
demo and a public one — `docs/DEPLOYMENT.md` step 8 has the full command.

### Email without a mail server

With no SMTP configured, messages are written to `server/.local/outbox/*.eml`. A password-reset link
can be read straight off disk.

## Scripts

From the repository root:

| Command | What it does |
|---|---|
| `npm run dev` | API and client together |
| `npm run db:local` | Local MongoDB replica set |
| `npm run seed` | Recreate the demo world |
| `npm test` | Server test suite |
| `npm run lint` | Lint both packages |
| `npm run build` | Production build of the client |

In `client/`: `npm run brand` rebuilds `public/brand/` from the master logo files, and
`npm run test:e2e` runs the Playwright suite against a running stack.

`npm run test:e2e:minimal` runs the one spec that needs an **empty** database and re-seeds for
itself, so run it last — it clears the fixtures the other specs read (ADR-042).

## Testing

```bash
npm test                                   # 700 server tests
npm --prefix server run test:coverage      # coverage; services are at 85%
npm --prefix client run test:e2e           # smoke, journeys, edits and axe — desktop and Pixel 7
npm --prefix client run test:e2e:minimal   # a new centre's first day, from an empty database
npm --prefix client run axe:sweep          # the accessibility census, grouped by cause
npm --prefix client run lighthouse         # against a production build; see the script's note
```

The server suite starts its own in-memory MongoDB replica set, so it needs nothing running — and it
is a replica set rather than a standalone so that transactions behave as they do on Atlas. It covers
sign-in by both identifiers, the forced-reset flow, forged `alg:none` and tampered tokens, expiry,
revocation after a password change or deactivation, the permission matrix against every role,
ownership checks, admission-number uniqueness under 50 parallel creates, Mongo operator injection,
the chat allow-list pair by pair, socket handshake rejection, webhook authentication, and a payment
confirmed twice at once.

The end-to-end suite needs the stack running and exercises the real API, not mocks. Point it at a
deployed site with `E2E_BASE_URL` and `E2E_API_URL`.

## Security and child safety

- JWT HS256, **always verified**, with the algorithm pinned so an `alg: "none"` token is rejected
  rather than trusted — the defect that made the legacy API undeployable.
- A `token_version` claim checked on every request, so a password change or a deactivation ends
  existing sessions immediately rather than in 24 hours.
- bcrypt cost 12. Reset tokens are stored only as a SHA-256 hash, single use, 30 minutes.
- One permission matrix (PRD §10.1) plus ownership checks in services. Hiding a control in the
  interface is not security.
- Zod on every input; MongoDB operator keys stripped before anything reaches a query.
- A child's account is `pending` until a parent's consent is recorded, and a pending child cannot sign
  in. The consent row keeps the version, scopes, time, IP and user agent as evidence.
- No email address is required of a student. **Student-to-student chat is refused by the API** with
  403 — an allow-list of role pairs re-checked on every send, not a hidden button. A parent reads
  their child's conversations and cannot write in them.
- Every admin mutation and security event writes an append-only `activity_logs` row.
- Secrets only in the environment. `npm audit --omit=dev` reports zero vulnerabilities.

## Documentation

| Document | What it covers |
|---|---|
| [`docs/PRD.md`](docs/PRD.md) | The source of truth: scope, data model, API, security |
| [`docs/API.md`](docs/API.md) | Every implemented endpoint, with shapes and errors |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Numbered ADRs, including the open questions |
| [`docs/PROGRESS.md`](docs/PROGRESS.md) | What each batch delivered, and what is deferred |
| [`docs/LAB-PHASES.md`](docs/LAB-PHASES.md) | GoMyCode checkpoint coverage |
| [`docs/PROJECT-REPORT.md`](docs/PROJECT-REPORT.md) | The full written report |
| [`CLAUDE.md`](CLAUDE.md) | Build instructions and standing rules |

Where the PRD and a batch prompt disagree, the PRD wins, and the conflict is recorded as an ADR.

## Known limitations

Measured, not estimated. The longer versions are in
[`docs/PROGRESS.md`](docs/PROGRESS.md) and [`docs/DECISIONS.md`](docs/DECISIONS.md).

- **Not yet deployed.** Everything is built; the hosting needs accounts only the author can
  create. [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) lists the remaining steps, and its 25-row
  production test report is entirely ⏳ — no row is ticked that has not been run.
- **Payments run in Flutterwave test mode** (ADR-036). No real money moves. With no key configured
  the gateway simulates, so the four-step flow works offline and in CI with no account, and such a
  receipt says "DEMONSTRATION PAYMENT" on its face.
- **The light theme does not meet WCAG AA for text contrast** (ADR-037). It had never been scanned
  until Batch 3; the full sweep found about 330 failing nodes across 47 colour pairs. The cause is
  structural — text sits on pale tints of the brand colours, where even `--text-secondary` falls to
  4.33:1 — so it needs a palette decision rather than a patch, and the product owner has kept the
  retained design. Contrast is therefore enforced on the dark theme, which is the default and
  passes; the light theme is still checked for every other serious and critical rule. Reproduce the
  census with `npm run axe:sweep`.
- **The brand palette carries documented contrast exemptions** (ADR-020, ADR-029, ADR-037) — chiefly
  white on the emerald `#10B981` at 2.53:1. Accepted brand decisions, matched by exact colour pair
  per node, so anything else still fails CI.
- **Hausa ships unreviewed** by a native speaker (ADR-034) and covers interface chrome only. English
  is the default.
- **The free tier sleeps.** The first request after ~15 minutes idle takes 30–50 seconds; the client
  shows a "Waking the server…" notice so it reads as a cold start rather than a hang.
- **Socket.IO runs on a single instance.** A second would need a Redis adapter, or chat would reach
  only the users connected to the same one.

## Licence and credits

Built for **Kids In Tech**, a programme of **StarNova Labs**.
Owner: Aliyu Mubarak, Founder and CEO.
