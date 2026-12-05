# Neon Free plan plus our own nightly backups

Status: accepted by Dave (2026-12-05). Live: Neon "quotedesk-db" (Frankfurt, free plan), production runs with STORE=pg; the nightly backup is `lib/backup.js` (Vercel Cron, 01:30 UTC, 30 daily copies in Blob under backups/).

Until the first paying business joins, the database runs on Neon's free plan to keep costs at zero. The free plan only keeps 6 hours of restore history, so a nightly job exports the database to private Blob storage. When the first paying business joins, move to Neon's Launch plan (about $5 a month to start) for longer restore history.

## Consequences

The database sleeps after a few idle minutes, so the first request after a quiet period is slower.
