-- CreateTable
CREATE TABLE "agency_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agency_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agency_sessions_token_hash_key" ON "agency_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "agency_sessions_user_id_expires_at_idx" ON "agency_sessions"("user_id", "expires_at");

-- AddForeignKey
ALTER TABLE "agency_sessions" ADD CONSTRAINT "agency_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "agency_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
