-- Un número de teléfono, una sola persona: el asistente reconoce a quien
-- escribe por WhatsApp por su número, y con dos dueños no reconoce a ninguno.
-- No borra ni reasigna ningún teléfono. Los que ya estaban repetidos quedan
-- marcados (phone_shared) hasta que alguien de la clínica los corrija.

ALTER TABLE "users"
  ADD COLUMN "phone_shared" BOOLEAN NOT NULL DEFAULT false,
  -- Cuándo vio la guía de primeros pasos; NULL = se le abre al entrar.
  ADD COLUMN "guide_seen_at" TIMESTAMPTZ(6);

-- 1. Todos los números en el mismo formato (+59171234567), para poder
--    compararlos. Lo que no se reconoce como un número queda como estaba.
UPDATE "users" SET "phone" = NULL
 WHERE "phone" IS NOT NULL AND btrim("phone") = '';

UPDATE "users"
   SET "phone" = '+' || regexp_replace("phone", '\D', '', 'g')
 WHERE "phone" !~ '^\+[1-9][0-9]{6,14}$'
   AND (
     btrim("phone") LIKE '+%'
     OR regexp_replace("phone", '\D', '', 'g') ~ '^591[2-7][0-9]{7}$'
   )
   AND regexp_replace("phone", '\D', '', 'g') ~ '^[1-9][0-9]{6,14}$';

UPDATE "users"
   SET "phone" = '+591' || regexp_replace("phone", '\D', '', 'g')
 WHERE "phone" !~ '^\+[1-9][0-9]{6,14}$'
   AND regexp_replace("phone", '\D', '', 'g') ~ '^[2-7][0-9]{7}$';

-- 2. Los repetidos entre personas activas quedan marcados.
UPDATE "users" u
   SET "phone_shared" = true
 WHERE u."is_active"
   AND u."phone" IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM "users" o
      WHERE o."id" <> u."id" AND o."is_active" AND o."phone" = u."phone"
   );

-- 3. Desde ahora la base no deja guardar un número que ya es de otro.
CREATE UNIQUE INDEX "users_phone_active_key"
  ON "users"("phone") WHERE ("is_active" AND (NOT "phone_shared"));

-- 4. Un solo número de WhatsApp vinculado por persona: queda el último.
UPDATE "chat_channel_identities" i
   SET "revoked_at" = CURRENT_TIMESTAMP
 WHERE i."revoked_at" IS NULL
   AND EXISTS (
     SELECT 1 FROM "chat_channel_identities" n
      WHERE n."user_id" = i."user_id"
        AND n."channel" = i."channel"
        AND n."revoked_at" IS NULL
        AND (n."verified_at", n."id") > (i."verified_at", i."id")
   );

CREATE UNIQUE INDEX "idx_chat_channel_identities_one_per_user"
  ON "chat_channel_identities"("user_id", "channel") WHERE ("revoked_at" IS NULL);
