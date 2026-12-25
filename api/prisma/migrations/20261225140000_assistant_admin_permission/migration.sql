-- Permiso de administrador en el asistente: el administrador se lo da a un
-- doctor desde su ficha y, con él, ese doctor le pregunta al asistente también
-- por la clínica entera (reportes, cobros, doctores). Solo agrega: nadie lo
-- tiene hasta que el administrador se lo dé.
ALTER TABLE "users"
  ADD COLUMN "chat_admin_access" BOOLEAN NOT NULL DEFAULT false;

-- Solo una fila de odontólogo puede tenerlo: ni un paciente ni el
-- administrador lo reciben, aunque algo lo intente por fuera de la API.
ALTER TABLE "users"
  ADD CONSTRAINT "users_chat_admin_access_doctor_only"
  CHECK (NOT "chat_admin_access" OR "role" = 'odontologist'::"UserRole");
