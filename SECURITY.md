# Security

## Reporting a problem

Please **don't open a public issue** for a security problem. Contact the repository owner privately through GitHub instead, with steps to reproduce it. You'll get a reply as soon as possible.

## How secrets are handled

- No secret is stored in this repository. `.env` files are ignored by git; `.env.example` only holds placeholders.
- Production secrets (`DATABASE_URL`, `ADMIN_PASSWORD`, `SMTP_PASS`, `CRON_SECRET`) live in Render's environment settings.
- The scheduled email workflows don't use a stored secret: GitHub signs a short-lived OIDC token for each run, and the API accepts it only for the repository named in `CRON_GITHUB_REPO`.
- Passwords are hashed with bcrypt. Login tokens are random; only their SHA-256 hash is stored.
- The API only answers browsers from `FRONTEND_ORIGIN`, rate-limits logins, and sends a strict Content Security Policy.

If a secret is ever exposed, rotate it in the service it belongs to (Neon, Render, Google), then update it on Render.
