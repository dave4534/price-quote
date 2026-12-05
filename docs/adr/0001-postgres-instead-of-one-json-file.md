# Postgres instead of one JSON file

All data used to live in one JSON file in Vercel Blob, read whole on every request and saved with conflict retries. That is fine for one business but slows down as data grows and cannot safely hold many businesses, and QuoteDesk may be sold to other businesses. We moved to Postgres (Neon, Frankfurt region, near the app's Vercel region) behind one data module, `lib/data/`, with the JSON store kept behind the same interface until the switch (`STORE=pg` selects Postgres). Uploaded files stay in Blob.

## Considered Options

- **A CRM:** stores customers, not quotes, signatures and decision runs.
- **Supabase:** starts at $25 a month and bundles sign-in and file storage we already have.
- **Keep the JSON file:** cheapest today, but every request reads everything and concurrent saves fight each other.
