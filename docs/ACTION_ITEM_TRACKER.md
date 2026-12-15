# Action Item Tracker: Full Software Documentation

**Owner:** Program Manager (CEO meetings)
**Version:** 1.1 (December 2026)
**Stack:** Node.js 22 + Express · PostgreSQL (Neon) · Vanilla JS single-page app · Google Apps Script
**Hosting:** GitHub Pages (frontend) + Render Free (API) + Neon Free (database) + GitHub Actions (hourly email job and Pages deploy) + Google Apps Script in the sending account (sends the emails with Gmail) + Gmail IMAP (reads replies). Every part is free and none of it expires.

**Live:** frontend https://rajaschaudhari-ig.github.io/action-tracker/ · API https://action-tracker-lvwv.onrender.com · emails sent from rajas.chaudhari@impactguru.com.

---

## Table of contents

1. [Overview](#1-overview)
2. [Features](#2-features)
3. [Roles and permissions](#3-roles-and-permissions)
4. [Architecture](#4-architecture)
5. [Project structure](#5-project-structure)
6. [Data model](#6-data-model)
7. [Configuration and custom fields](#7-configuration-and-custom-fields)
8. [API reference](#8-api-reference)
9. [Bulk upload rules](#9-bulk-upload-rules)
10. [Emails and reminders](#10-emails-and-reminders)
11. [Security](#11-security)
12. [Deployment guide](#12-deployment-guide)
13. [Environment variables](#13-environment-variables)
14. [Operations runbook](#14-operations-runbook)
15. [Local development](#15-local-development)
16. [Limitations and upgrade path](#16-limitations-and-upgrade-path)
17. [Troubleshooting](#17-troubleshooting)

---

## 1. Overview

The Action Item Tracker collects action items from each department's meeting, organises them in several views, emails each DRI (Directly Responsible Individual) about each task on a schedule you set (plus a daily digest), and adds replies to those emails to the task as status notes.

**Departments (default):** one per tab of the "Action Items" Google Sheet: Sales, Accelerate OPS, Product, Lender Management, Hiring Team, Finance Sync, Central Team, Central Team Adhoc. An Admin plus can add, rename or remove departments.

**Default fields:** the sheet's columns: Review date, City, Business (DIY / Lending / DMP / Global), Topic, DRI, Central team DRI, ETA (Closure date), Status, Notes, Assigned by. The sheet's "Status Comments (DRI)" column is the item's status-note history. An Admin plus can add custom fields of any type.

**Statuses (default):** Not picked, Picked, Blocked, Deprioritised, Finished.
- The **first** status means nobody has picked the item up yet. It is highlighted on the Overview and in the Tracker.
- **Finished** is the done status.
- **Deprioritised** is an *on hold* status: it never goes overdue and gets no ETA emails. An Admin plus can mark any status as on hold.
- Older data is moved over once, automatically (config version 2), if the status list still holds only the old statuses: Continuous task (Not Picked) → Not picked; WIP and Continuous task (Picked) → Picked; Completed → Finished. The same step makes City a dropdown and Topic, City and Business required.

**Adding an item:** Topic, City and Business are required (an Admin plus can mark other fields required). City is a dropdown: Mumbai, Hyderabad, Pune, Chennai, Bangalore, Kolkata, Delhi, Global. **Assigned by** is filled in automatically with the name of whoever adds the item. The ETA defaults to 7 days from today (configurable) if left unchanged. Bulk uploads only need a Topic. Setting the default ETA to 0 turns it off.

**Filters:** every view (Overview, Tracker, All items, Board, By DRI) has the same filter bar: Department, City, Business (and any other dropdown field), DRI, Central team DRI, Status, a Review date range and an ETA range.

**Central team DRI:** the central-team person who follows up on an item. The Tracker and By DRI views can count and group by Central team DRI. Each day's reminder to a Central team DRI also lists the overdue or due-today items they follow up on.

**Problems it solves:**
- Action items from CEO and department meetings are scattered across sheets and chats
- Nobody owns follow-up, so things slip quietly
- There's no single view of what's overdue, who owns it, and which department is behind

---

## 2. Features

### Capture
- **Bulk upload** from `.xlsx`, `.xls`, `.csv` or `.tsv` files, or rows pasted directly from Excel or Google Sheets
- **Automatic column matching.** For example, "Owner" maps to DRI and "Due Date" maps to ETA (Closure date).
- **One sheet per department** is supported: the sheet name is used as the department (the longest matching department name wins)
- **The whole "Action Items" workbook imports in one go** (download it as .xlsx):
  - Meeting tabs become items.
  - The "Email Mapping" tab (Name and Email columns) fills DRI contacts.
  - The "Tracker" summary tab is skipped.
  - "Status Comments (DRI)" becomes each item's first status note.
  - Review dates in the future are flagged as likely typos.
- **Duplicate skipping**, where a duplicate means the same department, topic and DRI
- **DRI contacts** are captured from "DRI Email" and "DRI Phone" columns
- **City spellings** like Bengaluru, Bombay or Gurgaon are mapped to the City options (see §9)
- **New-task emails are off for uploads** unless you tick "Email each DRI about these as new tasks", so moving the sheet over doesn't email everyone. ETA emails still apply.
- **Manual add and edit** through a form generated from the current field list
- **DRI and Central team DRI are a dropdown** of the app's active users, shown by full name. Pick several to share a task; each shows as a chip with a remove (×) button. An older value that isn't a user's exact name (e.g. a first name from an upload) is matched to the right user when the form opens, or kept as it is

### Organise
| View | What it shows |
|---|---|
| **Overview** | The common filter bar. Counts for open, not picked up, overdue, due today, due soon and closed in the last 7 days. A drill-down table, **Status by department**: select a department to see its DRIs (or Central team DRIs) with their counts per status, then select a person to see their items grouped by status. Every number opens those items. Below it: progress per department, the 8 DRIs with the most overdue items, and items needing attention (overdue or due today). |
| **Tracker** | The sheet's Tracker tab: items per person and status, plus overdue and total columns. By DRI it is split per department; by Central team DRI it is one table. Select a number to open those items. |
| **All items** | A table you can sort, filter (search, due bucket and the common filter bar) and group by department, due bucket or any dropdown, person, tag or date field. You can change status or department, or delete, for many items at once, and copy rows as CSV. |
| **Board** | Kanban columns by status. Drag a card to change its status (Edit users are asked for a note). |
| **By DRI** | One card per person listing their open items; switch between DRI and Central team DRI |
| **Reminders** | The daily message for each DRI, with Email, WhatsApp, Copy and Send now buttons |
| **Bulk upload** | Upload a file or pasted rows (Admin plus, Admin) |
| **Fields & setup** | Departments, statuses, fields and the email schedule (Admin plus) |
| **Users & roles** | Add users, set roles and departments, reset passwords (Admin plus) |

The page has light, dark and system themes. The choice is kept in the browser.

### Due buckets
Every item falls into exactly one bucket, worked out in IST:

| Bucket | Rule |
|---|---|
| Done | Status equals the configured "done" status |
| On hold | Status is one of the on-hold statuses (default: Deprioritised); never overdue |
| Overdue | ETA is before today |
| Due today | ETA is today |
| Due soon | Within the next *N* days (default 3, configurable) |
| Later | Further out |
| No date | No ETA set |

### Status updates and audit trail
- Every status change saves who made it, when, the new status, and an optional note
- Status notes are limited to **500 words**, with a live word counter
- Each item keeps its last 50 updates, newest first
- The time an item was completed is recorded automatically

### Reminders
- Fully editable in **Fields & setup → Reminders**: the list of per-task emails (N hours after it is added, N days before the ETA, N days after the ETA), the hour emails go out (IST), and which days the daily digest is sent
- Default: an email 3 hours after an item is added, 3 days and 1 day before its ETA, and a daily digest Monday to Saturday at 9 AM IST
- **One email per review:** a DRI's tasks from the same review date that are due the same reminder go in one email (see §10)
- **Replies become status notes:** each task carries a tag like `[#1a2b3c4d]`. When the DRI replies, the reply text is added to the item as a status note (marked "email reply" in its history), and a `Status:` line changes the status too. Only verified replies from the task's own people count (see §10). Replies to the daily digest are not captured
- The daily digest: one email per DRI (and per Central team DRI with items to follow up) on the chosen days, from the chosen hour
- Manual sending: "Email all now", or "Send now" for a single DRI
- Fallback for DRIs without email: a pre-filled email link, a WhatsApp link (`wa.me`), or copy to clipboard

---

## 3. Roles and permissions

All permissions are **enforced on the server**. The UI only hides controls a user can't use.

| Capability | Admin plus | Admin | Edit | View |
|---|:-:|:-:|:-:|:-:|
| See tasks | All depts | All depts | Assigned depts (or All) | Assigned depts (or All) |
| Add / edit / delete tasks | ✅ | ✅ | ❌ | ❌ |
| Edit the Notes field | ✅ | ✅ | ✅ | ❌ |
| Bulk upload | ✅ | ✅ | ❌ | ❌ |
| Bulk status / move / delete | ✅ | ✅ | ❌ | ❌ |
| Update status + status note | ✅ (any status) | ✅ (any status) | ✅ any except back to the first ("not picked") status | ❌ |
| Reminders tab, email-only people | ✅ (under Users & roles) | ✅ (on the Reminders tab) | ❌ | ❌ |
| Change a saved contact email or phone, remove a contact | ✅ | ✅ | ❌ | ❌ |
| "Email all now" / "Send now" | ✅ | ✅ | ❌ | ❌ |
| **Fields & setup** (fields, departments, statuses, email schedule) | ✅ | ❌ | ❌ | ❌ |
| **Users & roles** (create, assign, reset, deactivate) | ✅ | ❌ | ❌ | ❌ |
| Delete all done items / delete everything | ✅ | ❌ | ❌ | ❌ |

**Rules**
- **Edit** and **View** see the departments picked for them. The **All** chip (or no department picked) gives every department.
- The Edit plus role was removed; existing Edit plus users became Edit with the same departments.
- An **Edit** user must write a note when marking a task Finished (the done status). The note is optional for other statuses.
- There must always be **at least one active Admin plus**. The server blocks demoting or deactivating the last one.
- Role and department changes apply on the user's **next request**, because the server reloads the user on every call. Deactivating a user or resetting their password logs them out immediately. Changing your own password logs out your other devices.

---

## 4. Architecture

```
┌──────────────────────────┐
│  GitHub Pages (SPA)      │  index.html + theme.js + app.js + app.css + shared/core.js + config.js
│  login · views · upload  │  SheetJS (cdnjs) parses Excel in the browser · IBM Plex fonts (Google Fonts)
└────────────┬─────────────┘
             │ HTTPS · CORS · Authorization: Bearer <token> · X-Requested-With header
             ▼
┌──────────────────────────┐
│  Render Free Web Service │  Node 22 + Express (API; also serves the frontend for local use)
│  • CORS for Pages origin │
│  • /api/* JSON API       │  helmet CSP · rate-limited login · bcrypt
│  • role + dept checks    │  login tokens: SHA-256 stored in Postgres
│  • mailer + reply reader │  emails → mail_outbox table · imapflow → Gmail IMAP (replies)
└────────────┬─────────────┘
             │ TLS (pooled connection)
             ▼
┌──────────────────────────┐
│  Neon Free Postgres      │  users · items (JSONB values) · settings · people
│  (Singapore region)      │  item_mails · reminder_runs · mail_outbox · session
└──────────────────────────┘

┌──────────────────────────┐   POST /api/cron/hourly (GitHub OIDC token)
│  GitHub Actions (cron)   │ ─────────────────────────────────────────▶ API
│  every hour at :05       │   reads email replies, queues due task emails,
└──────────────────────────┘   queues the digest at its hour, prunes sessions

┌──────────────────────────┐   POST /api/relay/claim, /api/relay/done
│  Google Apps Script      │ ─────────────────────────────────────────▶ API
│  in the sending account  │   (Bearer MAIL_RELAY_SECRET) takes queued emails,
│  time trigger, hourly    │   sends them with GmailApp, reports back,
└──────────────────────────┘   labels the threads "Action tracker"
```

Why the Apps Script: Render's free plan blocks outgoing SMTP (ports 25, 465 and 587), and the organisation's Google Workspace only lets Apps Script web apps be opened by people signed in to the organisation. So the API never sends email: it queues it, and the script, which can send as the account it lives in, pulls the queue. Reading replies over IMAP (port 993) is not blocked, so that stays on Render.

### Design decisions

| Decision | Why |
|---|---|
| **Frontend on GitHub Pages, API on Render** | Pages serves the static files free and never sleeps; Render runs the API. They are on different sites, so login uses a bearer token in localStorage (third-party cookies are blocked by Safari) and the API allows CORS only from `FRONTEND_ORIGIN` |
| **Custom fields stored as JSONB (`items.v`)** | Adding a field is a settings change, not a database migration |
| **`shared/core.js` used by browser and server** | Permissions, due buckets and reminder text can never disagree between the two |
| **Sessions in Postgres, not memory** | Survive restarts and the free tier going to sleep |
| **No background interval jobs in the app** | Lets the free service and Neon sleep between runs. The hourly job comes from outside (GitHub Actions). |
| **Email through an outbox and an Apps Script** | Free hosting can't send SMTP; the script sends as the real account (correct sender, appears in Sent, replies come back to the same inbox) and needs no public address because it calls the API |
| **One email per DRI per review date** | A meeting often gives one person several tasks; one email with all of them is easier to read and to reply to |
| **Excel parsed in the browser** | Keeps the server light; it receives clean JSON, which it validates again |
| **Plain JavaScript frontend, no build step** | Nothing to compile; fast to change |

### Tech stack

| Layer | Technology |
|---|---|
| Frontend | HTML, CSS (light, dark and system themes), vanilla JS, SheetJS 0.18.5, IBM Plex Sans and IBM Plex Mono (Google Fonts) |
| Backend | Node 22, Express 4, helmet, express-rate-limit, bcryptjs, nodemailer, imapflow, mailparser, pg, dotenv |
| Database | PostgreSQL 16 (Neon) |
| Scheduler | GitHub Actions `schedule` (hourly), plus the Apps Script's own hourly time trigger |
| Email | Google Apps Script (GmailApp) sends from the sending account; Gmail IMAP reads replies with an App Password; nodemailer only for direct SMTP where the host allows it |
| CI | GitHub Actions `ci.yml`, Dependabot (monthly npm and Actions updates) |

---

## 5. Project structure

```
action-tracker/
├── src/
│   ├── server.js        Express app: middleware, auth, all API routes, static hosting, error handler
│   ├── db.js            pg pool, schema (auto-created at startup), config get/save, version-2 config migration, first-admin bootstrap
│   ├── validate.js      Cleans config (including email rules), items, notes and contacts; HttpError
│   ├── mailer.js        Daily digest, per-task emails (collated per review), the outbox for the relay, reading replies over IMAP, and the hourly run (runHourly)
│   └── mailhtml.js      HTML template for every email: grey page, dark grey header with a yellow stripe, a card per task with a coloured ETA pill, a reply-help box and an "Open the tracker" button
├── shared/
│   └── core.js          Roles, permissions, default config, dates, due buckets, reminder text (works in browser and Node)
├── public/
│   ├── index.html       App shell
│   ├── theme.js         Light / dark / system theme, set before first paint
│   ├── config.js        API address (overwritten by the Pages build)
│   ├── app.js           The whole UI: login, views, editor, upload, users, reminders
│   └── app.css          Styles
├── scripts/
│   ├── create-admin.js  Create or reset an Admin plus (lockout recovery)
│   └── send-reminders.js  Send today's digest from the command line
├── docs/
│   ├── ACTION_ITEM_TRACKER.md  This document
│   └── mail-relay.gs    The Google Apps Script that sends queued emails (copy of the code in the Apps Script project)
├── .github/
│   ├── workflows/
│   │   ├── task-emails.yml      Hourly: replies, task emails, daily digest
│   │   ├── daily-reminders.yml  Sends the digest on demand (manual only)
│   │   ├── pages.yml            Publishes the frontend to GitHub Pages
│   │   └── ci.yml               Checks: npm install, npm run check, default-config validation (every push and PR)
│   ├── dependabot.yml   Monthly npm and GitHub Actions updates, as PRs to development
│   ├── ISSUE_TEMPLATE/  Bug report and feature request forms
│   └── pull_request_template.md
├── render.yaml          Render Blueprint (free web service, API only, from production-backend)
├── .env.example         Template for local environment variables
├── .editorconfig        Editor settings (UTF-8, LF line endings)
├── SECURITY.md          How secrets are handled; how to report a security problem
├── package.json / package-lock.json
└── README.md            Overview, how it works, deploy guide
```

---

## 6. Data model

All tables are created automatically on startup with `CREATE TABLE IF NOT EXISTS`, so you never need to run migrations by hand.

### `users`
| Column | Type | Notes |
|---|---|---|
| id | SERIAL PK | |
| email | TEXT UNIQUE | stored lowercase |
| name | TEXT | also used to match the user to DRI names for reminder emails |
| password_hash | TEXT | bcrypt, cost 12 |
| role | TEXT | `admin_plus` · `admin` · `edit` · `view` (old `edit_plus` rows are turned into `edit` at start-up) |
| departments | TEXT[] | empty for admins |
| active | BOOLEAN | deactivated users can't log in |
| must_change_password | BOOLEAN | true for new users and after a reset |
| created_at, last_login_at | TIMESTAMPTZ | |

### `items`
| Column | Type | Notes |
|---|---|---|
| id | UUID PK | generated by the database |
| dept | TEXT | indexed |
| v | JSONB | field values, keyed by field key (`created`, `f_city`, `f_business`, `topic`, `dri`, `central`, `due`, `status`, `f_notes`, `f_assigned`, …) |
| notes | JSONB | `[{at, by, byName, status, text, via?}]`, newest first, last 50 kept; `via: "email"` marks email replies |
| done_at | TIMESTAMPTZ | set when the item enters the done status |
| created_at, updated_at | TIMESTAMPTZ | |
| created_by, updated_by | INT → users | set to null if the user is deleted |

### `settings`
Key–value store. The key `config` holds the field list, departments, statuses, on-hold statuses and the email schedule (see §7).

### `people` (DRI contacts)
| Column | Notes |
|---|---|
| key | the name with everything except lowercase letters and digits removed (`"Priya Sharma"` → `priyasharma`) |
| name, email, phone | |

### `item_mails` (task emails already handled)
| Column | Notes |
|---|---|
| item_id | UUID → items, deleted with the item |
| kind | the rule, e.g. `after:3`, `before:1`, `overdue:2`; `created` marks bulk-uploaded items that get no "new task" email |
| ref | the ETA the email was sent for ('' for "after" emails), so a moved ETA gets fresh emails |
| status | `sent`, `no_email` or `skipped` |
| sent_at | TIMESTAMPTZ |

Primary key (item_id, kind, ref): each email is sent once. When several tasks go in one collated email, each task gets its own row. A row is written only after the email was queued or sent, so a failure is retried next hour; an "after" email held back while more tasks of the same review are still coming gets no row yet.

### `reminder_runs`
One row per day (`run_date` PK) with counts of sent and skipped emails and the detail for each DRI. Prevents duplicate daily sends.

### `mail_outbox` (emails waiting for the Apps Script)
Used when `MAIL_RELAY_SECRET` is set.

| Column | Notes |
|---|---|
| id | BIGSERIAL PK |
| to_addr, subject, body | the email, plain text |
| html | the same email as themed HTML (see src/mailhtml.js); Gmail shows this one |
| from_name, reply_to | sender name (the "Signed as" setting) and Reply-To (`SMTP_USER`) |
| created_at | when it was queued; rows older than 30 days are deleted |
| claimed_at | when the script last took it; offered again if not reported within 20 minutes |
| attempts | how many times it was taken; at 5 it is no longer offered ("gave up") |
| sent_at | set when the script reports it sent |
| error | Gmail's error from the last failed try |

### `session`
Login sessions: one row per bearer token (`sid` is the SHA-256 of the token, `sess` holds `{uid}`). Expired rows are cleared each time the digest job runs.

---

## 7. Configuration and custom fields

Stored in `settings.config` (the defaults):

```json
{
  "version": 2,
  "departments": ["Sales", "Accelerate OPS", "Product", "Lender Management", "Hiring Team",
                  "Finance Sync", "Central Team", "Central Team Adhoc"],
  "fields": [
    {"key": "created",    "label": "Review date",        "type": "date",   "builtin": true},
    {"key": "f_city",     "label": "City",               "type": "select", "required": true,
     "options": ["Mumbai", "Hyderabad", "Pune", "Chennai", "Bangalore", "Kolkata", "Delhi", "Global"]},
    {"key": "f_business", "label": "Business",           "type": "select", "required": true,
     "options": ["DIY", "Lending", "DMP", "Global"]},
    {"key": "topic",      "label": "Topic",              "type": "text",   "builtin": true, "required": true},
    {"key": "dri",        "label": "DRI",                "type": "person", "builtin": true},
    {"key": "central",    "label": "Central team DRI",   "type": "person", "builtin": true},
    {"key": "due",        "label": "ETA (Closure date)", "type": "date",   "builtin": true},
    {"key": "status",     "label": "Status",             "type": "select", "builtin": true,
     "options": ["Not picked", "Picked", "Blocked", "Deprioritised", "Finished"]},
    {"key": "f_notes",    "label": "Notes",              "type": "longtext"},
    {"key": "f_assigned", "label": "Assigned by",        "type": "person"}
  ],
  "doneStatus": "Finished",
  "quietStatuses": ["Deprioritised"],
  "soonDays": 3,
  "sender": "PMO",
  "includeLater": true,
  "defaultEtaDays": 7,
  "mailHour": 9,
  "digest": {"on": true, "days": [1, 2, 3, 4, 5, 6]},
  "taskMails": [{"type": "after", "n": 3}, {"type": "before", "n": 3}, {"type": "before", "n": 1}]
}
```

### Settings
| Key | Meaning |
|---|---|
| `doneStatus` | The done status |
| `quietStatuses` | On-hold statuses (shown as "On hold"): never overdue, no ETA emails. Can't include the done status |
| `soonDays` | "Due soon" window, 0–30 days |
| `sender` | "Signed as" name in emails, default PMO |
| `includeLater` | Digest also lists later, no-date and on-hold items |
| `defaultEtaDays` | ETA for a new task, 0–365 days from today (0 = none) |
| `mailHour` | Hour (IST, 0–23) from which the digest and ETA emails go out |
| `digest` | `on` and `days` (0 = Sunday) |
| `taskMails` | Up to 12 rules: `after` N hours (1–168), `before` N days (0–60; 0 = on the ETA day), `overdue` N days after the ETA (1–60) |

### Field types
| Type | Input | Stored as |
|---|---|---|
| `text` | single line | string (≤ 500 chars; topic ≤ 1000) |
| `longtext` | text area | string (≤ 5000) |
| `date` | date picker | `YYYY-MM-DD` |
| `select` | dropdown | string from `options` (other values are dropped; an unknown Status is an error) |
| `tags` | comma list with suggestions | array of strings (≤ 30, each ≤ 60 chars) |
| `person` | dropdown of active users; several can be picked (shown as chips) | string, names joined with ", " (≤ 200) |
| `number` | number | number |

### Rules
- Built-in fields (Topic, Review date, DRI, Central team DRI, ETA, Status) can be renamed and hidden but not deleted, and their type is fixed. Topic can't be hidden and is always required. Any other field can be marked Required, except Assigned by, which is filled in automatically. Hidden fields are never required.
- Custom field keys are created automatically as `f_` plus the label in lowercase, with other characters turned into `_` (at most 36 characters; a number is added if the key is taken).
- At most 40 fields, 50 departments, 100 options per dropdown and 12 task email rules.
- A department can't be removed while it still has tasks. Renaming a department updates every task and every user's department list in one database transaction.
- Renaming a status updates every item. Items whose status is removed go back to the first status.
- If the done status is removed, the last status option becomes the done status.

---

## 8. API reference

Base path: `/api`. Every request and response is JSON.
**Every non-GET request needs** the header `X-Requested-With: fetch` (CSRF protection).
Authentication uses a bearer token: `POST /auth/login` returns `{user, token}` and the browser sends `Authorization: Bearer <token>` on every call. Only the token's SHA-256 is stored (in the `session` table). Tokens last 30 days and slide forward with use.

"Managers" below means Admin plus and Admin.

### Auth
| Method | Path | Who | Body | Returns |
|---|---|---|---|---|
| POST | `/auth/login` | public (10 failed attempts / 15 min per IP, 20 / hour per account) | `{email, password}` | `{user, token}` |
| POST | `/auth/logout` | any | – | `{ok}` |
| GET | `/auth/me` | logged in | – | `{user}` |
| POST | `/auth/password` | logged in | `{current, next}` (8+ chars, must differ) | `{ok}`; logs out your other sessions |

Users who must change their password can only call `/auth/me`, `/auth/password` and `/auth/logout`. Everything else returns 403.

### Data and items
| Method | Path | Who | Body / notes |
|---|---|---|---|
| GET | `/data` | any | `{user, config, items (scoped to the user's departments), people (managers only, else []), userNames (active users), mailEnabled, today, lastReminderRun (managers only)}` |
| POST | `/items` | Admin plus, Admin | `{dept, v, note?}` → `{item}`. Required fields are checked, Assigned by is set to the caller, and an empty ETA becomes today + `defaultEtaDays` |
| PUT | `/items/:id` | same | `{dept, v, note?}` → `{item}`; Assigned by never changes; a status change adds a note entry |
| PATCH | `/items/:id/status` | anyone allowed to update status | `{status, note?}` → `{item}`. View users get 403. Edit users cannot move an item back to the first status (400) and need a note for the done status (Finished) |
| PATCH | `/items/:id/notes` | Admin plus, Admin, Edit (own depts) | `{text}` → `{item}`. Changes only the Notes field; View users get 403 |
| PUT | `/central-tags` | Admin plus | `{name, central}` → `{tags, filled}`. Tags a person (login user or email-only) with their Central team DRI; empty `central` removes it. Items where they are DRI and that have no Central team DRI get it at once, and so do new, edited and uploaded items |
| DELETE | `/items/:id` | Admin plus, Admin | – |
| POST | `/items/bulk` | same | `{items: [{dept, v, note?}], notify?}` (≤ 3000) → `{inserted, duplicates, rejected: [{row, error}]}`. Only Topic is required. Empty Assigned by becomes the uploader. Without `notify: true` the items get no "new task" email |
| POST | `/items/bulk-delete` | same | `{ids}` (≤ 5000) → `{deleted}`; only deletes items the user may edit |
| POST | `/items/bulk-update` | same | `{ids, status}` or `{ids, dept}` → `{updated}` |
| POST | `/items/delete-done` | Admin plus | – |
| POST | `/items/delete-all` | Admin plus | `{confirm: "DELETE"}` |

### Config, contacts, users
| Method | Path | Who | Body |
|---|---|---|---|
| PUT | `/config` | Admin plus | `{config, renames?: {"Old": "New"}, statusRenames?: {"Old": "New"}}` → `{config}` |
| PUT | `/people` | managers | `{name, email, phone}` (insert or update). Only an Admin plus or Admin can change an email or phone already saved. Emails must be in `MAIL_ALLOWED_DOMAINS` if it is set |
| POST | `/people/bulk` | managers | `{people: [...]}` (≤ 3000) → `{saved, errors}`; only fills in empty email or phone |
| DELETE | `/people/:key` | Admin plus, Admin | – |
| GET | `/users` | Admin plus | – |
| POST | `/users` | Admin plus | `{name, email, role, departments, password?}` → `{id, tempPassword}` |
| PUT | `/users/:id` | Admin plus | `{name?, role?, departments?, active?}` |
| POST | `/users/:id/reset-password` | Admin plus | → `{tempPassword}` and the user is logged out |

### Reminders and system
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/reminders/send` | Admin plus, Admin | `{names?: [...]}` → `{today, sent, skipped, detail}`; always sends (queues, with the relay); 400 if email is not set up |
| POST | `/cron/daily` | `Authorization: Bearer <GitHub OIDC token or CRON_SECRET>` | Sends the digest once a day and prunes expired sessions. Never forced from here. Used by the manual workflow only |
| POST | `/cron/hourly` | `Authorization: Bearer <GitHub OIDC token or CRON_SECRET>` | Reads email replies, sends due task emails (each once), sends the digest on digest days once the digest hour has passed, and reports the outbox counts. Called by task-emails.yml |
| POST | `/relay/claim` | `Authorization: Bearer <MAIL_RELAY_SECRET>` (120 calls / 15 min) | → `{mails: [{id, to, subject, text, name, replyTo}]}`, up to 40 queued emails. Called by the Apps Script |
| POST | `/relay/done` | same | `{sent: [id…], failed: [{id, error}…]}` → `{sent, failed}` |

The cron and relay endpoints return counts only, never names, emails or task ids. A GitHub OIDC token is accepted only from `task-emails.yml` or `daily-reminders.yml` on `development` or `production`, run on a schedule or by hand, in the repository `CRON_GITHUB_REPO` (and `CRON_GITHUB_REPO_ID` if set).
| GET | `/healthz` (also `/healthz` at the site root) | public | `{ok: true}`; Render checks the root one |

### Errors
`{ "error": "message" }`. Status codes: `400` invalid input · `401` not logged in, or bad cron or relay credentials · `403` not allowed · `404` not found · `413` request too large (100 KB; 5 MB for bulk upload, bulk contacts and config) · `429` too many attempts · `500` server error (details are logged on the server, never sent to the browser) · `503` GitHub signing keys could not be loaded.

---

## 9. Bulk upload rules

### Column matching
Headers are compared after lowercasing them and removing everything except letters and digits.

| Field | Recognised headers |
|---|---|
| Department | department, dept, team, function, vertical, bu, business unit |
| Topic | action item topic, action item(s), action, task(s), topic, item, description, action point(s), AP, todo |
| Review date | review date, reviewed on, creation date, created, created on, date, meeting date, raised on, start date |
| DRI | DRI, owner, assignee, assigned to, responsible, POC, SPOC |
| Central team DRI | central team DRI, central DRI, central team, PMO DRI, follow up by |
| ETA (Closure date) | ETA (closure date), completion date, due date, due, deadline, target date, ETA, TAT, closure date, end date |
| Status | status, state, progress, current status |
| Status note | Status Comments (DRI), status comments, status comment, status note, comments, remarks, latest update, update(s) |
| DRI email | email, DRI email, owner email, email ID, mail |
| DRI phone | phone, whatsapp, mobile, phone number, contact number, DRI phone, owner phone |

- A header that matches an existing field's label maps to that field.
- An Admin plus can turn unmatched columns into **new fields**; the type is guessed (date, number, tags, dropdown, long text, text). For other roles, unmatched columns are ignored.
- Serial-number columns (Sr No, S.No, ID…) are ignored automatically.
- Dropdown values (like City and Business) are matched ignoring case and punctuation; values that match no option are left blank. City also accepts other spellings: Bengaluru/BLR → Bangalore, Bombay/BOM → Mumbai, New Delhi/NCR/Gurgaon/Gurugram/Noida → Delhi, Calcutta → Kolkata, Madras → Chennai, Hyd → Hyderabad, Pan India/All India/India → Global.
- A blank Review date becomes today, and a blank Status becomes the first status. Dates that can't be read are left blank and counted.

### Date formats accepted
`2026-11-18`, `18/11/2026`, `18-11-26`, `18.11.2026` (day first; read as month/day only when the second number is above 12, e.g. `11/18/2026`), `18 Nov 2026`, `18th Nov` (no year = this year), `Nov 18, 2026`, two-digit years as 20xx, and Excel date serial numbers.

### Department matching
Exact name (ignoring case and punctuation) → a word inside the name → partial match of 3+ characters, longest department wins (`Lender` → "Lender Management", a "Central Team Adhoc Task" tab → "Central Team Adhoc") → keywords (`NBFC`, `bank`, `partner`, `loan` → a department containing "lender"; `talent`, `recruit`, `hiring`, `people`, `HR` → one containing "hr"; `sale`, `revenue`, `BD` → "sales"; `product`, `tech`, `engineering` → "product"). The Department column is tried first, then the sheet name (multi-tab files), then the fallback chosen in the upload screen. Rows outside the uploader's departments are skipped and counted.

### Status matching
| Uploaded value | Becomes |
|---|---|
| a status name (ignoring case and punctuation) | that status |
| done, complete(d), closed, resolved, finished | the done status (Finished) |
| WIP, in progress, ongoing, started, Continuous task (Picked) | In Progress if it exists, otherwise Picked |
| picked, assigned, acknowledged | Picked |
| blocked, stuck, at risk, delayed | Blocked |
| deprioritised / deprioritized, on hold, hold, parked, paused, later | Deprioritised |
| blank, open, pending, todo, new, yet to start, not started, not picked, Continuous task (Not Picked) | the first status (Not picked) |
| anything else | added as a new status (Admin plus only); otherwise the first status |

Each mapping applies only if that status exists.

---

<a id="10-daily-reminders"></a>
## 10. Emails and reminders

### Flow
1. **GitHub Actions** runs every hour at :05 (`task-emails.yml`) and calls `POST /api/cron/hourly`. It retries 6 times, 20 seconds apart, to allow for the free service waking up, and stops on a 401. (`daily-reminders.yml` can still call `POST /api/cron/daily` by hand.)
2. **The server checks the caller:** either a GitHub Actions OIDC token or `CRON_SECRET` (timing-safe comparison). For the token it checks:
   - the signature, against GitHub's published keys;
   - the issuer, the audience `action-tracker-cron` and the expiry;
   - `repository` = `CRON_GITHUB_REPO`;
   - the workflow file and branch;
   - that the event is a schedule or a manual run.
3. **The hourly run** (never two at once: a Postgres advisory lock) does four things, each even if another fails:
   1. reads email replies;
   2. queues the task emails that are due;
   3. queues the digest if it is time;
   4. reports the outbox counts (`waiting`, `sent24h`, `gaveUp`).
4. **Finding each person's email:** DRI contacts first, then an active app user with the same name. A first name alone ("Priya") matches when exactly one contact has that first name.
5. **Sending:**
   - With `MAIL_RELAY_SECRET` set (production), each email is written to `mail_outbox`.
   - The Apps Script in the sending account then sends it (see *Mail relay* below).
   - Without it, nodemailer sends straight through Gmail SMTP.
   - Either way the sender is `"<Signed as>" <SMTP_USER>` and Reply-To is `SMTP_USER`.
6. **Digest:** sent only if email is set up, the digest is on, today is a digest day, and the IST hour has reached the digest hour. If `reminder_runs` already has a row for today it is skipped (no duplicates). Each digest run also deletes expired login sessions.

### Mail relay (Google Apps Script)
The code is in `docs/mail-relay.gs`; the live copy is the Apps Script project **"Action tracker mail relay"** in the sending account (rajas.chaudhari@impactguru.com).

| Part | What it does |
|---|---|
| `setup()` | Run once by hand. Replaces any old trigger with an hourly time trigger for `relay`, then runs `relay` |
| `relay()` | Calls `POST /api/relay/claim` and gets up to 40 emails. Sends each with `GmailApp.sendEmail(to, subject, text, {name, replyTo, htmlBody})`. Reports sent and failed ids to `POST /api/relay/done`. Repeats until the queue is empty or 4 minutes have passed, then labels the threads |
| `labelTracker()` | Adds the Gmail label **Action tracker** to tagged threads (`[#xxxxxxxx]` or `[#review]` in the subject) sent from the account in the last 2 days. It only adds a label: nothing is moved, archived or deleted |
| `call()` | Sends a request to the API with `Authorization: Bearer <RELAY_SECRET>`. Retries 4 times, 20 seconds apart, while the free service wakes, and stops with a clear message on a 401 |

- **Setting:** Project Settings → Script Properties → `RELAY_SECRET`, equal to `MAIL_RELAY_SECRET` on Render (24+ characters).
- **Permissions it holds:** send email as the account, read and label Gmail threads, connect to an external service, run on a schedule. They were granted by the account owner when `setup` was first run.
- **Retries:** an email the script took but never reported on is offered again after 20 minutes. One that failed 5 times is no longer offered. Rows are deleted after 30 days.
- **Effect on the account:** emails appear in its Sent folder and count towards Apps Script's daily email quota (1,500 recipients a day for a Workspace account). Replies arrive in its inbox as normal; the tracker marks only the tagged replies it handles as read.

### Task emails
Each open task emails its DRI(s) on the schedule in **Fields & setup → Reminders** (default: 3 hours after it is added, 3 days and 1 day before its ETA).
- "After N hours" emails go at any hour; one missed by more than 45 hours is dropped. Bulk-uploaded items skip it unless "Email each DRI" was ticked.
- ETA emails go out only from the digest hour (IST), and never for finished or on-hold tasks. Only the closest "before" rule fires, so a task added 2 days before its ETA gets one "Due in 2 days" email.
- "Overdue" rules fire once the task is N days late, only within 3 days of that day.
- Moving the ETA gives fresh ETA emails. Every email is recorded in `item_mails` and sent once. A failed send is retried next hour.
- At most 150 task emails per hourly run, and 350 in any 24 hours.

**Collated emails (one per review).** Due emails are grouped by recipient, rule and review date:
- A group of one task gets that task's own email.
- A larger group gets one email listing every task.
- An "after N hours" group waits while any task of the same DRI and review is younger than N hours, so tasks added one after another during a meeting go out together, N hours after the last one.

Subjects:
- One task: `New action item for you: <topic> [#1a2b3c4d]`, `Due today|tomorrow|in N days: <topic> [#…]`, `Overdue by N days: <topic> [#…]`.
- Several: `N new action items for you from the <Dept> review on <date> [#review]`, `N action items due tomorrow (…) [#review]`, `N action items overdue (…) [#review]`.

A collated email body:
```
Hi Vaibhav,

3 action items from the Sales review on 8 Dec 2026 have you as DRI.

1. Share revised pricing deck  [#1a2b3c4d]
   Mumbai · Lending
   ETA (Closure date): 15 Dec 2026 · Status: Not picked · Central team DRI: Rajas Chaudhari

2. …

Assigned by: Rajas Chaudhari

Please pick these up and update their status in the tracker.
You can also reply to this email with one line per task: its tag, then a status and/or a note, e.g.
   #1a2b3c4d Picked - started on this
Each line is added to that task as a status note.

Thanks,
PMO

Open the tracker: https://rajaschaudhari-ig.github.io/action-tracker/
```

### Replies
Each hourly run reads unread mail with `[#` in the subject from the last 14 days (up to 40) in the `SMTP_USER` inbox over IMAP, using the App Password in `SMTP_PASS`.
- **Reply to a one-task email:** the whole reply becomes a note. A first line `Status: <status>` (or `Status - <status>`) also changes the status.
- **Reply to a collated email:** each line starting with a task tag (`#1a2b3c4d`, `[#1a2b3c4d]`, `1a2b3c4d` or `2. #1a2b3c4d`) goes to that task. Lines without a tag join the task above. A line may start with a status: `#1a2b3c4d Finished - shared on mail`. "Finished the draft" is a note, not a status.
- **It counts only if:**
  - Gmail verified the sender: `Authentication-Results` from `mx.google.com` shows DMARC pass for the From domain, or DKIM pass signed by it.
  - The sender is the task's DRI, Central team DRI or the user who added it.
  - It isn't an auto-reply and is under 1 MB.
- **Status rules:** a status change follows the sender's role rules, and can't go back to the first status.
- **Clean-up:** quoted text and signatures are removed. Handled mail is marked read (it is never deleted or moved).
- The hourly result counts `added`, `ignored`, `unverified` and `notOwner`.

### Message format (digest)
```
Subject: Action items: 1 overdue, 0 due today — 18 Nov · 2 to follow up    ← suffix only if any

Hi Priya,

Your open action items as of 18 Nov:

🔴 OVERDUE (1)
• [Sales] Send Q3 deck — Not picked · was due 15 Nov (3d late)

🟠 DUE TODAY (n)
🟡 DUE IN NEXT 3 DAYS (n)
⚪ OTHER OPEN ITEMS (n)        ← later and no-date items, only if "Include items not yet urgent" is on
⏸ ON HOLD (n)                 ← only if "Include items not yet urgent" is on
👀 TO FOLLOW UP AS CENTRAL TEAM DRI (n)   ← overdue / due-today items, each line ends "· DRI <name>"

Please update the status, or share a revised ETA for anything at risk.
To add an update to one item, reply to that item's own email.

Thanks,
<Signed as>

Open the tracker: <APP_URL>
```
Empty groups are left out.

### Multiple DRIs
`"Priya, Amit"`, `"Priya & Amit"`, `"Priya / Amit"`, `"Priya; Amit"`, `"Priya + Amit"` and `"Priya and Amit"` all count as two people (DRI and Central team DRI). Each person gets the item in their own message.

---

## 11. Security

| Area | Measure |
|---|---|
| Passwords | bcrypt (cost 12), at least 8 characters (12 for the first admin from `ADMIN_PASSWORD`, which also can't be an obvious one), temporary passwords must be changed at first login |
| Sessions | Random 256-bit bearer tokens; only their SHA-256 is stored in Postgres; 30-day sliding expiry; ended on logout, deactivation or password reset. A strict Content-Security-Policy (meta tag on Pages, header on Render) limits what the page can load or call |
| Brute force | Login limited to 10 failed attempts per 15 minutes per IP and 20 per hour per account; the same error message for a wrong email or a wrong password. Relay calls limited to 120 per 15 minutes |
| Request size | JSON bodies up to 100 KB; 5 MB only for bulk upload, bulk contacts and config |
| CSRF | Not possible with bearer tokens (browsers never attach them on their own); a required `X-Requested-With` header on every non-GET request also forces a CORS preflight |
| XSS | All user text is escaped before display; strict CSP via helmet (scripts only from the app and cdnjs, styles and fonts only from the app and Google Fonts; no inline scripts). On Pages, the page may only call the Render API |
| Authorization | Checked on every call against a freshly loaded user record; department scope applied in SQL for reads |
| Input | Server-side cleaning of config, items, notes and contacts; length limits; date format checks; department allow-list |
| Email replies | Accepted only when Gmail verified the sender (DMARC or DKIM pass for the whole From domain, read from `mx.google.com`'s `Authentication-Results`), the sender is the task's DRI, Central team DRI or creator, and it isn't the app's own address or an auto-reply. A `Status:` line follows the sender's role rules |
| Email addresses | Only an Admin can change a contact's saved email or phone, so task emails can't be quietly redirected. `MAIL_ALLOWED_DOMAINS` can restrict contacts to company domains. Names in email headers are encoded, so a task title can't add a header or recipient |
| Cron endpoints | GitHub-signed OIDC tokens only from the two email workflows on `development` / `production`, run on a schedule or by hand (pull requests can't call them). They return counts only, because Actions logs are public |
| Mail relay | `MAIL_RELAY_SECRET` (24+ characters) compared in constant time. The script can only take queued emails and mark them sent; it can't read tasks or change anything else. The secret lives on Render and in the script's properties, never in the code |
| Gmail account | The Apps Script and the tracker never delete, move or archive email. The script only sends and adds the **Action tracker** label; the tracker only marks the tagged replies it handles as read |
| Secrets | Cron calls use GitHub-signed OIDC tokens, so no shared secret leaves Render; `CRON_SECRET` (optional) is generated by Render; the Gmail App Password is used only for IMAP (and SMTP when direct sending); nothing secret is committed (`.env` is in `.gitignore`) |
| Frames | The page refuses to show inside another site's frame (clickjacking) |
| CSV export | Cells that start with `=`, `+`, `-` or `@` are prefixed so spreadsheets don't run them as formulas |
| Database | TLS with certificate verification to Neon; parameterised queries throughout |
| Last admin | At least one active Admin plus is always kept |

To report a security problem, see `SECURITY.md`.

---

## 12. Deployment guide

**Time:** about 40 minutes. **Cost:** ₹0.

### Branches
| Branch | Purpose |
|---|---|
| `development` | Default branch and integration branch. PRs and Dependabot target it. The scheduled email workflows run from here (they only call the live API). |
| `production` | Released code |
| `production-backend` | Live backend: Render deploys the API from this branch |
| `production-frontend` | Live frontend: every push publishes `public/` and `shared/` to GitHub Pages |

### Step 1: Neon (database)
1. Sign up at https://neon.com and create a project in **AWS Asia Pacific (Singapore)**.
2. Click **Connect**, turn on **Connection pooling**, and copy the string (it ends with `?sslmode=require`).

### Step 2: GitHub (code)
1. Create a repository. On a free GitHub account it must be **public** for GitHub Pages (scheduled workflows in public repos pause after 60 days without commits; re-enable them from the Actions tab).
2. Push the code and create the branches:
   ```bash
   cd action-tracker
   git init && git add . && git commit -m "Action Item Tracker"
   git branch -M development
   git remote add origin https://github.com/<you>/action-tracker.git
   git push -u origin development
   git push origin development:production development:production-backend development:production-frontend
   ```
   Then set `development` as the default branch (Settings → General). Make sure the `.github` folder is included.

### Step 3: Render (API)
1. Go to Render Dashboard → **New → Blueprint** and select the repo. It deploys the `production-backend` branch.
2. Enter: `DATABASE_URL` (from Neon), `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` (temporary, 12+ chars), `FRONTEND_ORIGIN` (e.g. `https://<you>.github.io`) and `APP_URL` (the GitHub Pages address, e.g. `https://<you>.github.io/action-tracker/`). Check that `CRON_GITHUB_REPO` is your `owner/repo`. Leave the SMTP values blank for now.
3. Click **Apply** and wait until it shows **Live**. Note its address (`https://<service>.onrender.com`).

### Step 4: GitHub settings
1. **Pages** → Source: **GitHub Actions**.
2. **Environments → github-pages → Deployment branches and tags:** add `production-frontend`. Without it the first deploy fails with "Branch production-frontend is not allowed to deploy to github-pages".
3. **Secrets and variables → Actions → Variables:** add `API_URL` = `https://<service>.onrender.com`. No secret is needed: the email workflows prove who they are with a token GitHub signs for each run.

### Step 5: GitHub Pages (frontend)
Push to `production-frontend`, or run Actions → **Frontend to GitHub Pages** → **Run workflow** on `production-frontend`. Open the Pages address, log in, and set your own password.

### Step 6: Gmail (reading replies)
1. Turn on 2-Step Verification on the sending Google account. Google requires it for App Passwords; it doesn't affect the tracker's own logins.
2. Create an App Password at https://myaccount.google.com/apppasswords.
3. On Render, set `SMTP_USER` (the sending address) and `SMTP_PASS` (16 characters, no spaces). The App Password is used to read replies over IMAP.

### Step 7: Apps Script (sending)
1. Make a random secret of 40 letters and digits (any password generator).
2. Signed in as the sending account, open https://script.google.com → **New project**. Name it "Action tracker mail relay".
3. Replace the code with `docs/mail-relay.gs`. Check that `API` at the top is your Render address. Save.
4. **Project Settings → Script Properties → Add script property:** `RELAY_SECRET` = the secret.
5. On Render, add `MAIL_RELAY_SECRET` = the same secret, then **Save, rebuild, and deploy**.
6. Back in the editor, select `setup` and click **Run**. Google shows *Authorization required* → **Review permissions** → pick the account → **Allow**. If it says the app isn't verified, use **Advanced → Go to Action tracker mail relay**: it is your own script.
7. **Triggers** (clock icon) should now list `relay`, time-based, every hour.
8. Test: Actions → **Hourly task emails** → **Run workflow**. Its log shows `"outbox":{"waiting":N,…}`. Run `relay` in the editor (or wait for the hour); the execution log shows "Sent N email(s)" and the next hourly run shows `waiting` back at 0.

On a host that allows SMTP, skip this step and leave `MAIL_RELAY_SECRET` empty: the API then sends directly with the App Password.

### Step 8: First use
1. **Fields & setup**: check the departments, statuses and email schedule, and add custom fields (e.g. Priority, Meeting).
2. **Users & roles**: add department heads and DRIs, then share the login details privately. Every DRI should be a user: the DRI dropdown lists users, and their email is used for task emails.
3. **Bulk upload**: click Copy template, fill it in Excel, and upload.
4. **DRI contacts**: make sure every DRI has an email.

---

## 13. Environment variables

| Variable | Required | Example / notes |
|---|---|---|
| `DATABASE_URL` | ✅ | Neon pooled connection string |
| `FRONTEND_ORIGIN` | ✅ (prod) | The GitHub Pages origin(s) allowed to call the API, comma-separated, e.g. `https://<you>.github.io` |
| `CRON_GITHUB_REPO` | ✅ for auto emails | `owner/repo` whose GitHub Actions may call the cron endpoints (OIDC); preset in render.yaml |
| `CRON_GITHUB_REPO_ID` | optional | The repository's numeric id, also checked, so a renamed or re-created repository can't take over |
| `CRON_SECRET` | optional | Generated by Render; only needed to call the cron endpoints from somewhere other than GitHub Actions |
| `MAIL_RELAY_SECRET` | on Render free | Turns on the outbox; must equal `RELAY_SECRET` in the Apps Script; 24+ characters |
| `MAIL_ALLOWED_DOMAINS` | optional | e.g. `impactguru.com`: contact emails must be in these domains |
| `IMAP_AUTHSERV_ID` | optional | Server whose `Authentication-Results` header is trusted for replies; default `mx.google.com` |
| `NODE_ENV` | ✅ | `production` (production mode) |
| `NODE_VERSION` | Render | `22` (in render.yaml) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | first start | Only used when the database has no users |
| `APP_URL` | recommended | The GitHub Pages address, added as a link in emails |
| `APP_TIMEZONE` | optional | Default `Asia/Kolkata` |
| `SMTP_USER` / `SMTP_PASS` | for email | Sending address + Google App Password (the password reads replies; with the relay it isn't used to send) |
| `SMTP_HOST` / `SMTP_PORT` | optional | Default `smtp.gmail.com` / `465` (direct sending only) |
| `MAIL_FROM` | optional | Default `"<Signed as>" <SMTP_USER>` |
| `IMAP_HOST` / `IMAP_PORT` | optional | Default `imap.gmail.com` / `993`, for reading replies |
| `IMAP_USER` / `IMAP_PASS` | optional | Default `SMTP_USER` / `SMTP_PASS`; set only if replies go to another inbox |
| `PORT` | auto | Set by Render; 3000 locally |

**Apps Script setting:** Script Property `RELAY_SECRET` (same value as `MAIL_RELAY_SECRET`).

**GitHub Actions settings:** variable `API_URL` (the Render address; used by the Pages build and the email workflows; a secret `APP_URL` is a fallback for the email workflows) and an optional secret `CRON_SECRET` (used instead of the OIDC token if set).

---

## 14. Operations runbook

| Task | How |
|---|---|
| Add a user | Users & roles → **Add user** → copy the login details → send privately |
| Change role or departments | Users & roles → role dropdown and department chips (saved immediately) |
| Forgotten password | Users & roles → **Reset password** → share the new temporary password |
| Remove access | **Deactivate** (keeps their history; logs them out immediately) |
| Locked out of every Admin plus account | From a laptop: `DATABASE_URL=... node scripts/create-admin.js you@co.com "Your Name" 'NewPass123'` |
| Resend today's reminders | Reminders → **Email all now** (always sends), or Actions → **Daily DRI reminders (manual)** → Run workflow (skipped if the digest already went today) |
| Change the email schedule | Fields & setup → Reminders (task emails, digest days, hour, default ETA) |
| Check the hourly email run | GitHub → Actions → Hourly task emails → latest run (shows the counts for replies, task emails, digest and outbox) |
| Check emails actually went out | Apps Script project → **Executions** ("Sent N email(s)"), the sending account's Sent folder or its **Action tracker** label, and `outbox.waiting` back at 0 in the next hourly run |
| Send queued emails right away | Apps Script project → select `relay` → **Run** |
| Rotate the relay secret | Make a new one; set it as `RELAY_SECRET` in the Apps Script and `MAIL_RELAY_SECRET` on Render, close together (emails wait in the outbox meanwhile) |
| Change the sending account | Set `SMTP_USER` / `SMTP_PASS` on Render, create the Apps Script in the new account (Step 7), and delete the old project's trigger |
| Update the Apps Script | Edit `docs/mail-relay.gs`, commit, paste it into the Apps Script project and save (nothing deploys it automatically) |
| Check last automatic run | Reminders tab header shows the date of the last digest, number sent, and number without email or failed |
| Export data | All items → **Copy as CSV**, paste into Excel (includes the due bucket and latest status note; copies selected rows, or all filtered rows) |
| Back up | Run `pg_dump "$DATABASE_URL" > backup.sql` monthly (Neon's built-in restore window on the free plan is short) |
| Clean up | Fields & setup → **Delete all done items** |
| Deploy a change | Merge into `development`, then into `production`, then push `production-backend` (Render redeploys the API) and/or `production-frontend` (Pages republishes). Release the backend first when both change |
| View logs | Render → service → **Logs** |

---

## 15. Local development

```bash
cp .env.example .env      # set DATABASE_URL (a Neon branch works well)
npm install
npm run dev               # http://localhost:3000, restarts on file changes
```

Other scripts:
```bash
npm start                                   # production start
npm run reminders -- --force                # send today's digest from the command line
npm run check                               # syntax-check src/*.js, shared/core.js, public/app.js, public/theme.js and both scripts
node scripts/create-admin.js email "Name" pass
```

Every push and pull request runs the **Checks** workflow (`ci.yml`): npm install, `npm run check`, and a check that the default config passes validation.

### How it was tested
- End-to-end in a real browser (Playwright + Chrome) against Postgres 16: login, forced password change, bulk upload, user creation, and each role's view.
- Direct API checks of permissions: an Edit user deleting a task gets 403, changing config gets 403, and moving an item back to the first status gets 400; a View user changing status gets 403; a request without the CSRF header gets 403.
- Daily job: emails delivered to a local SMTP server; a second run the same day was skipped.
- Live email path (9 Dec 2026): the hourly job queued 2 task emails, the Apps Script sent them from the sending account ("Sent 2 email(s)") and labelled both threads; the same run read 3 tagged replies over IMAP.

---

## 16. Limitations and upgrade path

| Limitation (free tier) | Effect | Fix |
|---|---|---|
| Render Free sleeps after 15 min idle | First visit after idle takes ~1 minute | Render Starter (~$7/mo), no code change |
| Neon Free: 1 GB, 100 compute-hours/month | Plenty for a team tracker | Neon paid plan if usage grows |
| Hourly job wakes Render and Neon 24 times a day | Uses more of Neon's free compute hours | Lower the schedule in task-emails.yml if needed |
| GitHub schedules can run late | The digest and ETA emails go on the first hourly run after the digest hour (about 9:05 IST by default), sometimes later | Acceptable, or use cron-job.org |
| Render Free blocks outgoing SMTP | Emails wait in the outbox until the Apps Script's next hourly run, so they can be up to about an hour later than due | Render Starter or another host with SMTP: leave `MAIL_RELAY_SECRET` empty |
| Sending limits | Apps Script sends up to 1,500 recipients a day from a Workspace account (100 from a personal Gmail); the app sends at most 150 task emails per hourly run and 350 per 24 hours | Brevo, Resend or SES for larger volumes |
| Email replies are read once an hour | Notes from replies appear up to an hour later; replies older than 14 days are ignored | – |
| WhatsApp reminders are manual (link) | One click per DRI | WhatsApp Business API (paid) |
| Updates from other users refresh every 30 s (not while typing, in a dialog, or on Upload / Setup / Users) | Not instant | Server-Sent Events or WebSockets |

### Ideas for later
- "Forgot password" emails users a reset link they can use themselves
- Meeting entity (link items to a specific CEO meeting date or agenda)
- Weekly summary email to the CEO / Chief of Staff (overdue items by department)
- Comments and @mentions on items
- Google Sheets two-way sync
- SSO with Google Workspace

---

## 17. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Can't reach the server… waking up" | Render Free was asleep; wait about 60 seconds and retry |
| Render deploy fails: `DATABASE_URL is not set` | Add it in Render → Environment |
| Startup error mentioning SSL / certificate | Use Neon's connection string exactly as given (with `sslmode=require`) |
| "No users exist yet" in logs | Set `ADMIN_EMAIL` + a long, unique `ADMIN_PASSWORD` (12+ chars) and redeploy, or run `create-admin.js` |
| Reminders say "Email is not set up" | Add `SMTP_USER`, plus `MAIL_RELAY_SECRET` (relay) or `SMTP_PASS` (direct), on Render |
| Gmail "Invalid login" | Use an App Password (2-Step Verification must be on), not your normal password |
| Hourly result shows a "Connection timeout" error for task emails | The host blocks SMTP (Render Free does): set up the Apps Script relay (§12 Step 7) |
| `outbox.waiting` stays above 0 | The Apps Script isn't running: check its **Triggers** (run `setup` again) and **Executions** for errors |
| Apps Script: "The tracker refused the secret" | `RELAY_SECRET` and `MAIL_RELAY_SECRET` differ, or the secret is under 24 characters |
| Apps Script: "Authorization required" | The account's permission was removed: run `setup` and allow again |
| `outbox.gaveUp` above 0 | Gmail refused those emails 5 times (bad address or daily quota); see the `error` column in `mail_outbox` |
| A DRI gets no email | Make them a user (pick them from the DRI dropdown) or add their email in DRI contacts. A first name alone works if only one contact has that first name |
| A reply was not added to the task | The sender isn't the task's DRI, Central team DRI or creator; Gmail didn't verify the sender (`unverified` count); the subject lost its `[#…]` tag; a collated reply's lines don't start with a task tag; the mail was already read; or it is older than 14 days |
| A task email came later than expected | Expected: emails are queued at :05 and sent on the Apps Script's next hourly run. Several tasks for the same DRI and review also wait for each other (§10) |
| The digest didn't go today | Today isn't a digest day, the digest is off, or it is before the digest hour (Fields & setup → Reminders) |
| New items emailed nobody after a bulk upload | Expected: uploads skip the "new task" email unless "Email each DRI" was ticked |
| GitHub workflow returns 401 | `CRON_GITHUB_REPO` on Render doesn't match the repo, or a `CRON_SECRET` set in GitHub doesn't match Render's |
| GitHub workflow stopped running | Repo is public and had no commits for 60 days; re-enable the workflow from the Actions tab or push a commit |
| Upload: "rows outside your departments" | Fix the Department column or pick a fallback department |
| User sees no tasks | Check their departments in Users & roles (Edit and View with All, or none picked, see everything) |
| "Too many login attempts" | Wait 15 minutes |

---

*Licence: private / internal use.*
