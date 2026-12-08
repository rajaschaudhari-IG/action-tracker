# Action Item Tracker: Full Software Documentation

**Owner:** Rajas Chaudhari (Program Manager, CEO meetings)
**Version:** 1.0
**Stack:** Node.js 22 + Express · PostgreSQL (Neon) · Vanilla JS single-page app
**Hosting:** Render Free (app) + Neon Free (database) + GitHub Actions (daily scheduler) + Gmail SMTP (emails). Every part is free and none of it expires.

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
10. [Daily reminders](#10-daily-reminders)
11. [Security](#11-security)
12. [Deployment guide](#12-deployment-guide)
13. [Environment variables](#13-environment-variables)
14. [Operations runbook](#14-operations-runbook)
15. [Local development](#15-local-development)
16. [Limitations and upgrade path](#16-limitations-and-upgrade-path)
17. [Troubleshooting](#17-troubleshooting)

---

## 1. Overview

The Action Item Tracker collects action items from each department's meeting, organises them in several views, and reminds every DRI (Directly Responsible Individual) each day about overdue and upcoming work.

**Departments (default):** one per tab of the "Action Items" Google Sheet: Sales, Accelerate OPS, Product, Lender Management, Hiring Team, Finance Sync, Central Team, Central Team Adhoc. An Admin plus can add, rename or remove departments.

**Default fields:** the sheet's columns: Review date, City, Business (DIY / Lending / DMP / Global), Topic, DRI, Central team DRI, ETA (Closure date), Status, Notes, Assigned by. The sheet's "Status Comments (DRI)" column is the item's status-note history. An Admin plus can add custom fields of any type.

**Statuses (default):** Not picked, Picked, Blocked, Deprioritised, Finished.
- The **first** status means nobody has picked the item up yet. It is highlighted on the Overview and in the Tracker.
- **Finished** is the done status.
- **Deprioritised** is an *on hold* status: it never goes overdue and gets no ETA emails. An Admin plus can mark any status as on hold.
- Older data is moved over once, automatically: Continuous task (Not Picked) → Not picked; WIP and Continuous task (Picked) → Picked; Completed → Finished.

**Adding an item:** Topic, City and Business are required (an Admin plus can mark other fields required). City is a dropdown: Mumbai, Hyderabad, Pune, Chennai, Bangalore, Kolkata, Delhi, Global. **Assigned by** is filled in automatically with the name of whoever adds the item. The ETA defaults to 7 days from today (configurable) if left unchanged.

**Filters:** every view (Overview, Tracker, All items, Board, By DRI) has the same filter bar: Department, City, Business, DRI, Central team DRI, Status, a Review date range and an ETA range.

**Central team DRI:** the central-team person who follows up on an item. The Tracker and By DRI views can count and group by Central team DRI. Each day's reminder to a Central team DRI also lists the overdue or due-today items they follow up on.

**Problems it solves:**
- Action items from CEO and department meetings are scattered across sheets and chats
- Nobody owns follow-up, so things slip quietly
- There's no single view of what's overdue, who owns it, and which department is behind

---

## 2. Features

### Capture
- **Bulk upload** from `.xlsx`, `.xls`, `.csv` or `.tsv` files, or rows pasted directly from Excel or Google Sheets
- **Automatic column matching.** For example, "Owner" maps to DRI and "Due Date" maps to Completion Date.
- **One sheet per department** is supported: the sheet name is used as the department (the longest matching department name wins)
- **The whole "Action Items" workbook imports in one go** (download it as .xlsx):
  - Meeting tabs become items.
  - The "Email Mapping" tab (Name and Email columns) fills DRI contacts.
  - The "Tracker" summary tab is skipped.
  - "Status Comments (DRI)" becomes each item's first status note.
  - Review dates in the future are flagged as likely typos.
- **Duplicate skipping**, where a duplicate means the same department, topic and DRI
- **DRI contacts** are captured from "DRI Email" and "DRI Phone" columns
- **Manual add and edit** through a form generated from the current field list

### Organise
| View | What it shows |
|---|---|
| **Overview** | Filters for department, review date range, City and Business. Counts for open, not picked up, overdue, due today, due soon and closed in the last 7 days. A drill-down table, **Status by department**: select a department to see its DRIs (or Central team DRIs) with their counts per status, then select a person to see their items grouped by status. Every number opens those items. Below it: progress per department, the DRIs with the most overdue items, and items needing attention. |
| **Tracker** | The sheet's Tracker tab: items per person and status, plus overdue and total columns. By DRI it is split per department; by Central team DRI it is one table. Select a number to open those items. |
| **All items** | A table you can sort, filter (search, status, DRI, due bucket, department) and group by any dropdown, person, tag or date field. You can change status or department, or delete, for many items at once, and copy rows as CSV. |
| **Board** | Kanban columns by status |
| **By DRI** | One card per person listing their open items |
| **Reminders** | The daily message for each DRI, with Email, WhatsApp, Copy and Send now buttons |

### Due buckets
Every item falls into exactly one bucket, worked out in IST:

| Bucket | Rule |
|---|---|
| Done | Status equals the configured "done" status |
| On hold | Status is one of the on-hold statuses (default: Deprioritised); never overdue |
| Overdue | Completion Date is before today |
| Due today | Completion Date is today |
| Due soon | Within the next *N* days (default 3, configurable) |
| Later | Further out |
| No date | No Completion Date set |

### Status updates and audit trail
- Every status change saves who made it, when, the new status, and an optional note
- Status notes are limited to **500 words**, with a live word counter
- Each item keeps its last 50 updates, newest first
- The time an item was completed is recorded automatically

### Reminders
- Fully editable in **Fields & setup → Reminders**: the list of per-task emails (N hours after it is added, N days before the ETA, N days after the ETA), the hour emails go out (IST), and which days the daily digest is sent
- Default: an email 3 hours after an item is added, 3 days and 1 day before its ETA, and a daily digest Monday to Saturday at 9 AM IST
- **Replies become status notes:** each task email has a tag like `[#1a2b3c4d]` in its subject. When the DRI replies, the reply text is added to the item as a status note (marked "email reply" in its history). If the reply's first line is `Status: Picked` (or any other status), the status changes too. The app reads the Gmail inbox of `SMTP_USER` over IMAP with the same App Password. Replies to the daily digest are not captured
- An automatic daily email to every DRI (the digest)
- Manual sending: "Email all now", or "Send now" for a single DRI
- Fallback for DRIs without email: a pre-filled email link, a WhatsApp link (`wa.me`), or copy to clipboard



---

## 3. Roles and permissions

All permissions are **enforced on the server**. The UI only hides controls a user can't use.

| Capability | Admin plus | Admin | Edit plus | Edit | View |
|---|:-:|:-:|:-:|:-:|:-:|
| See tasks | All depts | All depts | Assigned depts | Assigned (or all) | Assigned (or all) |
| Add / edit / delete tasks | ✅ | ✅ | ✅ own depts | ❌ | ❌ |
| Bulk upload | ✅ | ✅ | ✅ own depts | ❌ | ❌ |
| Bulk status / move / delete | ✅ | ✅ | ✅ own depts | ❌ | ❌ |
| Update status + note | ✅ (any status) | ✅ (any status) | ✅ (any status) | ✅ any except back to the first ("not picked") status | ❌ |
| Reminders tab, DRI contacts | ✅ | ✅ | ✅ own depts | ❌ | ❌ |
| "Email all now" / "Send now" | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Fields & setup** (fields, departments, statuses) | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Users & roles** (create, assign, reset, deactivate) | ✅ | ❌ | ❌ | ❌ | ❌ |
| Delete all done items / delete everything | ✅ | ❌ | ❌ | ❌ | ❌ |

**Rules**
- **Edit plus** must have at least one department.
- **Edit** and **View** with no departments picked can see all departments.
- An **Edit** user must write a note when marking a task Completed. The note is optional for other statuses.
- There must always be **at least one active Admin plus**. The server blocks demoting or deactivating the last one.
- Role and department changes apply on the user's **next request**, because the server reloads the user on every call. Deactivating a user or resetting their password logs them out immediately.

---

## 4. Architecture

```
┌──────────────────────────┐
│  GitHub Pages (SPA)      │  index.html + app.js + app.css + shared/core.js + config.js
│  login · views · upload  │  SheetJS (cdnjs) parses Excel in the browser
└────────────┬─────────────┘
             │ HTTPS · CORS · Authorization: Bearer <token> · X-Requested-With header
             ▼
┌──────────────────────────┐
│  Render Free Web Service │  Node 22 + Express (API; also serves the frontend for local use)
│  • CORS for Pages origin │
│  • /api/* JSON API       │  helmet CSP · rate-limited login · bcrypt
│  • role + dept checks    │  login tokens: SHA-256 stored in Postgres
│  • reminder mailer       │  nodemailer → Gmail SMTP
└────────────┬─────────────┘
             │ TLS (pooled connection)
             ▼
┌──────────────────────────┐
│  Neon Free Postgres      │  users · items (JSONB values) · settings
│  (Singapore region)      │  people · reminder_runs · session
└──────────────────────────┘

┌──────────────────────────┐   POST /api/cron/daily (GitHub OIDC token)  
│  GitHub Actions (cron)   │ ─────────────────────────────────────────▶ app
│  08:45 IST, Mon–Sat      │   wakes the free service, sends emails,
└──────────────────────────┘   prunes expired sessions
```

### Design decisions

| Decision | Why |
|---|---|
| **Frontend on GitHub Pages, API on Render** | Pages serves the static files free and never sleeps; Render runs the API. They are on different sites, so login uses a bearer token in localStorage (third-party cookies are blocked by Safari) and the API allows CORS only from `FRONTEND_ORIGIN` |
| **Custom fields stored as JSONB (`items.v`)** | Adding a field is a settings change, not a database migration |
| **`shared/core.js` used by browser and server** | Permissions, due buckets and reminder text can never disagree between the two |
| **Sessions in Postgres, not memory** | Survive restarts and the free tier going to sleep |
| **No background interval jobs in the app** | Lets Neon scale to zero, saving free compute hours. The daily job comes from outside (GitHub Actions). |
| **Excel parsed in the browser** | Keeps the server light; it receives clean JSON, which it validates again |
| **Plain JavaScript frontend, no build step** | Nothing to compile; fast to change |

### Tech stack

| Layer | Technology |
|---|---|
| Frontend | HTML, CSS (light and dark mode), vanilla JS, SheetJS 0.18.5, Inter font |
| Backend | Node 22, Express 4, helmet, express-rate-limit, bcryptjs, nodemailer, pg |
| Database | PostgreSQL 16 (Neon) |
| Scheduler | GitHub Actions `schedule` |
| Email | Gmail SMTP with an App Password |

---

## 5. Project structure

```
action-tracker/
├── src/
│   ├── server.js        Express app: middleware, auth, all API routes, static hosting, error handler
│   ├── db.js            pg pool, schema (auto-created at startup), config get/save, first-admin bootstrap
│   ├── validate.js      Cleans config, items and notes; HttpError
│   └── mailer.js        Builds and sends the daily DRI emails; records each run
├── shared/
│   └── core.js          Roles, permissions, default config, dates, due buckets, reminder text (works in browser and Node)
├── public/
│   ├── index.html       App shell
│   ├── app.js           The whole UI: login, views, editor, upload, users, reminders
│   └── app.css          Styles
├── scripts/
│   ├── create-admin.js  Create or reset an Admin plus (lockout recovery)
│   └── send-reminders.js  Send today's reminders from the command line
├── .github/workflows/
│   └── daily-reminders.yml  Free daily trigger
├── render.yaml          Render Blueprint (free web service)
├── .env.example         Template for local environment variables
├── package.json / package-lock.json
└── README.md            Short deploy guide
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
| role | TEXT | `admin_plus` · `admin` · `edit_plus` · `edit` · `view` |
| departments | TEXT[] | empty for admins |
| active | BOOLEAN | deactivated users can't log in |
| must_change_password | BOOLEAN | true for new users and after a reset |
| created_at, last_login_at | TIMESTAMPTZ | |

### `items`
| Column | Type | Notes |
|---|---|---|
| id | UUID PK | generated by the server |
| dept | TEXT | indexed |
| v | JSONB | field values, keyed by field key (`topic`, `created`, `dri`, `due`, `status`, `f_priority`, …) |
| notes | JSONB | `[{at, by, byName, status, text}]`, last 50 kept |
| done_at | TIMESTAMPTZ | set when the item enters the done status |
| created_at, updated_at | TIMESTAMPTZ | |
| created_by, updated_by | INT → users | set to null if the user is deleted |

### `settings`
Key–value store. The key `config` holds the field list, departments, statuses and reminder settings (see §7).

### `people` (DRI contacts)
| Column | Notes |
|---|---|
| key | the name with everything except lowercase letters and digits removed (`"Priya Sharma"` → `priyasharma`) |
| name, email, phone | |

### `reminder_runs`
One row per day (`run_date` PK) with counts of sent and skipped emails and the detail for each DRI. Prevents duplicate daily sends.

### `session`
Login sessions: one row per bearer token (`sid` is the SHA-256 of the token, `sess` holds `{uid}`). Expired rows are cleared by the daily job.

---

## 7. Configuration and custom fields

Stored in `settings.config`:

```json
{
  "departments": ["Sales", "Product", "Lender Side", "HR / TA"],
  "fields": [
    {"key": "topic",   "label": "Action Item Topic", "type": "text",   "builtin": true},
    {"key": "created", "label": "Creation Date",     "type": "date",   "builtin": true},
    {"key": "dri",     "label": "DRI",               "type": "person", "builtin": true},
    {"key": "due",     "label": "Completion Date",   "type": "date",   "builtin": true},
    {"key": "status",  "label": "Status",            "type": "select", "builtin": true,
     "options": ["Not Started", "Picked", "In Progress", "Blocked", "Completed"]},
    {"key": "f_priority", "label": "Priority", "type": "select", "options": ["High", "Medium", "Low"]}
  ],
  "doneStatus": "Completed",
  "soonDays": 3,
  "sender": "Rajas · PMO",
  "includeLater": true
}
```

### Field types
| Type | Input | Stored as |
|---|---|---|
| `text` | single line | string (≤ 500 chars; topic ≤ 1000) |
| `longtext` | text area | string (≤ 5000) |
| `date` | date picker | `YYYY-MM-DD` |
| `select` | dropdown | string from `options` |
| `tags` | comma list with suggestions | array of strings (≤ 30) |
| `person` | name with suggestions; separate several names with commas | string |
| `number` | number | number |

### Rules
- Built-in fields can be renamed and hidden but not deleted (Topic can't be hidden).
- Custom field keys are created automatically as `f_<label>`.
- At most 40 fields and 50 departments.
- A department can't be removed while it still has tasks. Renaming a department updates every task and every user's department list in one database transaction.
- If the done status is removed, the last status option becomes the done status.

---

## 8. API reference

Base path: `/api`. Every request and response is JSON.
**Every non-GET request needs** the header `X-Requested-With: fetch` (CSRF protection).
Authentication uses a bearer token: `POST /auth/login` returns `{user, token}` and the browser sends `Authorization: Bearer <token>` on every call. Only the token's SHA-256 is stored (in the `session` table). Tokens last 30 days and slide forward with use.

### Auth
| Method | Path | Who | Body | Returns |
|---|---|---|---|---|
| POST | `/auth/login` | public (10 attempts / 15 min per IP) | `{email, password}` | `{user}` |
| POST | `/auth/logout` | any | – | `{ok}` |
| GET | `/auth/me` | logged in | – | `{user}` |
| POST | `/auth/password` | logged in | `{current, next}` (8+ chars) | `{ok}` |

Users who must change their password can only call `/auth/me`, `/auth/password` and `/auth/logout`. Everything else returns 403.

### Data and items
| Method | Path | Who | Body / notes |
|---|---|---|---|
| GET | `/data` | any | `{user, config, items (scoped to the user's departments), people, mailEnabled, today, lastReminderRun}` |
| POST | `/items` | Admin plus, Admin, Edit plus (own depts) | `{dept, v, note?}` |
| PUT | `/items/:id` | same | `{dept, v, note?}`; a status change adds a note entry |
| PATCH | `/items/:id/status` | anyone allowed to update status | `{status, note?}`; Edit users cannot move an item back to the first status, and need a note for Completed |
| DELETE | `/items/:id` | Admin plus, Admin, Edit plus (own depts) | – |
| POST | `/items/bulk` | same | `{items: [{dept, v}]}` (≤ 3000 per request) → `{inserted, rejected: [{row, error}]}` |
| POST | `/items/bulk-delete` | same | `{ids}`; only deletes items the user may edit |
| POST | `/items/bulk-update` | same | `{ids, status}` or `{ids, dept}` |
| POST | `/items/delete-done` | Admin plus | – |
| POST | `/items/delete-all` | Admin plus | `{confirm: "DELETE"}` |

### Config, contacts, users
| Method | Path | Who | Body |
|---|---|---|---|
| PUT | `/config` | Admin plus | `{config, renames?: {"Old": "New"}}` |
| PUT | `/people` | managers | `{name, email, phone}` (insert or update) |
| POST | `/people/bulk` | managers | `{people: [...]}`; only fills in empty email or phone |
| DELETE | `/people/:key` | managers | – |
| GET | `/users` | Admin plus | – |
| POST | `/users` | Admin plus | `{name, email, role, departments, password?}` → `{id, tempPassword}` |
| PUT | `/users/:id` | Admin plus | `{name?, role?, departments?, active?}` |
| POST | `/users/:id/reset-password` | Admin plus | → `{tempPassword}` and the user is logged out |

### Reminders and system
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/reminders/send` | Admin plus, Admin | `{names?: [...]}`; always sends, even if today's run already happened |
| POST | `/cron/daily` | `Authorization: Bearer <GitHub OIDC token or CRON_SECRET>` | Sends today's emails once a day and prunes expired sessions |
| POST | `/cron/hourly` | `Authorization: Bearer <GitHub OIDC token or CRON_SECRET>` | Sends each task's own emails that are due (see Task emails); each is sent once |
| GET | `/healthz` | public | `{ok: true}` for Render's health check |

### Errors
`{ "error": "message" }`. Status codes: `400` invalid input · `401` not logged in · `403` not allowed · `404` not found · `429` too many login attempts · `500` server error (details are logged on the server, never sent to the browser).

---

## 9. Bulk upload rules

### Column matching
Headers are compared after lowercasing them and removing everything except letters and digits.

| Field | Recognised headers |
|---|---|
| Department | department, dept, team, function, vertical, bu, business unit |
| Action Item Topic | action item topic, action item(s), action, task(s), topic, item, description, action point(s), AP, todo |
| Creation Date | creation date, created, created on, date, meeting date, raised on, start date |
| DRI | DRI, owner, assignee, assigned to, responsible, POC, SPOC |
| Completion Date | completion date, due date, due, deadline, target date, ETA, TAT, closure date, end date |
| Status | status, state, progress, current status |
| DRI email | email, DRI email, owner email, email ID, mail |
| DRI phone | phone, whatsapp, mobile, phone number, contact number |

- A header that matches an existing field's label maps to that field.
- An Admin plus can turn unmatched columns into **new fields**; the type is guessed (date, number, tags, dropdown, long text, text). For other roles, unmatched columns are ignored.
- Serial-number columns (Sr No, S.No, ID…) are ignored automatically.

### Date formats accepted
`2026-11-18`, `18/11/2026` (Indian day/month by default; switched to month/day when the day is clearly above 12), `18-11-26`, `18 Nov 2026`, `18th Nov`, `Nov 18, 2026`, and Excel date serial numbers.

### Department matching
Exact name → a word inside the name (`HR` or `TA` → "HR / TA") → partial match (`Lender` → "Lender Side") → keywords (`NBFC`, `bank`, `partner` → Lender; `talent`, `recruit`, `hiring` → HR / TA) → sheet name → the fallback chosen in the upload screen. Rows outside the uploader's departments are skipped and counted.

### Status matching
| Uploaded value | Becomes |
|---|---|
| done, completed, closed, resolved, finished | the done status |
| picked, assigned, acknowledged | Picked |
| WIP, in progress, ongoing, started | In Progress |
| blocked, on hold, stuck, delayed, at risk | Blocked |
| open, pending, todo, new, yet to start, blank | the first status (Not Started) |
| anything else | added as a new status (Admin plus only); otherwise the first status |

---

## 10. Daily reminders

### Flow
1. GitHub Actions runs every hour (`task-emails.yml`) and calls `POST /api/cron/hourly`. That run reads email replies, sends the per-task emails that are due, and sends the digest once the configured hour has passed on a digest day (`daily-reminders.yml` can still call `POST /api/cron/daily` by hand). It retries 6 times, 20 seconds apart, to allow for the free service waking up.
2. The server accepts either a GitHub Actions OIDC token (signature checked against GitHub's published keys; issuer, audience `action-tracker-cron`, expiry and `repository` = `CRON_GITHUB_REPO` checked) or `CRON_SECRET` (timing-safe comparison).
3. If `reminder_runs` already has a row for today, it stops (no duplicates).
4. For each DRI with open items, it builds the message and finds an email: **DRI contacts first**, then an **active app user with the same name**.
5. It sends through Gmail SMTP and records the counts of sent and skipped emails and the per-DRI detail.
6. It deletes expired login sessions.

### Message format
```
Subject: Action items: 1 overdue, 0 due today — 18 Nov

Hi Priya,

Your open action items as of 18 Nov:

🔴 OVERDUE (1)
• [Sales] Send Q3 deck — Not Started · was due 15 Nov (3d late)

🟠 DUE TODAY (n)
🟡 DUE IN NEXT 3 DAYS (n)
⚪ OTHER OPEN ITEMS (n)        ← only if "Include items not yet urgent" is on

Please update the status, or share a revised ETA for anything at risk.

Thanks,
<Signed as>

Open the tracker: <APP_URL>
```

### Multiple DRIs
`"Priya, Amit"`, `"Priya & Amit"`, `"Priya / Amit"` and `"Priya and Amit"` all count as two DRIs. Each person gets the item in their own message.

---

## 11. Security

| Area | Measure |
|---|---|
| Passwords | bcrypt (cost 12), at least 8 characters, temporary passwords must be changed at first login |
| Sessions | Random 256-bit bearer tokens; only their SHA-256 is stored in Postgres; 30-day sliding expiry; ended on logout, deactivation or password reset. A strict Content-Security-Policy (meta tag on Pages, header on Render) limits what the page can load or call |
| Brute force | Login limited to 10 attempts per 15 minutes per IP; the same error message for a wrong email or a wrong password |
| CSRF | Not possible with bearer tokens (browsers never attach them on their own); a required `X-Requested-With` header on every non-GET request also forces a CORS preflight |
| XSS | All user text is escaped before display; strict CSP via helmet (scripts only from the app itself and cdnjs; no inline scripts) |
| Authorization | Checked on every call against a freshly loaded user record; department scope applied in SQL for reads |
| Input | Server-side cleaning of config, items, notes and contacts; length limits; date format checks; department allow-list |
| Secrets | Cron calls use GitHub-signed OIDC tokens, so no shared secret leaves Render; `CRON_SECRET` (optional) is generated by Render; nothing secret is committed (`.env` is in `.gitignore`) |
| Database | TLS with certificate verification to Neon; parameterised queries throughout |
| Last admin | At least one active Admin plus is always kept |

---

## 12. Deployment guide

**Time:** about 20 minutes. **Cost:** ₹0.

### Step 1: Neon (database)
1. Sign up at https://neon.com and create a project in **AWS Asia Pacific (Singapore)**.
2. Click **Connect**, turn on **Connection pooling**, and copy the string (it ends with `?sslmode=require`).

### Step 2: GitHub (code)
1. Create a **private** repository (scheduled workflows in public repos pause after 60 days without commits).
2. Push the code:
   ```bash
   cd action-tracker
   git init && git add . && git commit -m "Action Item Tracker"
   git branch -M main
   git remote add origin https://github.com/<you>/action-tracker.git
   git push -u origin main
   ```
   Or upload through the GitHub website; make sure the `.github` folder is included.

### Step 3: Render (app)
1. Go to Render Dashboard → **New → Blueprint** and select the repo.
2. Enter: `DATABASE_URL` (from Neon), `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` (temporary, 8+ chars). Leave `APP_URL` and the SMTP values blank for now.
3. Click **Apply**. When it shows **Live**, open `https://<service>.onrender.com`, log in, and set your own password.
4. Go to Environment → set `APP_URL` to the service address.

### Step 4: GitHub Actions (daily trigger)
Repo → Settings → Secrets and variables → Actions → add:
- Variable `API_URL` = `https://<service>.onrender.com`

Test it from Actions → **Daily DRI reminders** → **Run workflow**.

### Step 5: Gmail (emails)
1. Turn on 2-Step Verification on the sending Google account.
2. Create an App Password at https://myaccount.google.com/apppasswords.
3. On Render, set `SMTP_USER` (the Gmail address) and `SMTP_PASS` (16 characters, no spaces).

### Step 6: First use
1. **Fields & setup**: check the departments and statuses, and add custom fields (e.g. Priority, Meeting).
2. **Users & roles**: add department heads and DRIs, then share the login details privately.
3. **Bulk upload**: click Copy template, fill it in Excel, and upload.
4. **DRI contacts**: make sure every DRI has an email.

---

## 13. Environment variables

| Variable | Required | Example / notes |
|---|---|---|
| `DATABASE_URL` | ✅ | Neon pooled connection string |
| `FRONTEND_ORIGIN` | ✅ (prod) | The GitHub Pages origin allowed to call the API, e.g. `https://rajaschaudhari-ig.github.io` |
| `CRON_GITHUB_REPO` | ✅ for auto emails | `owner/repo` whose GitHub Actions may call the cron endpoints (OIDC) |
| `CRON_SECRET` | optional | Generated by Render; only needed to call the cron endpoints from somewhere other than GitHub Actions |
| `NODE_ENV` | ✅ | `production` (production mode) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | first start | Only used when the database has no users |
| `APP_URL` | recommended | The GitHub Pages address, added as a link in emails |
| `APP_TIMEZONE` | optional | Default `Asia/Kolkata` |
| `SMTP_USER` / `SMTP_PASS` | for email | Gmail address + App Password |
| `SMTP_HOST` / `SMTP_PORT` | optional | Default `smtp.gmail.com` / `465` |
| `MAIL_FROM` | optional | Default `"<Signed as> <SMTP_USER>"` |
| `PORT` | auto | Set by Render |

---

## 14. Operations runbook

| Task | How |
|---|---|
| Add a user | Users & roles → **Add user** → copy the login details → send privately |
| Change role or departments | Users & roles → role dropdown and department chips (saved immediately) |
| Forgotten password | Users & roles → **Reset password** → share the new temporary password |
| Remove access | **Deactivate** (keeps their history; logs them out immediately) |
| Locked out of every Admin plus account | From a laptop: `DATABASE_URL=... node scripts/create-admin.js you@co.com "Your Name" 'NewPass123'` |
| Resend today's reminders | Reminders → **Email all now** (or GitHub → Run workflow; skipped if already sent today) |
| Check last automatic run | Reminders tab header shows the date, number sent and number without email |
| Export data | All items → **Copy as CSV**, paste into Excel (includes the latest status note) |
| Back up | Run `pg_dump "$DATABASE_URL" > backup.sql` monthly (Neon's built-in restore window on the free plan is short) |
| Clean up | Fields & setup → **Delete all done items** |
| Deploy a change | Push to `main`; Render redeploys automatically |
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
npm run reminders -- --force                # send today's reminders from the command line
node scripts/create-admin.js email "Name" pass
```

### How it was tested
- End-to-end in a real browser (Playwright + Chrome) against Postgres 16: login, forced password change, bulk upload, user creation, and each role's view.
- Direct API checks of permissions: an Edit user deleting a task gets 403, changing config gets 403, and moving an item back to the first status gets 400; an Edit plus user creating a task outside their department gets 403; a View user changing status gets 403; a request without the CSRF header gets 403.
- Daily job: emails delivered to a local SMTP server; a second run the same day was skipped.

---

## 16. Limitations and upgrade path

| Limitation (free tier) | Effect | Fix |
|---|---|---|
| Render Free sleeps after 15 min idle | First visit after idle takes ~1 minute | Render Starter (~$7/mo), no code change |
| Neon Free: 1 GB, 100 compute-hours/month | Plenty for a team tracker | Neon paid plan if usage grows |
| GitHub schedules can run late | Emails may arrive a few minutes after 8:45 | Acceptable, or use cron-job.org |
| Gmail sending limits | About 500 emails/day on a personal account | Brevo, Resend or SES for larger volumes |
| WhatsApp reminders are manual (link) | One click per DRI | WhatsApp Business API (paid) |
| Updates from other users refresh every 30 s | Not instant | Server-Sent Events or WebSockets |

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
| "No users exist yet" in logs | Set `ADMIN_EMAIL` + `ADMIN_PASSWORD` (8+ chars) and redeploy, or run `create-admin.js` |
| Reminders say "Email is not set up" | Add `SMTP_USER` and `SMTP_PASS` on Render |
| Gmail "Invalid login" | Use an App Password (2-Step Verification must be on), not your normal password |
| A DRI gets no email | Add their email in DRI contacts, or make sure their user name exactly matches the DRI name |
| GitHub workflow returns 401 | `CRON_GITHUB_REPO` on Render doesn't match the repo, or a `CRON_SECRET` set in GitHub doesn't match Render's |
| GitHub workflow stopped running | Repo is public and had no commits for 60 days; make it private or push a commit |
| Upload: "rows outside your departments" | Edit plus users can only upload to their own departments; fix the Department column or pick a fallback |
| User sees no tasks | Check their departments in Users & roles (Edit plus with none sees nothing) |
| "Too many login attempts" | Wait 15 minutes |

---

*Licence: private / internal use.*
