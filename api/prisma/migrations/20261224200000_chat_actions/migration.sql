-- Acciones que el asistente propone desde el chat (agendar, cancelar...).
-- El asistente solo deja la propuesta acá; nada del negocio cambia hasta que
-- el doctor la confirma con su sesión. La fila queda como registro: quién,
-- qué, a qué paciente, cuándo y cómo terminó. `payload` se borra al
-- resolverse; `summary` es lo que mostró la tarjeta.

-- CreateTable
CREATE TABLE "chat_actions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "session_id" UUID,
    "channel" VARCHAR(20) NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "patient_id" UUID,
    "payload" JSONB,
    "summary" JSONB NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'pending',
    "locale" VARCHAR(5) NOT NULL DEFAULT 'es',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "result_code" VARCHAR(40),
    "result_message" VARCHAR(300),
    "result_ref" UUID,
    "request_id" VARCHAR(100),

    CONSTRAINT "chat_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_chat_actions_user_status" ON "chat_actions"("user_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "idx_chat_actions_session_created" ON "chat_actions"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_chat_actions_status_expires" ON "chat_actions"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "chat_actions" ADD CONSTRAINT "chat_actions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey: la conversación se borra a los 30 días; el registro queda.
ALTER TABLE "chat_actions" ADD CONSTRAINT "chat_actions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_sessions"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "chat_actions" ADD CONSTRAINT "chat_actions_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- Los valores válidos, igual que en chat_sessions (el mapper confía en ellos).
ALTER TABLE "chat_actions" ADD CONSTRAINT "chat_actions_status_check" CHECK ("status" IN ('pending', 'executing', 'done', 'failed', 'discarded', 'expired'));
ALTER TABLE "chat_actions" ADD CONSTRAINT "chat_actions_channel_check" CHECK ("channel" IN ('web', 'whatsapp'));

-- La API de datos de Supabase no puede leer ni escribir esta tabla: sin
-- políticas, solo entra el backend (igual que el resto de las tablas).
ALTER TABLE "chat_actions" ENABLE ROW LEVEL SECURITY;
