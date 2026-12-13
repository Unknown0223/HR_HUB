-- CreateTable
CREATE TABLE "attestation_year_clears" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "cleared_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attestation_year_clears_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attestation_year_clears_tenant_id_year_key" ON "attestation_year_clears"("tenant_id", "year");

-- AddForeignKey
ALTER TABLE "attestation_year_clears" ADD CONSTRAINT "attestation_year_clears_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
