-- El doctor puede dar hora a alguien que todavía no tiene ficha, solo con su
-- nombre y su teléfono. Ese teléfono puede repetirse (una mamá que pide hora
-- para sus dos hijos) y una cita pasada sigue `confirmed`, así que la regla de
-- «una sola cita activa por teléfono» queda solo para las reservas de la web.
-- No toca datos: cambia qué filas cuenta el índice.
DROP INDEX "idx_one_active_appointment_guest_phone";

CREATE UNIQUE INDEX "idx_one_active_appointment_guest_phone" ON "appointments"("guest_phone") WHERE ((((status)::text = 'held'::text) OR ((status)::text = 'confirmed'::text)) AND (guest_phone IS NOT NULL) AND ((source)::text <> 'doctor'::text));
