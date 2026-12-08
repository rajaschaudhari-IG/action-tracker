# Security

## Reporting a problem

Please **don't open a public issue** for a security problem. Contact the repository owner privately through GitHub instead, with steps to reproduce it. You'll get a reply as soon as possible.

## How secrets are handled

- No secret is stored in this repository. `.env` files are ignored by git; `.env.example` only holds placeholders.
- Production secrets (`DATABASE_URL`, `ADMIN_PASSWORD`, `SMTP_PASS`, `CRON_SECRET`) live in Render's environment settings.
- The scheduled email workflows don't use a stored secret: GitHub signs a short-lived OIDC token for each run, and the API accepts it only from `task-emails.yml` or `daily-reminders.yml` in the repository named in `CRON_GITHUB_REPO`, on the `development` or `production` branch, run on a schedule or by hand. Pull requests can't call it.
- GitHub Actions logs are public, so the cron endpoints return counts only: no names, emails or task ids.
- Passwords are hashed with bcrypt. Login tokens are random; only their SHA-256 hash is stored.
- The API only answers browsers from `FRONTEND_ORIGIN`, rate-limits logins per IP and per account, limits request sizes, and sends a strict Content Security Policy. The page refuses to show inside another site's frame.
- Every permission is checked on the server. Contacts' emails and phones, once saved, can only be changed by an Admin, so task emails can't be quietly redirected.
- Email replies change a task only if Gmail verified the sender and the sender owns the task; status changes follow the same role rules as the app.
- Third-party GitHub Actions are pinned to commit SHAs; Dependabot proposes updates.

If a secret is ever exposed, rotate it in the service it belongs to (Neon, Render, Google), then update it on Render.
