-- The role the app works as inside every transaction (SET LOCAL ROLE). It owns no tables,
-- so row-level security applies to it. The connecting user must be a member to switch to it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'quotedesk_app') THEN
    CREATE ROLE quotedesk_app NOLOGIN;
  END IF;
END
$$;--> statement-breakpoint
GRANT quotedesk_app TO CURRENT_USER;
