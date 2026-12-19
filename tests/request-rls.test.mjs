import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createRequestScopedClient, runDatabaseRequest, bindDatabaseUser, runDatabaseMaintenance } from "../packages/db/dist/request-scope.js";
import Fastify from "fastify";

// Hard-coded isolated fixture database. Never uses the deployment environment.
const admin = new PrismaClient({ datasources: { db: { url: "postgresql://coretta_test@127.0.0.1:45532/coretta_test?connection_limit=3" } }, log: [] });
const db = createRequestScopedClient(admin);
const asUser = (userId, callback) => runDatabaseRequest(() => { bindDatabaseUser(userId); return callback(); });

test("request RLS isolates six payment tables, raw queries, joins, writes and pooled contexts", async () => {
  const ids = Array.from({ length: 4 }, () => `rls-${randomUUID()}`);
  const records = [];
  try {
    for (const id of ids) await admin.user.create({ data: { id, wallets: { create: { scaAddress: `0x${randomUUID().replaceAll('-', '')}12345678` } } } });
    for (const [userId, recipientUserId] of [[ids[0], ids[1]], [ids[2], ids[3]]]) {
      const wallet = await admin.wallet.findFirstOrThrow({ where: { userId } });
      const transfer = await admin.transfer.create({ data: { senderUserId: userId, recipientUserId,
        senderWalletId: wallet.id, amountMicro: 1000000n, idempotencyKey: randomUUID(), state: "PENDING_APPROVAL" } });
      const batch = await admin.bridgeBatch.create({ data: { userId, idempotencyKey: randomUUID(), destinationChain: "Base_Sepolia", totalAmount: "1" } });
      const bridge = await admin.bridgeOperation.create({ data: { userId, idempotencyKey: randomUUID(), destinationChain: "Base_Sepolia", amount: "1", recipientAddress: wallet.scaAddress, batchId: batch.id } });
      const swap = await admin.swapAndSendOperation.create({ data: { userId, idempotencyKey: randomUUID() } });
      const nonce = await admin.transactionAuthorizationNonce.create({ data: { userId, nonce: randomUUID(), expiresAt: new Date(Date.now() + 60000) } });
      const approval = await admin.transferApproval.create({ data: { transferId: transfer.id, senderUserId: userId, recipientUserId, expiresAt: new Date(Date.now() + 60000) } });
      const notification = await admin.userNotification.create({ data: { userId, type: "TEST", title: "Fixture", body: "Fixture" } });
      records.push({ bridgeBatch: batch, bridgeOperation: bridge, swapAndSendOperation: swap,
        transactionAuthorizationNonce: nonce, transferApproval: approval, userNotification: notification, transfer });
    }
    const models = Object.keys(records[0]).filter((name) => name !== "transfer");
    const cachedQuery = runDatabaseMaintenance(() => db.$queryRaw);
    const [restricted] = await asUser(ids[0], () => cachedQuery`SELECT current_user AS role`);
    assert.equal(restricted.role, "coretta_request", "a cached method cannot retain maintenance privileges");
    await asUser(ids[0], async () => {
      const [role] = await db.$queryRawUnsafe("SELECT current_user AS name, row_security_active('public.\"BridgeOperation\"') AS enforced");
      assert.equal(role.name, "coretta_request"); assert.equal(role.enforced, true);
      for (const model of models) {
        const own = records[0][model]; const other = records[1][model];
        assert.equal((await db[model].findUnique({ where: { id: own.id } })).id, own.id);
        assert.equal(await db[model].findUnique({ where: { id: other.id } }), null, `${model}: foreign ID hidden`);
        const leaked = await db[model].findMany({ where: { id: { in: [own.id, other.id] } } });
        assert.deepEqual(leaked.map((r) => r.id), [own.id], `${model}: missing owner filter stays isolated`);
      }
      assert.equal((await db.bridgeOperation.updateMany({ where: { id: records[1].bridgeOperation.id }, data: { status: "FAILED" } })).count, 0);
      await assert.rejects(db.bridgeBatch.update({ where: { id: records[0].bridgeBatch.id }, data: { userId: ids[2] } }));
      await assert.rejects(db.bridgeOperation.update({ where: { id: records[0].bridgeOperation.id }, data: { batchId: records[1].bridgeBatch.id } }));
      await assert.rejects(db.transactionAuthorizationNonce.create({ data: { userId: ids[2], nonce: randomUUID(), expiresAt: new Date() } }));
      await assert.rejects(db.transferApproval.update({ where: { id: records[0].transferApproval.id }, data: { status: "ACCEPTED" } }));
      await assert.rejects(db.bridgeBatch.deleteMany({ where: { id: records[0].bridgeBatch.id } }));
      const raw = await db.$queryRaw`SELECT id FROM "BridgeOperation" WHERE id = ${records[1].bridgeOperation.id}`;
      assert.deepEqual(raw, []);
      const joined = await db.user.findUnique({ where: { id: ids[2] }, include: { bridgeOperations: true, notifications: true } });
      assert.deepEqual(joined.bridgeOperations, []); assert.deepEqual(joined.notifications, []);
      await assert.rejects(db.$transaction(async (tx) => {
        await tx.bridgeOperation.update({ where: { id: records[0].bridgeOperation.id }, data: { status: "PENDING" } });
        assert.equal(await tx.bridgeOperation.findUnique({ where: { id: records[1].bridgeOperation.id } }), null);
        throw new Error("fixture rollback");
      }), /fixture rollback/);
      assert.throws(() => runDatabaseMaintenance(() => {}), /CANNOT_ELEVATE/);
      assert.throws(() => bindDatabaseUser(ids[2]), /CONTEXT_INVALID/);
    });
    assert.equal((await admin.bridgeOperation.findUnique({ where: { id: records[0].bridgeOperation.id } })).status, "EXECUTING");
    await asUser(ids[1], async () => {
      await db.transferApproval.update({ where: { id: records[0].transferApproval.id }, data: { status: "ACCEPTED" } });
      await db.userNotification.create({ data: { userId: ids[0], transferId: records[0].transfer.id, approvalId: records[0].transferApproval.id,
        type: "TRANSFER_APPROVAL_ACCEPTED", title: "Approved", body: "Shared payment" } });
      assert.equal((await db.userNotification.updateMany({ where: { userId: ids[0] }, data: { readAt: new Date() } })).count, 0);
    });
    for (const model of models) assert.equal(await db[model].count(), 0, `${model}: missing context denies access`);
    await assert.rejects(db.swapAndSendOperation.create({ data: { userId: ids[0], idempotencyKey: randomUUID() } }));
    await Promise.all(Array.from({ length: 16 }, (_, i) => asUser(ids[i % 2 ? 2 : 0], async () => {
      const expected = records[i % 2].bridgeBatch.id;
      const rows = await db.bridgeBatch.findMany();
      assert.deepEqual(rows.map((r) => r.id), [expected]);
    })));
    const app = Fastify();
    app.addHook("onRequest", (_req, _reply, done) => runDatabaseRequest(done));
    app.addHook("preHandler", async (req) => { bindDatabaseUser(req.headers["x-fixture-user"]); });
    app.get("/fixture", async () => db.bridgeBatch.findMany());
    try {
      const results = await Promise.all([ids[0], ids[2]].map((id) => app.inject({ url: "/fixture", headers: { "x-fixture-user": id } })));
      results.forEach((response, i) => { assert.equal(response.statusCode, 200); assert.equal(response.json()[0].id, records[i].bridgeBatch.id); });
    } finally { await app.close(); }
  } finally {
    await admin.userNotification.deleteMany({ where: { userId: { in: ids } } });
    await admin.transferApproval.deleteMany({ where: { senderUserId: { in: ids } } });
    await admin.transfer.deleteMany({ where: { senderUserId: { in: ids } } });
    await admin.user.deleteMany({ where: { id: { in: ids } } });
    await admin.$disconnect();
  }
});
