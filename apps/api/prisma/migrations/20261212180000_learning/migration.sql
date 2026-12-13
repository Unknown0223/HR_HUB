-- CreateEnum
CREATE TYPE "LearningCourseStatus" AS ENUM ('draft', 'published');

-- CreateEnum
CREATE TYPE "LearningBlockKind" AS ENUM ('video', 'presentation', 'material', 'markdown');

-- CreateTable
CREATE TABLE "learning_courses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "cover_key" TEXT,
    "status" "LearningCourseStatus" NOT NULL DEFAULT 'draft',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_modules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_lessons" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "module_id" UUID NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "pass_score" INTEGER NOT NULL DEFAULT 70,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_blocks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "kind" "LearningBlockKind" NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "file_key" TEXT,
    "file_name" TEXT,
    "content_type" TEXT,
    "file_size" INTEGER,
    "markdown" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_questions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "prompt" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 1,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "options" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "progress_percent" INTEGER NOT NULL DEFAULT 0,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "last_activity_at" TIMESTAMP(3),
    "removed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_lesson_progress" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "viewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_lesson_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_attempts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "score_percent" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "answers" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learning_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_certificate_settings" (
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "subtitle" TEXT NOT NULL DEFAULT '',
    "intro" TEXT NOT NULL DEFAULT '',
    "name_course_text" TEXT NOT NULL DEFAULT '',
    "organization" TEXT NOT NULL DEFAULT '',
    "left_signature" TEXT NOT NULL DEFAULT '',
    "right_signature" TEXT NOT NULL DEFAULT '',
    "top_right_note" TEXT,
    "show_average_score" BOOLEAN NOT NULL DEFAULT true,
    "score_label" TEXT NOT NULL DEFAULT '',
    "show_certificate_number" BOOLEAN NOT NULL DEFAULT true,
    "number_prefix" TEXT NOT NULL DEFAULT '',
    "colors" JSONB,
    "logo_key" TEXT,
    "logo_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_certificate_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "learning_certificates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "certificate_number" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "employee_name" TEXT NOT NULL,
    "course_title" TEXT NOT NULL,
    "score_percent" INTEGER,
    "settings_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learning_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_certificate_counters" (
    "tenant_id" UUID NOT NULL,
    "next_number" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "learning_certificate_counters_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "learning_schedule_months" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_schedule_months_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_schedule_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "month_id" UUID NOT NULL,
    "week_number" INTEGER NOT NULL,
    "weekday" TEXT NOT NULL,
    "session_date" DATE NOT NULL,
    "time" TEXT,
    "location" TEXT,
    "topic" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'Торговые представители',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_schedule_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "learning_courses_tenant_id_status_sort_order_idx" ON "learning_courses"("tenant_id", "status", "sort_order");

-- CreateIndex
CREATE INDEX "learning_modules_course_id_sort_order_idx" ON "learning_modules"("course_id", "sort_order");

-- CreateIndex
CREATE INDEX "learning_modules_tenant_id_idx" ON "learning_modules"("tenant_id");

-- CreateIndex
CREATE INDEX "learning_lessons_module_id_sort_order_idx" ON "learning_lessons"("module_id", "sort_order");

-- CreateIndex
CREATE INDEX "learning_lessons_tenant_id_idx" ON "learning_lessons"("tenant_id");

-- CreateIndex
CREATE INDEX "learning_blocks_lesson_id_sort_order_idx" ON "learning_blocks"("lesson_id", "sort_order");

-- CreateIndex
CREATE INDEX "learning_blocks_tenant_id_idx" ON "learning_blocks"("tenant_id");

-- CreateIndex
CREATE INDEX "learning_questions_lesson_id_sort_order_idx" ON "learning_questions"("lesson_id", "sort_order");

-- CreateIndex
CREATE INDEX "learning_questions_tenant_id_idx" ON "learning_questions"("tenant_id");

-- CreateIndex
CREATE INDEX "learning_assignments_tenant_id_course_id_idx" ON "learning_assignments"("tenant_id", "course_id");

-- CreateIndex
CREATE INDEX "learning_assignments_tenant_id_employee_id_removed_at_idx" ON "learning_assignments"("tenant_id", "employee_id", "removed_at");

-- CreateIndex
CREATE UNIQUE INDEX "learning_assignments_tenant_id_course_id_employee_id_key" ON "learning_assignments"("tenant_id", "course_id", "employee_id");

-- CreateIndex
CREATE INDEX "learning_lesson_progress_tenant_id_idx" ON "learning_lesson_progress"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_lesson_progress_assignment_id_lesson_id_key" ON "learning_lesson_progress"("assignment_id", "lesson_id");

-- CreateIndex
CREATE INDEX "learning_attempts_assignment_id_lesson_id_created_at_idx" ON "learning_attempts"("assignment_id", "lesson_id", "created_at");

-- CreateIndex
CREATE INDEX "learning_attempts_tenant_id_idx" ON "learning_attempts"("tenant_id");

-- CreateIndex
CREATE INDEX "learning_certificates_tenant_id_employee_id_idx" ON "learning_certificates"("tenant_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_certificates_tenant_id_employee_id_course_id_key" ON "learning_certificates"("tenant_id", "employee_id", "course_id");

-- CreateIndex
CREATE INDEX "learning_schedule_months_tenant_id_visible_idx" ON "learning_schedule_months"("tenant_id", "visible");

-- CreateIndex
CREATE UNIQUE INDEX "learning_schedule_months_tenant_id_year_month_key" ON "learning_schedule_months"("tenant_id", "year", "month");

-- CreateIndex
CREATE INDEX "learning_schedule_sessions_month_id_session_date_idx" ON "learning_schedule_sessions"("month_id", "session_date");

-- CreateIndex
CREATE INDEX "learning_schedule_sessions_tenant_id_idx" ON "learning_schedule_sessions"("tenant_id");

-- AddForeignKey
ALTER TABLE "learning_courses" ADD CONSTRAINT "learning_courses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_modules" ADD CONSTRAINT "learning_modules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_modules" ADD CONSTRAINT "learning_modules_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "learning_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_lessons" ADD CONSTRAINT "learning_lessons_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_lessons" ADD CONSTRAINT "learning_lessons_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "learning_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_blocks" ADD CONSTRAINT "learning_blocks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_blocks" ADD CONSTRAINT "learning_blocks_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "learning_lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_questions" ADD CONSTRAINT "learning_questions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_questions" ADD CONSTRAINT "learning_questions_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "learning_lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_assignments" ADD CONSTRAINT "learning_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_assignments" ADD CONSTRAINT "learning_assignments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "learning_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_assignments" ADD CONSTRAINT "learning_assignments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_lesson_progress" ADD CONSTRAINT "learning_lesson_progress_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_lesson_progress" ADD CONSTRAINT "learning_lesson_progress_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "learning_assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_lesson_progress" ADD CONSTRAINT "learning_lesson_progress_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "learning_lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_attempts" ADD CONSTRAINT "learning_attempts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_attempts" ADD CONSTRAINT "learning_attempts_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "learning_assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_attempts" ADD CONSTRAINT "learning_attempts_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "learning_lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_certificate_settings" ADD CONSTRAINT "learning_certificate_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_certificates" ADD CONSTRAINT "learning_certificates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_certificates" ADD CONSTRAINT "learning_certificates_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_certificates" ADD CONSTRAINT "learning_certificates_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "learning_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_certificate_counters" ADD CONSTRAINT "learning_certificate_counters_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_schedule_months" ADD CONSTRAINT "learning_schedule_months_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_schedule_sessions" ADD CONSTRAINT "learning_schedule_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_schedule_sessions" ADD CONSTRAINT "learning_schedule_sessions_month_id_fkey" FOREIGN KEY ("month_id") REFERENCES "learning_schedule_months"("id") ON DELETE CASCADE ON UPDATE CASCADE;