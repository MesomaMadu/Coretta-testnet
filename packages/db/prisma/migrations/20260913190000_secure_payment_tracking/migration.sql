-- Payment tracking is server-only. Keep browser roles denied even if grants
-- change later. Do not FORCE RLS: the trusted Prisma owner role must retain
-- access, and the API remains responsible for per-account authorization.
BEGIN;

ALTER TABLE public."BridgeBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BridgeOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SwapAndSendOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TransactionAuthorizationNonce" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TransferApproval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."UserNotification" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."BridgeBatch" FROM anon, authenticated;
REVOKE ALL ON TABLE public."BridgeOperation" FROM anon, authenticated;
REVOKE ALL ON TABLE public."SwapAndSendOperation" FROM anon, authenticated;
REVOKE ALL ON TABLE public."TransactionAuthorizationNonce" FROM anon, authenticated;
REVOKE ALL ON TABLE public."TransferApproval" FROM anon, authenticated;
REVOKE ALL ON TABLE public."UserNotification" FROM anon, authenticated;

COMMIT;
