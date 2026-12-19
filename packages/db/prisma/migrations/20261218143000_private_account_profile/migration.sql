BEGIN;
CREATE TABLE "AccountProfile" (
  "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "username" VARCHAR(24) CHECK ("username" ~ '^[a-z][a-z0-9_]{2,23}$'),
  "bio" VARCHAR(160) NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX "AccountProfile_username_key" ON "AccountProfile" ("username");
ALTER TABLE "AccountProfile" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AccountProfile" FROM PUBLIC;
DO $$ DECLARE browser_role TEXT; BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = browser_role) THEN
      EXECUTE format('REVOKE ALL ON "AccountProfile" FROM %I', browser_role);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON "AccountProfile" TO coretta_request;
CREATE POLICY account_owner ON "AccountProfile" TO coretta_request
  USING ("userId" = nullif(current_setting('coretta.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('coretta.user_id', true), ''));
COMMIT;
