-- CreateTable
CREATE TABLE "bitrix_user_links" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "bitrix_user_id" TEXT NOT NULL,
    "bitrix_name" TEXT,
    "matched_by" TEXT NOT NULL,
    "tasks_total" INTEGER NOT NULL DEFAULT 0,
    "tasks_done" INTEGER NOT NULL DEFAULT 0,
    "tasks_done_on_time" INTEGER NOT NULL DEFAULT 0,
    "tasks_overdue" INTEGER NOT NULL DEFAULT 0,
    "period_from" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bitrix_user_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_recommendations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "milestone_key" TEXT NOT NULL,
    "milestone_months" INTEGER NOT NULL,
    "tenure_months" INTEGER NOT NULL,
    "base_percent" DECIMAL(5,2) NOT NULL,
    "score" INTEGER,
    "percent" DECIMAL(5,2) NOT NULL,
    "base_salary" DECIMAL(14,2),
    "recommended_salary" DECIMAL(14,2),
    "factors" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "postponed_until" DATE,
    "wage_change_id" UUID,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMP(3),
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "salary_recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenure_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenure_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bitrix_user_links_employee_id_key" ON "bitrix_user_links"("employee_id");

-- CreateIndex
CREATE INDEX "bitrix_user_links_tenant_id_bitrix_user_id_idx" ON "bitrix_user_links"("tenant_id", "bitrix_user_id");

-- CreateIndex
CREATE INDEX "salary_recommendations_tenant_id_status_idx" ON "salary_recommendations"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "salary_recommendations_tenant_id_employee_id_milestone_key_key" ON "salary_recommendations"("tenant_id", "employee_id", "milestone_key");

-- CreateIndex
CREATE UNIQUE INDEX "tenure_events_tenant_id_employee_id_key_key" ON "tenure_events"("tenant_id", "employee_id", "key");

-- AddForeignKey
ALTER TABLE "bitrix_user_links" ADD CONSTRAINT "bitrix_user_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bitrix_user_links" ADD CONSTRAINT "bitrix_user_links_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_recommendations" ADD CONSTRAINT "salary_recommendations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_recommendations" ADD CONSTRAINT "salary_recommendations_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_recommendations" ADD CONSTRAINT "salary_recommendations_wage_change_id_fkey" FOREIGN KEY ("wage_change_id") REFERENCES "wage_changes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_recommendations" ADD CONSTRAINT "salary_recommendations_decided_by_user_id_fkey" FOREIGN KEY ("decided_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenure_events" ADD CONSTRAINT "tenure_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenure_events" ADD CONSTRAINT "tenure_events_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
