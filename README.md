# Action Item Tracker

Collects action items from each department's meeting, organises them (overview, table, board, by DRI) and emails every DRI about their tasks on a schedule you set. Replies to those emails are added to the task as status notes.

**Stack:** Node.js 22 + Express · PostgreSQL (Neon) · vanilla JS single-page app
**Hosting (production):** frontend on **GitHub Pages**, backend API on **Render**.
**Cost:** ₹0. GitHub Pages (frontend) + Render Free (API) + Neon Free (database) + GitHub Actions (deploy, daily and hourly triggers) + Gmail SMTP (email).

Full documentation: [docs/ACTION_ITEM_TRACKER.md](docs/ACTION_ITEM_TRACKER.md)

## Branches

| Branch | Purpose |
|---|---|
| `production` | Released code (default branch; the scheduled email workflows run from here). |
| `production-frontend` | **Live frontend.** Every push deploys `public/` + `shared/` to GitHub Pages. |
| `production-backend` | **Live backend.** Render deploys the API from this branch. |
| `development` | Integration branch. Test here before releasing. |
| `development-frontend` | Frontend work (`public/`, `shared/`). Merge into `development`. |
| `development-backend` | Backend work (`src/`, `scripts/`, `shared/`). Merge into `development`. |

Normal flow: `development-frontend` / `development-backend` → `development` → `production`, then `production` → `production-frontend` and `production-backend` to release. Release the backend first when both change, since the new frontend may need the new API.

## Project layout

```
src/          backend: Express API, database, validation, reminder mailer
shared/       logic used by both browser and server (roles, due buckets, reminder text)
public/       frontend: index.html, app.js, app.css, config.js (API address)
scripts/      create-admin.js (lockout recovery), send-reminders.js
.github/      pages.yml (frontend → GitHub Pages), task-emails.yml (hourly: replies, per-task emails, digest),
              daily-reminders.yml (digest on demand)
render.yaml   Render Blueprint (free web service, API from production-backend)
```

## Deploy (about 25 minutes, free)

The frontend (GitHub Pages) and the API (Render) are on different sites. Logins use a bearer token kept in the browser, not a cookie, so this works in Safari and on iPhones too. The API only answers browsers from the address in `FRONTEND_ORIGIN`.

1. **Neon:** create a free project in AWS Asia Pacific (Singapore). Click Connect, turn on connection pooling and copy the connection string.
2. **Render (backend):** New → Blueprint → pick this repo (it deploys the `production-backend` branch). Fill in:
   - `DATABASE_URL`
   - `ADMIN_EMAIL`, `ADMIN_NAME` and `ADMIN_PASSWORD` (temporary, 8+ characters)
   - `FRONTEND_ORIGIN` = `https://rajaschaudhari-ig.github.io`
   - `APP_URL` = `https://rajaschaudhari-ig.github.io/action-tracker/` (the link in emails)

   Click Apply and wait until it is Live. Its address looks like `https://action-tracker-xxxx.onrender.com`.
3. **GitHub settings:** in this repo's Settings:
   - **Pages** → Source: **GitHub Actions**.
   - **Secrets and variables → Actions → Variables:** add `API_URL` = the Render address.
   - No secret to copy: the email workflows prove who they are with a token GitHub signs for each run, and the API accepts runs from the repo in `CRON_GITHUB_REPO`.
4. **Publish the frontend:** push to `production-frontend`, or run Actions → "Frontend to GitHub Pages" → Run workflow. Then open `https://rajaschaudhari-ig.github.io/action-tracker/`, log in and set your own password.
5. **Gmail:** turn on 2-Step Verification, create an App Password at https://myaccount.google.com/apppasswords, and set `SMTP_USER` and `SMTP_PASS` on Render. The same App Password is used to read replies (IMAP). Test from Actions → Hourly task emails → Run workflow.

**GitHub Pages and private repositories:** on a free GitHub account, Pages only works for **public** repositories. A private repository needs GitHub Pro or a Team plan.
- If you make this repository public:
  - Nothing secret is in the code; secrets live in Render and in GitHub's secret settings.
  - Scheduled workflows pause after 60 days without commits, and GitHub emails you first. Re-enable them from the Actions tab, or push any commit.

## Local development

```bash
cp .env.example .env      # set DATABASE_URL (a Neon branch works well)
npm install
npm run dev               # http://localhost:3000
```

Other commands: `npm run reminders -- --force`, `node scripts/create-admin.js you@co.com "Your Name" 'NewPass123'`, `npm run check` (syntax check).
