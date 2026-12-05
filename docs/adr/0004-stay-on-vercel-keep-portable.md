# Stay on Vercel for now, keep the app portable

Status: accepted by Dave (2026-12-05). Vercel Pro is active.

QuoteDesk stays on Vercel (Pro plan, about $20 a month, needed because the free Hobby plan is non-commercial only). PDF export runs a real Chrome inside the serverless function, which works there, and moving hosts in the middle of the Postgres move would change two risky things at once. To keep the exit cheap, the app stays a plain Node handler plus a static site, and new code avoids Vercel-only features. The current lock-in points are Vercel Blob (files) and `attachDatabasePool` from `@vercel/functions`.

## Considered Options

- **Cloudflare Workers:** about $5 a month on the paid plan, the cheapest long term and the planned exit. Needs 3 to 5 days of rework: PDFs through Cloudflare's browser service, files to R2, server code tested on Cloudflare's runtime. Its free plan was rejected because the per-request CPU limit breaks secure password hashing, and 10 free browser minutes a day caps PDFs.
- **Railway, Render or Fly.io:** about $5 to $10 a month for an always-on server that runs Chrome fine. A good fallback if Cloudflare's PDF service disappoints.
