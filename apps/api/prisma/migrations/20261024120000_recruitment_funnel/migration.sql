-- CreateEnum
CREATE TYPE "CandidateStage" AS ENUM ('response', 'interview', 'internship', 'hired', 'rejected', 'reserve');

-- AlterEnum
ALTER TYPE "VacancyStatus" ADD VALUE IF NOT EXISTS 'paused';

-- DropForeignKey
ALTER TABLE "vacancies" DROP CONSTRAINT "vacancies_staff_position_id_fkey";

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "answers" JSONB,
ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'manual',
ADD COLUMN     "employee_id" UUID,
ADD COLUMN     "hired_at" TIMESTAMP(3),
ADD COLUMN     "interview_at" TIMESTAMP(3),
ADD COLUMN     "recruiter_id" UUID,
ADD COLUMN     "reject_reason" TEXT,
ADD COLUMN     "stage" "CandidateStage" NOT NULL DEFAULT 'response',
ADD COLUMN     "stage_changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "telegram_user_id" TEXT,
ADD COLUMN     "telegram_username" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "vacancy_id" UUID;

-- Legacy free-text statuses → funnel stages
UPDATE "candidates" SET "stage" = 'hired', "channel" = 'hr_request' WHERE "status" = 'approved';
UPDATE "candidates" SET "stage" = 'rejected' WHERE "status" IN ('rejected', 'declined');
UPDATE "candidates" SET "stage_changed_at" = "created_at";

-- AlterTable
ALTER TABLE "vacancies" ADD COLUMN     "description" TEXT,
ADD COLUMN     "division_id" UUID,
ADD COLUMN     "headcount" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "position_id" UUID,
ADD COLUMN     "public_token" TEXT,
ADD COLUMN     "questions" JSONB,
ADD COLUMN     "recruiter_id" UUID,
ADD COLUMN     "requirements" TEXT,
ADD COLUMN     "salary_from" DECIMAL(14,2),
ADD COLUMN     "salary_to" DECIMAL(14,2),
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "staff_position_id" DROP NOT NULL;

-- Existing vacancies inherit division / position from their staff position and get a link token
UPDATE "vacancies" v
SET "division_id" = sp."division_id",
    "position_id" = sp."position_id",
    "headcount"   = GREATEST(COALESCE(sp."headcount", 1), 1)
FROM "staff_positions" sp
WHERE sp."id" = v."staff_position_id";
UPDATE "vacancies" SET "public_token" = substr(md5(random()::text || "id"::text), 1, 16) WHERE "public_token" IS NULL;
ALTER TABLE "vacancies" ALTER COLUMN "public_token" SET NOT NULL;
ALTER TABLE "vacancies" ALTER COLUMN "public_token" SET DEFAULT substr(md5(random()::text || clock_timestamp()::text), 1, 16);

-- CreateTable
CREATE TABLE "candidate_stage_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "from_stage" "CandidateStage",
    "to_stage" "CandidateStage" NOT NULL,
    "user_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidate_stage_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_configs" (
    "tenant_id" UUID NOT NULL,
    "career_token" TEXT NOT NULL,
    "default_questions" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_configs_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "recruitment_bot_sessions" (
    "telegram_user_id" TEXT NOT NULL,
    "tenant_id" UUID NOT NULL,
    "chat_id" TEXT NOT NULL,
    "username" TEXT,
    "vacancy_id" UUID,
    "step" TEXT NOT NULL,
    "full_name" TEXT,
    "phone" TEXT,
    "answers" JSONB,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_bot_sessions_pkey" PRIMARY KEY ("telegram_user_id")
);

-- CreateIndex
CREATE INDEX "candidate_stage_events_candidate_id_created_at_idx" ON "candidate_stage_events"("candidate_id", "created_at");

-- CreateIndex
CREATE INDEX "candidate_stage_events_tenant_id_created_at_idx" ON "candidate_stage_events"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_configs_career_token_key" ON "recruitment_configs"("career_token");

-- CreateIndex
CREATE INDEX "recruitment_bot_sessions_tenant_id_idx" ON "recruitment_bot_sessions"("tenant_id");

-- CreateIndex
CREATE INDEX "candidates_tenant_id_stage_idx" ON "candidates"("tenant_id", "stage");

-- CreateIndex
CREATE INDEX "candidates_vacancy_id_idx" ON "candidates"("vacancy_id");

-- CreateIndex
CREATE UNIQUE INDEX "vacancies_public_token_key" ON "vacancies"("public_token");

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_vacancy_id_fkey" FOREIGN KEY ("vacancy_id") REFERENCES "vacancies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_recruiter_id_fkey" FOREIGN KEY ("recruiter_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_staff_position_id_fkey" FOREIGN KEY ("staff_position_id") REFERENCES "staff_positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_division_id_fkey" FOREIGN KEY ("division_id") REFERENCES "divisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vacancies" ADD CONSTRAINT "vacancies_recruiter_id_fkey" FOREIGN KEY ("recruiter_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_stage_events" ADD CONSTRAINT "candidate_stage_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_stage_events" ADD CONSTRAINT "candidate_stage_events_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_stage_events" ADD CONSTRAINT "candidate_stage_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_configs" ADD CONSTRAINT "recruitment_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_bot_sessions" ADD CONSTRAINT "recruitment_bot_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
