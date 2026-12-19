import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

const db = new URL(process.env.DATABASE_URL || "postgresql://invalid.invalid/skip");
const local = db.hostname === "127.0.0.1" && db.port === "45532" && db.pathname === "/coretta_test";

test("private profiles isolate accounts, reject duplicate handles and omit unverified identities", {skip: !local}, async () => {
  const { prisma, bindDatabaseUser, runDatabaseRequest } = await import("@coretta/db");
  const { registerAccount } = await import("../apps/api/src/routes/account");
  const ids = [randomUUID(), randomUUID()];
  const app = Fastify();
  app.addHook("onRequest", (_req, _reply, done) => runDatabaseRequest(done));
  app.addHook("preHandler", async req => {
    const id = req.headers["x-test-user"] === "second" ? ids[1] : ids[0];
    bindDatabaseUser(id);
    req.user = await prisma.user.findUniqueOrThrow({ where:{id},include:{wallets:true,identities:true} }) as typeof req.user;
  });
  registerAccount(app);
  const name = "user" + randomUUID().slice(0,8);
  const url = "/v1/me/account";
  const patch = (payload: object, second = false) => app.inject({method:"PATCH",url,payload,headers:{"x-test-user":second?"second":"first"}});
  try {
    for (const id of ids) await prisma.user.create({data:{id,identities:{create:[
      {type:"email",normalizedValue:id+"@example.com",verifiedAt:new Date()},
      {type:"wallet",normalizedValue:id},
    ]}}});
    const avatar = Buffer.alloc(128*128*4, 200).toString("base64");
    assert.equal((await patch({username:name.toUpperCase(),bio:"Hello",avatar})).statusCode,200);
    assert.equal((await app.inject({url:"/v1/me/avatar"})).json().avatar,avatar);
    assert.equal((await app.inject({url:"/v1/me/avatar",headers:{"x-test-user":"second"}})).json().avatar,null);
    assert.equal((await patch({username:name,bio:"",avatar:"<svg/>"})).statusCode,422);
    assert.equal((await patch({username:name,bio:"Private"},true)).statusCode,409);
    for (const body of [{username:"bad name",bio:""}, {username:name,bio:"x".repeat(161)}, {username:name,bio:"",userId:ids[1]}])
      assert.equal((await patch(body)).statusCode,422);
    const first = (await app.inject({url})).json();
    assert.equal(first.bio,"Hello");
    assert.equal(first.username,name);
    assert.deepEqual(first.identities,[{type:"email",normalizedValue:ids[0]+"@example.com"}]);
    assert.equal((await app.inject({url,headers:{"x-test-user":"second"}})).json().username,null);
    await runDatabaseRequest(async () => {
      bindDatabaseUser(ids[1]);
      assert.equal(await prisma.accountProfile.findUnique({where:{userId:ids[0]}}),null);
      assert.equal((await prisma.accountProfile.updateMany({where:{userId:ids[0]},data:{bio:"hidden"}})).count,0);
    });
    assert.equal((await patch({username:null,bio:"",avatar:null})).statusCode,200);
    assert.equal((await app.inject({url:"/v1/me/avatar"})).json().avatar,null);
  } finally {
    await app.close();
    await prisma.user.deleteMany({where:{id:{in:ids}}});
    await prisma.$disconnect();
  }
});
