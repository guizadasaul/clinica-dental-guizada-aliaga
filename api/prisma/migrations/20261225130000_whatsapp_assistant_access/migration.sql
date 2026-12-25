-- El asistente por WhatsApp de cada persona: el administrador lo puede
-- desactivar, y un número vinculado que no se usa en mucho tiempo vence.
-- Solo agrega columnas: nadie pierde el acceso ni su número vinculado.

-- Activado para quienes ya están: no cambia nada hasta que el administrador
-- lo desactive desde la ficha del doctor.
ALTER TABLE "users"
  ADD COLUMN "chat_whatsapp_enabled" BOOLEAN NOT NULL DEFAULT true;

-- NULL = todavía no escribió desde que se vinculó: cuenta la fecha del vínculo.
ALTER TABLE "chat_channel_identities"
  ADD COLUMN "last_used_at" TIMESTAMPTZ(6);
