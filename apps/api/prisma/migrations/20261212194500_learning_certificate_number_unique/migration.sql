-- Deduplicate certificate numbers are impossible per tenant after atomic allocation.
CREATE UNIQUE INDEX "learning_certificates_tenant_id_certificate_number_key"
  ON "learning_certificates" ("tenant_id", "certificate_number");