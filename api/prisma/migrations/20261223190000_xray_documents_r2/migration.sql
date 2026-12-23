-- Radiografías del paciente, con el archivo en Cloudflare R2. La tabla venía
-- de un diseño con Google Drive que ningún código llegó a usar: se rehace en
-- el lugar. Si algún ambiente tuviera filas, se frena antes de tocar nada.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "xray_documents") THEN
    RAISE EXCEPTION 'xray_documents tiene filas: revisar qué son antes de migrar a R2';
  END IF;
END
$$;

-- DropForeignKey
ALTER TABLE "xray_documents" DROP CONSTRAINT "xray_documents_tooth_procedure_id_fkey";

-- DropIndex
DROP INDEX "xray_documents_google_drive_file_id_key";

-- AlterTable: uploaded_at pasa a ser "cuándo terminó de subirse"; NULL
-- mientras el navegador todavía la está mandando a R2.
ALTER TABLE "xray_documents" DROP COLUMN "google_drive_file_id",
DROP COLUMN "thumbnail_url",
DROP COLUMN "tooth_procedure_id",
ADD COLUMN     "content_type" VARCHAR(50) NOT NULL,
ADD COLUMN     "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "deleted_at" TIMESTAMPTZ(6),
ADD COLUMN     "deleted_by" UUID,
ADD COLUMN     "has_thumbnail" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "size_bytes" INTEGER NOT NULL,
ADD COLUMN     "uploaded_by" UUID NOT NULL,
ALTER COLUMN "file_name" SET NOT NULL,
ALTER COLUMN "taken_date" SET NOT NULL,
ALTER COLUMN "taken_date" SET DEFAULT CURRENT_DATE,
ALTER COLUMN "uploaded_at" DROP NOT NULL,
ALTER COLUMN "uploaded_at" DROP DEFAULT;

-- Los mismos límites que xrays/domain/xray-file.ts (25 MB = 26214400 bytes).
ALTER TABLE "xray_documents" ADD CONSTRAINT "xray_documents_content_type_check"
  CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf'));
ALTER TABLE "xray_documents" ADD CONSTRAINT "xray_documents_size_bytes_check"
  CHECK ("size_bytes" > 0 AND "size_bytes" <= 26214400);

-- CreateTable
CREATE TABLE "xray_document_teeth" (
    "xray_document_id" UUID NOT NULL,
    "tooth_number" INTEGER NOT NULL,

    CONSTRAINT "xray_document_teeth_pkey" PRIMARY KEY ("xray_document_id","tooth_number")
);

-- CreateIndex
CREATE INDEX "idx_xray_documents_patient_taken" ON "xray_documents"("patient_id", "taken_date" DESC);

-- AddForeignKey
ALTER TABLE "xray_documents" ADD CONSTRAINT "xray_documents_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "xray_documents" ADD CONSTRAINT "xray_documents_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "xray_document_teeth" ADD CONSTRAINT "xray_document_teeth_xray_document_id_fkey" FOREIGN KEY ("xray_document_id") REFERENCES "xray_documents"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- RLS como toda tabla de `public` (ver 20260925000000_enable_rls_all_public_tables):
-- sin policies, solo el backend (dueño de la tabla) la lee y escribe.
-- xray_documents ya lo tenía activo.
ALTER TABLE "xray_document_teeth" ENABLE ROW LEVEL SECURITY;
