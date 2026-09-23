BEGIN;
-- This role cannot log in, own tables, change schema, or bypass RLS.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'coretta_request') THEN
    CREATE ROLE coretta_request NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'coretta_request' AND
    (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
    OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = (SELECT oid FROM pg_roles WHERE rolname = 'coretta_request')) THEN
    RAISE EXCEPTION 'Existing coretta_request role is not restricted';
  END IF;
END $$;
DO $$ BEGIN EXECUTE format('GRANT coretta_request TO %I', current_user); END $$;
GRANT USAGE ON SCHEMA public TO coretta_request;

-- Preserve existing server-side workflows on tables outside this six-table
-- isolation boundary. No grants or policies are added for browser roles.
DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['User','Identity','Wallet','Session','UserLimit','Transfer',
    'SavedRecipient','AuditLog','FraudSignal','AiActor','AiConversation','AiMessage',
    'AiFeedback','AiMemory','AiPreference','AiInteraction','UsageRecord',
    'WalletUsageRecord','WalletInteraction','UserRiskProfile','OtpToken',
    'GuardPolicy','PaymentOperation','PaymentStep','ReceiveProfile','PaymentRequest'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO coretta_request', name);
    EXECUTE format('CREATE POLICY coretta_server_workflow ON public.%I TO coretta_request USING (true) WITH CHECK (true)', name);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON "BridgeBatch", "BridgeOperation", "SwapAndSendOperation", "TransferApproval", "UserNotification" TO coretta_request;
GRANT SELECT, INSERT, DELETE ON "TransactionAuthorizationNonce" TO coretta_request;

CREATE POLICY coretta_owner ON "BridgeBatch" TO coretta_request
  USING ("userId" = nullif(current_setting('coretta.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('coretta.user_id', true), ''));
CREATE POLICY coretta_owner ON "BridgeOperation" TO coretta_request
  USING ("userId" = nullif(current_setting('coretta.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('coretta.user_id', true), '') AND
    ("batchId" IS NULL OR EXISTS (SELECT 1 FROM "BridgeBatch" b WHERE b.id = "batchId" AND b."userId" = "BridgeOperation"."userId")));
CREATE POLICY coretta_owner ON "SwapAndSendOperation" TO coretta_request
  USING ("userId" = nullif(current_setting('coretta.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('coretta.user_id', true), ''));
CREATE POLICY coretta_owner ON "TransactionAuthorizationNonce" TO coretta_request
  USING ("userId" = nullif(current_setting('coretta.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('coretta.user_id', true), ''));
CREATE POLICY coretta_participant ON "TransferApproval" TO coretta_request
  USING (nullif(current_setting('coretta.user_id', true), '') IN ("senderUserId", "recipientUserId"))
  WITH CHECK (nullif(current_setting('coretta.user_id', true), '') IN ("senderUserId", "recipientUserId") AND
    EXISTS (SELECT 1 FROM "Transfer" t WHERE t.id = "transferId" AND t."senderUserId" = "TransferApproval"."senderUserId"
      AND t."recipientUserId" = "TransferApproval"."recipientUserId"));

-- Payment services create notifications for both parties. RETURNING needs
-- visibility of the inserted row, so participants can see shared-payment
-- notifications. Marking a notification read remains restricted to its owner.
CREATE POLICY coretta_notification_read ON "UserNotification" FOR SELECT TO coretta_request USING (
  "userId" = nullif(current_setting('coretta.user_id', true), '') OR EXISTS (
    SELECT 1 FROM "Transfer" t WHERE t.id = "transferId"
      AND nullif(current_setting('coretta.user_id', true), '') IN (t."senderUserId", t."recipientUserId")
      AND "UserNotification"."userId" IN (t."senderUserId", t."recipientUserId")));
CREATE POLICY coretta_notification_insert ON "UserNotification" FOR INSERT TO coretta_request WITH CHECK (
  ("userId" = nullif(current_setting('coretta.user_id', true), '') AND "transferId" IS NULL AND "approvalId" IS NULL)
  OR EXISTS (SELECT 1 FROM "Transfer" t WHERE t.id = "transferId"
    AND nullif(current_setting('coretta.user_id', true), '') IN (t."senderUserId", t."recipientUserId")
    AND "UserNotification"."userId" IN (t."senderUserId", t."recipientUserId")
    AND ("approvalId" IS NULL OR EXISTS (SELECT 1 FROM "TransferApproval" a WHERE a.id = "approvalId" AND a."transferId" = t.id))));
CREATE POLICY coretta_notification_update ON "UserNotification" FOR UPDATE TO coretta_request
  USING ("userId" = nullif(current_setting('coretta.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('coretta.user_id', true), ''));

CREATE FUNCTION public.coretta_protect_approval_decision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user = 'coretta_request' THEN
    IF NEW."senderUserId" <> OLD."senderUserId" OR NEW."recipientUserId" <> OLD."recipientUserId" OR NEW."transferId" <> OLD."transferId" THEN
      RAISE EXCEPTION 'Approval ownership is immutable' USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('ACCEPTED', 'REJECTED', 'POLICY_DENIED')
      AND nullif(current_setting('coretta.user_id', true), '') IS DISTINCT FROM OLD."recipientUserId" THEN
      RAISE EXCEPTION 'Only the recipient can decide an approval' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.coretta_protect_approval_decision() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER coretta_protect_approval_decision BEFORE UPDATE ON "TransferApproval"
  FOR EACH ROW EXECUTE FUNCTION public.coretta_protect_approval_decision();
COMMIT;
