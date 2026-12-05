# Every row belongs to a business, enforced twice

QuoteDesk is multi-tenant in one shared database: every table carries `org_id`, routes never write SQL and only call `lib/data/` with a context that names the business, and Postgres row-level security blocks any row from another business even if code forgets a filter. Users are global (one email, one login) and reach businesses through memberships with a role. Public links find their business by token or slug first, then run inside it. All data from before the move belongs to business `org_1`.

## Considered Options

- **One database per business:** strongest separation, but migrations and costs multiply with every customer. Still possible later for the largest customers, because every row is already tagged.
- **Filters in code only, no row-level security:** one forgotten `where` would leak another business's quotes.

## Consequences

The database connection runs as a restricted role (`quotedesk_app`) inside a transaction that sets the business id, so code that bypasses `lib/data/` will see nothing.
