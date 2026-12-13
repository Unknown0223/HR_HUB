-- CreateEnum
CREATE TYPE "AttestationExamType" AS ENUM ('monthly', 'quarterly');

-- CreateEnum
CREATE TYPE "AttestationQuestionType" AS ENUM ('single', 'multiple', 'true_false', 'text', 'number', 'video');

-- CreateEnum
CREATE TYPE "AttestationAttemptStatus" AS ENUM ('in_progress', 'pending_review', 'finished');

-- CreateTable
CREATE TABLE "attestation_exams" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "exam_type" "AttestationExamType" NOT NULL,
    "pass_score" INTEGER NOT NULL DEFAULT 70,
    "time_limit_min" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attestation_exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestation_blocks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attestation_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestation_questions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "block_id" UUID NOT NULL,
    "question_text" TEXT NOT NULL,
    "question_type" "AttestationQuestionType" NOT NULL,
    "options" JSONB NOT NULL,
    "correct" JSONB NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 1,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "image_key" TEXT,
    "explanation" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attestation_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestation_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "deadline" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attestation_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestation_attempts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "status" "AttestationAttemptStatus" NOT NULL DEFAULT 'in_progress',
    "answers" JSONB NOT NULL,
    "review_points" JSONB NOT NULL,
    "flags" JSONB NOT NULL,
    "score_percent" DOUBLE PRECISION,
    "passed" BOOLEAN NOT NULL DEFAULT false,
    "timed_out" BOOLEAN NOT NULL DEFAULT false,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attestation_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestation_month_scores" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "score" DOUBLE PRECISION,
    "skipped" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attestation_month_scores_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attestation_exams_tenant_id_idx" ON "attestation_exams"("tenant_id");

-- CreateIndex
CREATE INDEX "attestation_blocks_exam_id_display_order_idx" ON "attestation_blocks"("exam_id", "display_order");

-- CreateIndex
CREATE INDEX "attestation_blocks_tenant_id_idx" ON "attestation_blocks"("tenant_id");

-- CreateIndex
CREATE INDEX "attestation_questions_block_id_display_order_idx" ON "attestation_questions"("block_id", "display_order");

-- CreateIndex
CREATE INDEX "attestation_questions_exam_id_idx" ON "attestation_questions"("exam_id");

-- CreateIndex
CREATE INDEX "attestation_questions_tenant_id_idx" ON "attestation_questions"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "attestation_assignments_tenant_id_exam_id_employee_id_key" ON "attestation_assignments"("tenant_id", "exam_id", "employee_id");

-- CreateIndex
CREATE INDEX "attestation_assignments_tenant_id_employee_id_idx" ON "attestation_assignments"("tenant_id", "employee_id");

-- CreateIndex
CREATE INDEX "attestation_attempts_tenant_id_employee_id_idx" ON "attestation_attempts"("tenant_id", "employee_id");

-- CreateIndex
CREATE INDEX "attestation_attempts_assignment_id_started_at_idx" ON "attestation_attempts"("assignment_id", "started_at");

-- CreateIndex
CREATE INDEX "attestation_attempts_exam_id_finished_at_idx" ON "attestation_attempts"("exam_id", "finished_at");

-- CreateIndex
CREATE UNIQUE INDEX "attestation_month_scores_tenant_id_employee_id_year_month_key" ON "attestation_month_scores"("tenant_id", "employee_id", "year", "month");

-- CreateIndex
CREATE INDEX "attestation_month_scores_tenant_id_year_idx" ON "attestation_month_scores"("tenant_id", "year");

-- AddForeignKey
ALTER TABLE "attestation_exams" ADD CONSTRAINT "attestation_exams_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_blocks" ADD CONSTRAINT "attestation_blocks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_blocks" ADD CONSTRAINT "attestation_blocks_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "attestation_exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_questions" ADD CONSTRAINT "attestation_questions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_questions" ADD CONSTRAINT "attestation_questions_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "attestation_exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_questions" ADD CONSTRAINT "attestation_questions_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "attestation_blocks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_assignments" ADD CONSTRAINT "attestation_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_assignments" ADD CONSTRAINT "attestation_assignments_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "attestation_exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_assignments" ADD CONSTRAINT "attestation_assignments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_attempts" ADD CONSTRAINT "attestation_attempts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_attempts" ADD CONSTRAINT "attestation_attempts_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "attestation_assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_attempts" ADD CONSTRAINT "attestation_attempts_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "attestation_exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_attempts" ADD CONSTRAINT "attestation_attempts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_month_scores" ADD CONSTRAINT "attestation_month_scores_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_month_scores" ADD CONSTRAINT "attestation_month_scores_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
