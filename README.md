# Action Item Tracker

[![Checks](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/ci.yml)
[![Frontend to GitHub Pages](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/pages.yml/badge.svg)](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/pages.yml)
[![Hourly task emails](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/task-emails.yml/badge.svg)](https://github.com/rajaschaudhari-IG/action-tracker/actions/workflows/task-emails.yml)

One place for the action items that come out of every department meeting: who owns each one (the DRI), when it is due, and where it stands. The tracker emails DRIs on a schedule you set, and their replies land on the task as status notes.

**Open the tracker:** https://rajaschaudhari-ig.github.io/action-tracker/

Everything runs on free plans: GitHub Pages, Render, Neon, GitHub Actions, and Google Apps Script with Gmail. Nothing expires and nothing is billed.

---

## Contents

- [Features](#features)
- [What it is built with](#what-it-is-built-with)
- [How it works](#how-it-works)
- [How email works](#how-email-works)
- [Repository layout](#repository-layout)
- [Branches and releasing](#branches-and-releasing)
- [Local development](#local-development)
- [Deploying from scratch](#deploying-from-scratch)
- [Environment variables](#environment-variables)
- [Security in short](#security-in-short)
- [Operations](#operations)
- [Troubleshooting email](#troubleshooting-email)
- [Documentation](#documentation)

## Features

**Tracking**
- Items per department with Review date, City, Business, Topic, DRI, Central team DRI, ETA (closure date), Status and Notes.
- Statuses: **Not picked → Picked → Blocked / Deprioritised → Finished**. Deprioritised counts as *on hold*: never overdue and no ETA emails.
- Topic, City and Business are required. **Assigned by** is filled in with whoever adds the item. The ETA defaults to 7 days from today.
- **DRI and Central team DRI are picked from a dropdown** of the app's users (full names), so every task email finds the right person. Several people can be picked; each shows as a chip you can remove.
- Every status change keeps who, when and an optional note (up to 500 words), so each item has a full history.

**Views**
- **Overview:** open, not picked up, overdue, due today, due soon and recently closed counts, plus a status-by-department table you can drill into.
- **Tracker:** items per person and status, by DRI or Central team DRI.
- **All items:** sortable, groupable table with search, bulk status changes and Copy as CSV.
- **Board:** drag cards between status columns.
- **By DRI:** each person's open items, most urgent first.
- The same filters on every view: Department, City, Business, DRI, Central team DRI, Status, Review date range and ETA range.

**Email**
- Per-task emails to the DRI on rules you set: *N hours after it is added*, *N days before the ETA*, *N days after the ETA*.
- **One email per action item, Not picked only:** every automatic email is about one task, and only tasks still *Not picked* get one. Picked, Blocked, Deprioritised and Finished tasks get none.
- A daily reminder on the days and at the hour you choose (IST): one email per Not picked task to its DRI. Central team DRIs get no automatic emails. At most 140 a day.
- Replies to task emails become status notes. A first line like `Status: Picked` also changes the status.
- Sent from the Google Workspace account in `SMTP_USER` (currently rajas.chaudhari@impactguru.com). In that Gmail, tracker emails and replies get the label **Action tracker**; nothing is ever deleted.

**Admin**
- **Central team DRI tags:** in Users & roles, give each person a Central team DRI; it is filled in on every item where they are DRI (existing ones without one, and every new, edited or uploaded one). Central team DRIs get no automatic emails.
- Four roles: Admin plus (everything, plus users and setup), Admin (adds, edits and deletes items everywhere), Edit (their departments: status, status notes and the Notes field) and View (their departments, read only). Edit and View can be given All departments. Permissions are enforced on the server.
- Custom fields, departments, statuses and the email schedule, editable in **Fields & setup**.
- Bulk upload from Excel or CSV, with column mapping and smart matching of dates, departments, cities and statuses.

**Interface**
- Light, dark and system themes; works on phones.

## What it is built with

| Part | Technology | Where it runs |
|---|---|---|
| Frontend | Plain HTML, CSS and JavaScript (no framework, no build step). SheetJS reads Excel files in the browser. IBM Plex fonts. | GitHub Pages |
| API | Node.js 22, Express 4, helmet (security headers), express-rate-limit, bcryptjs (passwords), pg (Postgres), dotenv | Render, free web service, Singapore |
| Database | PostgreSQL 16 | Neon, free plan, Singapore |
| Shared logic | `shared/core.js`: roles, permissions, due dates, email text; the same file runs in the browser and on the server | Both |
| Scheduler | GitHub Actions cron, every hour at :05 | GitHub |
| Sending email | Google Apps Script (`docs/mail-relay.gs`) sending with GmailApp from the sending account | Google, in the sending account |
| Reading replies | imapflow + mailparser over Gmail IMAP, with a Google App Password | Render |
| Direct SMTP (optional) | nodemailer, used only when the outbox is off (a host that allows SMTP) | Render |
| Checks | GitHub Actions `ci.yml`; Dependabot for updates | GitHub |

## How it works

```
 Browser ──▶ GitHub Pages ............ the page: public/ + shared/core.js
    │
    └─────▶ Render: Node + Express ... JSON API, login, roles, email logic
                 │
                 └──▶ Neon Postgres .. users · items (JSONB) · settings · contacts
                                       · email log · mail outbox · sessions

 GitHub Actions, hourly ──▶ POST /api/cron/hourly
     1. reads replies from Gmail (IMAP) and adds them to tasks
     2. works out which task emails are due and queues them
     3. queues the daily digest once the chosen hour has passed

 Apps Script in the sending Google account, hourly ──▶ POST /api/relay/claim
     takes the queued emails, sends them with Gmail, reports back (POST /api/relay/done),
     and labels the threads "Action tracker"
```

- **Login:** the frontend and the API are on different sites, so login uses a bearer token kept in the browser (not a cookie). The server stores only a SHA-256 hash of it. The API answers browsers only from `FRONTEND_ORIGIN`.
- **One set of rules:** `shared/core.js` runs in both the browser and the server, so permissions, due dates and email text never disagree.
- **Flexible fields:** item values are stored as JSONB, so adding a field is a settings change, not a database migration. Tables are created and upgraded automatically on startup.
- **No timers in the app:** the API runs no background jobs, so the free service and database can sleep. Scheduled work is started from outside: GitHub Actions (with a token GitHub signs for each run) and the Apps Script (with `MAIL_RELAY_SECRET`).
- **Sleeping service:** Render's free service sleeps after 15 minutes idle. The first visit, hourly job or script call after a quiet spell wakes it (about a minute); every caller retries.

## How email works

**Why there is a relay.** Render's free plan blocks outgoing SMTP, and the organisation's Google Workspace doesn't allow Apps Script web apps to be reached from outside. So the tracker never sends email itself. It writes each email to the `mail_outbox` table, and an Apps Script that runs inside the sending account comes and collects them. The script calls the tracker, never the other way round, so it needs no public address.

**Step by step**
1. Every hour at :05, GitHub Actions (`task-emails.yml`) calls `POST /api/cron/hourly`.
2. The API reads unread replies in the `SMTP_USER` inbox over IMAP (port 993, not blocked) and adds them to tasks.
3. It works out which task emails are due from the rules in **Fields & setup → Reminders**, groups them per DRI and review date, and puts them in `mail_outbox`. It records each one in `item_mails`, so nothing is sent twice.
4. On digest days, once the chosen hour has passed, it queues one email per Not picked task (at most 140) and records the day in `reminder_runs`.
5. About once an hour, the Apps Script's time trigger runs `relay()`. It calls `POST /api/relay/claim` with `MAIL_RELAY_SECRET` and gets up to 40 emails. It sends each with `GmailApp.sendEmail` (sender name, Reply-To and the HTML version included) and reports which were sent or failed with `POST /api/relay/done`. It repeats until the queue is empty or 4 minutes have passed.
6. The script then adds the Gmail label **Action tracker** to the tracker's threads (sent emails and replies). It only adds a label; nothing is moved, archived or deleted.

So an email goes out within about an hour of when it is due (up to two in the worst case).

**Reliability**
- A batch the script took but never reported back on is offered again after 20 minutes.
- An email that fails 5 times is set aside and counted as `gaveUp` in the hourly result.
- Outbox rows are deleted after 30 days.
- Two hourly runs never overlap (a Postgres advisory lock).

**Schedule** (Fields & setup → Reminders)
- Add or remove per-task rules, pick the hour emails go out, and choose the digest days.
- Finished and on-hold items get no ETA emails.
- "After N hours" emails can go at any hour; one missed by more than 45 hours is dropped.

**One email per task**
- Each email is about one task and carries its tag, e.g. `[#1a2b3c4d]`, in the subject.
- Only tasks whose status is still *Not picked* (or blank) get emails. Once someone picks it up, blocks, deprioritises or finishes it, the emails stop.

**Replies**
- Reply to a single-task email with the update. A first line like `Status: Picked` also changes the status.
- Replies to older collated emails (tagged `[#review]`) still work: one line per task, starting with its tag, e.g. `#1a2b3c4d Picked - started on this`.
- A reply counts only if all of these hold:
  - Gmail verified the sender (DMARC or DKIM in `Authentication-Results`).
  - The sender is the task's DRI, Central team DRI or whoever added it.
  - It is unread and less than 14 days old.
- A status change follows the same role rules as the app, and can't go back to *Not picked*.
- Auto-replies and messages over 1 MB are skipped. Each handled reply is marked read. At most 40 replies are read per run.
- Replies to the daily reminders work the same way, since each one is about a single task.

**Limits:** at most 150 task emails per run and 350 in any 24 hours, so the digest still fits under Gmail's daily sending limit.

**Without the relay:** if you host the API somewhere that allows SMTP, leave `MAIL_RELAY_SECRET` empty and set `SMTP_PASS`; the API then sends directly with nodemailer through Gmail SMTP.

## Repository layout

```
src/
  server.js         Express app: security headers, CORS, login, cron and relay endpoints, every API route
  db.js             Postgres pool, schema (auto-created), config upgrades, first admin
  validate.js       Validation for config, items, notes, people and passwords
  mailer.js         Task emails, digest, outbox for the relay, reading replies over IMAP, the hourly run
  mailhtml.js       The HTML email template (dark grey header with a yellow stripe, grey page, a card per task, colour-coded ETA); text stays as a fallback
shared/core.js      Roles, permissions, default config, due buckets, email text (browser + Node)
public/
  index.html        Page shell and Content Security Policy
  app.js            The whole UI: views, editor (DRI dropdown), filters, upload, setup, users, reminders
  app.css           Styles, light and dark themes, motion
  theme.js          Applies the saved theme before the first paint; refuses to run inside a frame
  config.js         API address (rewritten by the Pages workflow)
scripts/            create-admin.js (lockout recovery), send-reminders.js (digest from a terminal)
docs/
  ACTION_ITEM_TRACKER.md   Full guide
  mail-relay.gs            The Apps Script that sends the emails (a copy of the code in the Apps Script project)
.github/workflows/  ci.yml (checks), pages.yml (frontend deploy),
                    task-emails.yml (hourly email job), daily-reminders.yml (digest on demand)
render.yaml         Render Blueprint for the API
SECURITY.md         How secrets are handled; how to report a problem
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

Every push and pull request runs the **Checks** workflow: install, a syntax check of every script, and validation of the default config.

`docs/mail-relay.gs` is not deployed by any of this. After changing it, paste it into the Apps Script project and save.

## Local development

Requires Node 22 or later and a Postgres database (a free Neon branch works well).

```bash
cp .env.example .env      # set DATABASE_URL and ADMIN_* at least
npm install
npm run dev               # http://localhost:3000, restarts on changes
npm run check             # syntax-check every script
```

Locally the API also serves the frontend, so there is nothing else to run. The first start creates the Admin plus from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (12+ characters), who must set a new password at first login. Leave the email settings empty unless you want to test email.

## Deploying from scratch

About 40 minutes, all free.

1. **Neon:** create a project in AWS Asia Pacific (Singapore). Click **Connect**, turn on **connection pooling** and copy the connection string.
2. **Render:** New → **Blueprint** → pick this repository. It creates the API from `render.yaml` on the `production-backend` branch. Fill in:
   - `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_NAME`
   - `ADMIN_PASSWORD` (temporary, 12+ characters)
   - `FRONTEND_ORIGIN` (`https://<user>.github.io`)
   - `APP_URL` (the Pages address, used in email links)

   Wait until it is **Live**.
3. **GitHub settings:**
   - Settings → **Pages**: set Source to **GitHub Actions**.
   - Settings → Environments → **github-pages**: allow the `production-frontend` branch to deploy.
   - Settings → Secrets and variables → Actions → **Variables**: add `API_URL` = the Render address.
4. **Publish the frontend:** push to `production-frontend`, or run *Frontend to GitHub Pages* from the Actions tab. Open the site and log in.
5. **Email: reading replies.**
   - Turn on 2-Step Verification for the sending Google account.
   - Create an [App Password](https://myaccount.google.com/apppasswords).
   - On Render, set `SMTP_USER` (the address) and `SMTP_PASS` (the App Password).
6. **Email: sending.**
   1. Make a long random secret (40 characters).
   2. Create a project at [script.google.com](https://script.google.com) while signed in as the sending account.
   3. Paste [docs/mail-relay.gs](docs/mail-relay.gs) into it, and set `API` at the top to the Render address.
   4. In Project Settings → Script Properties, add `RELAY_SECRET` = the secret.
   5. On Render, set `MAIL_RELAY_SECRET` = the same secret.
   6. In the editor, run `setup` once and allow the permissions: send email as you, connect to an external service, run on a schedule, manage Gmail labels.
7. **Test:** Actions → *Hourly task emails* → Run workflow. Its log shows `outbox.waiting`. Within the hour, the Apps Script's Executions page shows "Sent N email(s)".

Notes:
- On a free GitHub account, Pages needs a **public** repository. No secrets are in the code; they live on Render and in the Apps Script's properties.
- GitHub pauses scheduled workflows after 60 days without commits and emails you first. Re-enable them from the Actions tab, or push a commit.
- Render's free service sleeps after 15 minutes idle, so the first visit after a quiet spell takes about a minute. The loading screen says so.

## Environment variables

Set on Render (production) or in `.env` (local). See [`.env.example`](.env.example).

| Variable | Required | Purpose |
|---|:-:|---|
| `DATABASE_URL` | ✅ | Postgres connection string (Neon, pooled) |
| `FRONTEND_ORIGIN` | ✅ in production | Sites allowed to call the API, comma-separated |
| `APP_URL` | ✅ in production | Where people open the tracker; used in email links |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` | first start | Creates the first Admin plus when there are no users (password 12+ characters) |
| `CRON_GITHUB_REPO` | for scheduled email | `owner/repo` whose workflows may call the cron endpoints |
| `CRON_GITHUB_REPO_ID` | optional | The repository's numeric id; also checked, so a renamed or re-created repo can't take over |
| `CRON_SECRET` | optional | Shared-secret alternative for calling the cron endpoints |
| `SMTP_USER` | for email | The sending address. Emails come from it, replies go to it |
| `SMTP_PASS` | for replies | Google App Password: reads replies over IMAP (and sends over SMTP when the relay is off) |
| `MAIL_RELAY_SECRET` | on Render free | Turns on the outbox. Must equal `RELAY_SECRET` in the Apps Script (24+ characters) |
| `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM` | optional | Another SMTP server or sender (direct sending only) |
| `MAIL_ALLOWED_DOMAINS` | optional | e.g. `company.com`: contacts may only have emails in these domains |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS` | optional | Read replies from a different inbox |
| `IMAP_AUTHSERV_ID` | optional | Server whose `Authentication-Results` are trusted; defaults to `mx.google.com` |
| `APP_TIMEZONE` | optional | Defaults to `Asia/Kolkata` |
| `PORT`, `NODE_ENV` | optional | Defaults to `3000`, `development` |

The Apps Script has one setting of its own: Script Property `RELAY_SECRET`.

## Security in short

- Passwords are hashed with bcrypt; login tokens are random, and only their hash is stored.
- Logins are rate-limited per IP and per account; request sizes are limited; a strict Content Security Policy is sent.
- Every permission is checked on the server, per role and department.
- The cron endpoints accept only a GitHub-signed token from this repository's two email workflows, run on a schedule or by hand from `development` or `production`. They return counts only, because Actions logs are public.
- The relay endpoints need `MAIL_RELAY_SECRET`, compared in constant time and rate-limited.
- Email replies are trusted only when Gmail verified the sender and the sender owns the task.
- Only an Admin can change a contact's email or phone once saved, so task emails can't be quietly redirected.

Details: [SECURITY.md](SECURITY.md) and §11 of the full guide.

## Operations

| Task | How |
|---|---|
| Send the digest now | Reminders → **Email all now** (it goes out on the script's next run) |
| Send everything queued right away | Apps Script project → select `relay` → **Run** |
| See whether emails went out | GitHub → Actions → *Hourly task emails* → latest run (`outbox.waiting`, `sent24h`, `gaveUp`); Apps Script → **Executions** |
| Change the email schedule | Fields & setup → **Reminders** |
| Change the sending account | Set `SMTP_USER` / `SMTP_PASS` on Render, and set up the Apps Script in the new account |
| Rotate the relay secret | Make a new one; set it as `MAIL_RELAY_SECRET` on Render and as `RELAY_SECRET` in the Apps Script |
| Locked out of every Admin plus account | `node scripts/create-admin.js you@company.com "Your Name" "<a long temporary password>"` with `DATABASE_URL` set |
| Send today's digest from a terminal | `npm run reminders -- --force` |
| Check the API is up | `GET /healthz` returns `{"ok":true}` |

## Troubleshooting email

| Symptom | Check |
|---|---|
| Hourly run shows `outbox.waiting` above 0 for hours | The Apps Script's trigger: Apps Script → **Triggers** should list `relay`, hourly. Run `setup` again if not |
| Apps Script log: "The tracker refused the secret" | `RELAY_SECRET` (Apps Script) and `MAIL_RELAY_SECRET` (Render) differ |
| `gaveUp` above 0 | Gmail refused those emails 5 times (bad address, or the sending quota). The `error` column in `mail_outbox` says why |
| A DRI got no email | They must be a user or a DRI contact with an email; the hourly result's `no_email` count shows how many had none |
| A reply wasn't added | The sender isn't the task's DRI, Central team DRI or creator; the subject lost its `[#…]` tag; the mail was already read; or it is over 14 days old |

## Documentation

The full guide covers roles and permissions, the data model, the API reference, bulk upload rules, emails, security, deployment and troubleshooting: **[docs/ACTION_ITEM_TRACKER.md](docs/ACTION_ITEM_TRACKER.md)**

Security reports: see [SECURITY.md](SECURITY.md).
