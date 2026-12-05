# QuoteDesk

Hebrew right-to-left quoting app for a field-service business: quote templates, quotes with customer e-signature and PDF export, signature documents, a digital business card, contacts, and an API for automations. React + Astryx Design System, one Node serverless function on Vercel, private Vercel Blob storage.

## Run locally

```sh
npm install
cp .env.example .env.local   # fill in the three values
npm run dev
```

Local data is written to `.data/`. PDF export uses the installed Google Chrome (override with `CHROME_PATH`).

## Deploy

Needs a **private** Vercel Blob store connected to the project, and the environment variables `API_KEY` and `SESSION_SECRET`. `APP_PASSWORD` is the old shared password: it only works until the first account is created. For Google sign-in also set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (an OAuth web client whose redirect URI is `https://<host>/api/auth/google/callback`).

## Sign-in

Each person has their own account: email and password, or Google, then a 6-digit code from an authenticator app (with "remember this device for 30 days" and 10 one-time backup codes). Accounts are invite-only: an admin creates an invite link under **משתמשים** and sends it. A forgotten password or lost phone is fixed by the admin's "reset", which signs the person out everywhere and issues a new invite link. Automations keep using `Authorization: Bearer <API_KEY>`, which is separate from people's accounts.

## API

Documented in the app under **API ותיעוד** and as OpenAPI at `/api/openapi.json`. Authenticate with `Authorization: Bearer <API_KEY>`.

## Privacy

This repository is public. Business details, templates, bank details, customers and signatures live only in the private store. Never commit them.

## Limits

- Nothing is sent automatically: WhatsApp and email buttons open the owner's own app with the message ready.
- Signatures are drawn signatures with name, time and IP address. They are not certified electronic signatures.
- Invoices, expenses, tasks, calendar sync and card payments are not included.
