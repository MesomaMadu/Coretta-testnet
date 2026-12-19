import { prisma } from "@coretta/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const profile = z.object({
  // Fixed-size raw RGBA pixels only. Never serve user-supplied files, URLs or metadata.
  avatar: z.string().length(87384).regex(/^[A-Za-z0-9+/]+==$/)
    .refine(value => Buffer.from(value, "base64").length === 128 * 128 * 4).nullable().optional(),
  username: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{2,23}$/).nullable(),
  bio: z.string().trim().max(160).refine(value => !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)),
}).strict();
const select = { username: true, bio: true, avatar: true } as const;

export function registerAccount(app: FastifyInstance) {
  app.get("/v1/me/avatar", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const saved = await prisma.accountProfile.findUnique({ where: { userId: req.user!.id }, select: { avatar: true } });
    return { avatar: saved?.avatar ?? null };
  });
  app.get("/v1/me/account", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const userId = req.user!.id;
    const account = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        preferredName: true, accountProfile: { select },
        identities: { where: { verifiedAt: { not: null }, type: { in: ["email", "wallet"] } },
          select: { type: true, normalizedValue: true } },
        wallets: { where: { status: "ACTIVE" }, select: { scaAddress: true, chainId: true } },
      },
    });
    return { preferredName: account.preferredName, username: account.accountProfile?.username ?? null,
      avatar: account.accountProfile?.avatar ?? null,
      bio: account.accountProfile?.bio ?? "", identities: account.identities, wallets: account.wallets };
  });
  app.patch("/v1/me/account", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const parsed = profile.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ message: "Check your username and bio." });
    const userId = req.user!.id;
    try {
      return await prisma.accountProfile.upsert({
        where: { userId }, create: { userId, ...parsed.data }, update: parsed.data, select,
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002")
        return reply.code(409).send({ message: "That username is taken. Try another one." });
      throw error;
    }
  });
}
