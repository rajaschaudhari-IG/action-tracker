# Action Item Tracker

Collects action items from each department's meeting, organises them (overview, table, board, by DRI) and emails every DRI a daily reminder about overdue and upcoming work.

**Stack:** Node.js 22 + Express · PostgreSQL (Neon) · vanilla JS single-page app
**Cost:** ₹0. Render Free (app) + Neon Free (database) + GitHub Actions (daily and hourly triggers) + Gmail SMTP (email).

Full documentation: [docs/ACTION_ITEM_TRACKER.md](docs/ACTION_ITEM_TRACKER.md)

## Branches

| Branch | Purpose |
|---|---|
| `production` | Live code. Render deploys from this branch. |
| `development` | Integration branch. Test here before merging into `production`. |
| `development-frontend` | Frontend work (`public/`, `shared/`). Merge into `development`. |
| `development-backend` | Backend work (`src/`, `scripts/`, `shared/`). Merge into `development`. |
| `production-frontend` | Frontend hotfixes for production. Merge into `production`, then back into `development`. |
| `production-backend` | Backend hotfixes for production. Merge into `production`, then back into `development`. |

Normal flow: `development-frontend` / `development-backend` → `development` → `production`.

## Project layout

```
src/          backend: Express API, database, validation, reminder mailer
shared/       logic used by both browser and server (roles, due buckets, reminder text)
public/       frontend: index.html, app.js, app.css
scripts/      create-admin.js (lockout recovery), send-reminders.js
.github/      daily-reminders.yml (daily digest), task-emails.yml (hourly per-task emails)
render.yaml   Render Blueprint (free web service)
```

## Deploy (about 20 minutes, free)

1. **Neon:** create a free project in AWS Asia Pacific (Singapore). Click Connect, turn on connection pooling and copy the connection string.
2. **Render:** New → Blueprint → pick this repo. In the service settings, set the branch to `production`. Fill in `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_NAME` and `ADMIN_PASSWORD` (temporary, 8+ chars). Click Apply. When it's Live, open the URL, log in and set your own password, then set `APP_URL` to the service address.
3. **GitHub Actions:** repo → Settings → Secrets and variables → Actions → add `APP_URL` and `CRON_SECRET` (copy it from Render → Environment). Test it from Actions → Daily DRI reminders → Run workflow. The hourly "Hourly task emails" workflow uses the same two secrets.
4. **Gmail:** turn on 2-Step Verification, create an App Password at https://myaccount.google.com/apppasswords, and set `SMTP_USER` and `SMTP_PASS` on Render.

Keep the repository **private**: scheduled workflows in public repositories pause after 60 days without commits.

## Local development

```bash
cp .env.example .env      # set DATABASE_URL (a Neon branch works well)
npm install
npm run dev               # http://localhost:3000
```

Other commands: `npm run reminders -- --force`, `node scripts/create-admin.js you@co.com "Your Name" 'NewPass123'`, `npm run check` (syntax check).
