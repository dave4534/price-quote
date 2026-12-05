GRANT USAGE ON SCHEMA public TO quotedesk_app;--> statement-breakpoint
GRANT SELECT ON organizations TO quotedesk_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON memberships, api_keys, org_settings, contacts, templates, quotes, decision_runs, documents, cards, files TO quotedesk_app;--> statement-breakpoint
-- Customers open quotes, documents and cards by link, before anyone knows which business
-- the link belongs to. These functions run as the table owner (so outside row-level security)
-- and return only the owning business id; the record itself is then read under that id.
CREATE FUNCTION org_for_quote_token(link text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT org_id FROM quotes WHERE token = link $$;--> statement-breakpoint
CREATE FUNCTION org_for_document_token(link text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT org_id FROM documents WHERE token = link AND NOT is_template $$;--> statement-breakpoint
CREATE FUNCTION org_for_card_slug(link text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT org_id FROM cards WHERE slug = link $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION org_for_quote_token(text), org_for_document_token(text), org_for_card_slug(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION org_for_quote_token(text), org_for_document_token(text), org_for_card_slug(text) TO quotedesk_app;--> statement-breakpoint
-- Business #1: everything in the JSON store today moves here.
INSERT INTO organizations (id, name) VALUES ('org_1', '') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO org_settings (org_id) VALUES ('org_1') ON CONFLICT DO NOTHING;
