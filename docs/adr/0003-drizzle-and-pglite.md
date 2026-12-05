# Drizzle ORM, with PGlite for tests

The Postgres store uses Drizzle ORM with the plain `pg` driver, and tests run the full API suite against PGlite (Postgres running in-process), so no Docker or cloud database is needed to develop or run CI. Drizzle also generates the migrations (`npm run db:generate`), which hold the row-level security policies.

## Considered Options

- **Kysely:** a fine query builder, but has no migrations or in-memory test story of its own.
- **Raw SQL with the driver:** fewer dependencies, but every query and migration is hand-written and untyped.
