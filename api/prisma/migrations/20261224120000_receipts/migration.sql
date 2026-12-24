-- Recibos: la copia fija de lo que decía cada pago al cobrarse, para imprimirlo
-- y como respaldo de los doctores. Un pago ya tenía su número, pero el nombre
-- del paciente, los tratamientos y lo que cubrió se recalculaban al mirar.
-- Los de los pagos anteriores los crea la API al arrancar (ReceiptBackfillService).

-- CreateTable
CREATE TABLE "receipts" (
    "payment_id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "patient_id" UUID NOT NULL,
    "patient_name" VARCHAR(310) NOT NULL,
    "patient_document" VARCHAR(40),
    "amount" DECIMAL(10,2) NOT NULL,
    "payment_method" VARCHAR(50),
    "notes" TEXT,
    "lines" JSONB NOT NULL,
    "balance_after" DECIMAL(10,2),
    "collected_by_name" VARCHAR(255),
    "search_text" VARCHAR(340) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("payment_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "receipts_number_key" ON "receipts"("number");

-- CreateIndex
CREATE INDEX "idx_receipts_issued_at" ON "receipts"("issued_at" DESC);

-- CreateIndex
CREATE INDEX "idx_receipts_patient" ON "receipts"("patient_id");

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE NO ACTION;


ALTER TABLE "receipts" ADD CONSTRAINT "receipts_amount_check" CHECK ("amount" > 0);

-- RLS como toda tabla de `public` (ver 20260925000000_enable_rls_all_public_tables):
-- sin policies, solo el backend (dueño de la tabla) la lee y escribe.
ALTER TABLE "receipts" ENABLE ROW LEVEL SECURITY;
