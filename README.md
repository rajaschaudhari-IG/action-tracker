# Action Item Tracker

[![Checks](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/ci.yml)
[![Frontend to GitHub Pages](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/pages.yml/badge.svg)](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/pages.yml)
[![Hourly task emails](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/task-emails.yml/badge.svg)](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/task-emails.yml)

One place for the action items that come out of every department meeting: who owns each one (the DRI), when it is due, and where it stands. The tracker emails DRIs on a schedule you set, and their replies land on the task as status notes.

**Open the tracker:** https://rajaschaudhari-ig.github.io/action-tracker/

Runs entirely on free tiers: GitHub Pages, Render, Neon and GitHub Actions.

---

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Repository layout](#repository-layout)
- [Branches and releasing](#branches-and-releasing)
- [Local development](#local-development)
- [Deploying from scratch](#deploying-from-scratch)
- [Environment variables](#environment-variables)
- [Email: schedule and replies](#email-schedule-and-replies)
- [Operations](#operations)
- [Documentation](#documentation)

## Features

**Tracking**
- Items per department with Review date, City, Business, Topic, DRI, Central team DRI, ETA (closure date), Status and Notes.
- Statuses: **Not picked → Picked → Blocked / Deprioritised → Finished**. Deprioritised counts as *on hold*: never overdue and no ETA emails.
- Topic, City and Business are required. **Assigned by** is filled in with whoever adds the item. The ETA defaults to 7 days from today.
- Every status change keeps who, when and an optional note (up to 500 words), so each item has a full history.

**Views**
- **Overview:** open, not picked up, overdue, due today, due soon and recently closed counts, plus a status-by-department table you can drill into.
- **Tracker:** items per person and status, by DRI or Central team DRI.
- **All items:** sortable, groupable table with search and bulk status changes.
- **Board:** drag cards between status columns.
- **By DRI:** each person's open items, most urgent first.
- The same filters on every view: Department, City, Business, DRI, Central team DRI, Status, Review date range and ETA range.

**Email**
- Per-task emails to the DRI on rules you set: *N hours after it is added*, *N days before the ETA*, *N days after the ETA*.
- A daily digest per DRI on the days and at the hour you choose (IST).
- Replies to task emails become status notes. A first line like `Status: Picked` also changes the status.

**Admin**
- Five roles: Admin plus, Admin, Edit plus, Edit and View, each scoped to departments. Permissions are enforced on the server.
- Custom fields, departments and statuses, editable in **Fields & setup**.
- Bulk upload from Excel or CSV, with column mapping and smart matching of dates, departments, cities and statuses.

**Interface**
- Light, dark and system themes; works on phones.

## How it works

```
Browser ──▶ GitHub Pages            static frontend: public/ + shared/core.js
   │
   └──────▶ Render (Node 22 + Express)   JSON API, auth, roles, email
                 │
                 └──▶ Neon Postgres       users · items (JSONB) · settings · contacts · email log

GitHub Actions (hourly) ──▶ POST /api/cron/hourly
   reads email replies → sends due task emails → sends the digest at the chosen hour
```

- The frontend and the API are on different sites, so login uses a bearer token in the browser (not a cookie). The API only answers browsers from `FRONTEND_ORIGIN`.
- `shared/core.js` runs in both the browser and the server, so permissions, due dates and email text never disagree.
- Item values are stored as JSONB, so adding a field is a settings change, not a database migration. Tables are created and upgraded automatically on startup.
- The app runs no background timers, so the free database can sleep. Scheduled work comes from GitHub Actions, which authenticate with a short-lived token GitHub signs for each run.

## Repository layout

```
src/
  server.js         Express app: security headers, CORS, auth, every API route
  db.js             Postgres pool, schema, config migrations, first admin
  validate.js       Validation for config, items, notes, people and passwords
  mailer.js         Digest, per-task emails, reading replies over IMAP
shared/core.js      Roles, permissions, default config, due buckets, email text (browser + Node)
public/
  index.html        Page shell and Content Security Policy
  app.js            The whole UI: views, editor, filters, upload, setup, users
  app.css           Styles, light and dark themes, motion
  theme.js          Applies the saved theme before the first paint
  config.js         API address (rewritten by the Pages workflow)
scripts/            create-admin.js (lockout recovery), send-reminders.js
docs/               Full design and operations documentation
.github/workflows/  ci.yml (checks), pages.yml (frontend deploy),
                    task-emails.yml (hourly email job), daily-reminders.yml (digest on demand)
render.yaml         Render Blueprint for the API
```

## Branches and releasing

| Branch | Purpose |
|---|---|
| `production` | Released code. |
| `production-frontend` | **Live frontend.** A push deploys `public/` and `shared/` to GitHub Pages. |
| `production-backend` | **Live API.** Render deploys from this branch. |
| `development` | **Default branch.** Integration branch; pull requests and Dependabot updates target it, and scheduled workflows run from it (they only call the live API). |
| `development-frontend` | Frontend work (`public/`, `shared/`). |
| `development-backend` | Backend work (`src/`, `scripts/`, `shared/`). |

Flow: `development-frontend` / `development-backend` → `development` → `production`, then fast-forward `production-backend` and `production-frontend` to release. When both sides change, **release the backend first**, because the new frontend may need the new API.

Every push and pull request runs the **Checks** workflow (install, syntax check of every script, validation of the default config).

## Local development

Requires Node 22 or later and a Postgres database (a free Neon branch works well).

```bash
cp .env.example .env      # set DATABASE_URL and ADMIN_* at least
npm install
npm run dev               # http://localhost:3000, restarts on changes
npm run check             # syntax-check every script
```

Locally the API also serves the frontend, so there is nothing else to run. The first start creates the Admin plus from `ADMIN_EMAIL` / `ADMIN_PASSWORD`, who must set a new password at first login.

## Deploying from scratch

About 25 minutes, all free.

1. **Neon:** create a project in AWS Asia Pacific (Singapore). Click **Connect**, turn on **connection pooling** and copy the connection string.
2. **Render:** New → **Blueprint** → pick this repository. It creates the API from `render.yaml` on the `production-backend` branch. Fill in `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` (temporary), `FRONTEND_ORIGIN` (`https://<user>.github.io`) and `APP_URL` (the Pages address, used in email links). Wait until it is **Live**.
3. **GitHub:** in Settings → **Pages**, set Source to **GitHub Actions**. In Settings → Environments → **github-pages**, allow the `production-frontend` branch to deploy. In Settings → Secrets and variables → Actions → **Variables**, add `API_URL` = the Render address.
4. **Publish the frontend:** push to `production-frontend`, or run *Frontend to GitHub Pages* from the Actions tab. Open the site and log in.
5. **Email:** turn on 2-Step Verification for the sending Gmail account, create an [App Password](https://myaccount.google.com/apppasswords), and set `SMTP_USER` and `SMTP_PASS` on Render. Test with *Hourly task emails* → Run workflow.

Notes:
- On a free GitHub account, Pages needs a **public** repository. No secrets are in the code; they live on Render.
- GitHub pauses scheduled workflows after 60 days without commits and emails you first. Re-enable them from the Actions tab, or push a commit.
- Render's free service sleeps after 15 minutes idle, so the first visit after a quiet spell takes about a minute. The loading screen says so.

## Environment variables

Set on Render (production) or in `.env` (local). See [`.env.example`](.env.example).

| Variable | Required | Purpose |
|---|:-:|---|
| `DATABASE_URL` | ✅ | Postgres connection string (Neon, pooled) |
| `FRONTEND_ORIGIN` | ✅ in production | Sites allowed to call the API, comma-separated |
| `APP_URL` | ✅ in production | Where people open the tracker; used in email links |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` | first start | Creates the first Admin plus when there are no users |
| `CRON_GITHUB_REPO` | for scheduled email | `owner/repo` whose workflows may call the cron endpoints |
| `CRON_GITHUB_REPO_ID` | optional | The repository's numeric id; also checked, so a renamed or re-created repo can't take over |
| `CRON_SECRET` | optional | Shared secret alternative for calling the cron endpoints |
| `SMTP_USER`, `SMTP_PASS` | for email | Gmail address and App Password; also used to read replies |
| `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM` | optional | Another SMTP server or sender name |
| `MAIL_RELAY_SECRET` | on Render free | Render's free plan blocks SMTP. With this set, emails are queued and a Google Apps Script in the sending account ([docs/mail-relay.gs](docs/mail-relay.gs)) collects and sends them every hour. `SMTP_USER` stays the sending address; `SMTP_PASS` is then only used to read replies |
| `MAIL_ALLOWED_DOMAINS` | optional | e.g. `company.com`: contacts may only have emails in these domains |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS` | optional | Read replies from a different inbox |
| `IMAP_AUTHSERV_ID` | optional | Server whose `Authentication-Results` are trusted; defaults to `mx.google.com` |
| `APP_TIMEZONE` | optional | Defaults to `Asia/Kolkata` |
| `PORT`, `NODE_ENV` | optional | Defaults to `3000`, `development` |

## Email: schedule and replies

- **Schedule:** Fields & setup → **Reminders**. Add or remove per-task email rules, pick the hour emails go out, and choose the digest days. Finished and on-hold items get no ETA emails.
- **Delivery:** the hourly `task-emails.yml` workflow calls the API, which reads replies, sends what is due and records every email, so nothing is sent twice.
- **One email per review:** a DRI gets one email listing all their tasks from the same review date (and the same reminder, e.g. *due tomorrow*). The "new task" email waits until N hours after the last task of that review was added, so a whole meeting goes out together. A single task still gets its own email.
- **Replying to a collated email:** one line per task, starting with its tag, e.g. `#1a2b3c4d Picked - started on this`.
- **Replies:** each single-task email's subject carries a tag like `[#1a2b3c4d]`. A reply is added to the item as a note, marked *email reply* in its history, only if Gmail verified the sender (DMARC or DKIM) and the sender is the task's DRI, Central team DRI or whoever added it. A `Status:` line follows the same role rules as the app. Auto-replies and messages over 1 MB are skipped. Replies to the daily digest are not captured.
- **Limits:** at most 150 task emails per run and 350 in any 24 hours, so the digest always fits under Gmail's daily limit.

## Operations

| Task | How |
|---|---|
| Send the digest now | Reminders → **Email all now**, or Actions → *Daily DRI reminders* → Run workflow |
| Locked out of every Admin plus account | `node scripts/create-admin.js you@company.com "Your Name" "<a long temporary password>"` with `DATABASE_URL` set |
| Send today's digest from a terminal | `npm run reminders -- --force` |
| Check the API is up | `GET /healthz` returns `{"ok":true}` |

## Documentation

The full guide covers roles and permissions, the data model, the API reference, bulk upload rules, security and troubleshooting: **[docs/ACTION_ITEM_TRACKER.md](docs/ACTION_ITEM_TRACKER.md)**

Security reports: see [SECURITY.md](SECURITY.md).
