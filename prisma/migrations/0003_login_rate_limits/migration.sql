-- CreateTable
CREATE TABLE "login_rate_limit_buckets" (
    "key" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_rate_limit_buckets_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "login_rate_limit_attempts" (
    "id" UUID NOT NULL,
    "bucket_key" TEXT NOT NULL,
    "attempt_group_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "login_rate_limit_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "login_rate_limit_buckets_updated_at_idx" ON "login_rate_limit_buckets"("updated_at");

-- CreateIndex
CREATE INDEX "login_rate_limit_attempts_bucket_key_expires_at_idx" ON "login_rate_limit_attempts"("bucket_key", "expires_at");

-- CreateIndex
CREATE INDEX "login_rate_limit_attempts_attempt_group_id_idx" ON "login_rate_limit_attempts"("attempt_group_id");

-- CreateIndex
CREATE INDEX "login_rate_limit_attempts_expires_at_idx" ON "login_rate_limit_attempts"("expires_at");

-- AddForeignKey
ALTER TABLE "login_rate_limit_attempts" ADD CONSTRAINT "login_rate_limit_attempts_bucket_key_fkey" FOREIGN KEY ("bucket_key") REFERENCES "login_rate_limit_buckets"("key") ON DELETE CASCADE ON UPDATE CASCADE;
