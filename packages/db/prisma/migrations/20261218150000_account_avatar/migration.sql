ALTER TABLE "AccountProfile" ADD COLUMN "avatar" VARCHAR(87384)
  CHECK ("avatar" IS NULL OR length("avatar") = 87384);
