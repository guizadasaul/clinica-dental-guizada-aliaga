-- El número del próximo recibo pasa de una secuencia a una fila, para que el
-- administrador pueda continuar la numeración de los recibos en papel. De paso
-- la numeración queda sin huecos: con la secuencia, un pago que fallaba gastaba
-- su número; con la fila, si la transacción se deshace, el número vuelve.

-- CreateTable
CREATE TABLE "receipt_numbering" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "next_number" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receipt_numbering_pkey" PRIMARY KEY ("id")
);

-- Una sola fila: un contador para la clínica entera.
ALTER TABLE "receipt_numbering" ADD CONSTRAINT "receipt_numbering_single_row_check" CHECK ("id" = 1);
ALTER TABLE "receipt_numbering" ADD CONSTRAINT "receipt_numbering_next_number_check" CHECK ("next_number" > 0);

-- RLS como toda tabla de `public` (ver 20260925000000_enable_rls_all_public_tables):
-- sin policies, solo el backend (dueño de la tabla) la lee y escribe.
ALTER TABLE "receipt_numbering" ENABLE ROW LEVEL SECURITY;

-- Sigue desde donde iba la secuencia.
INSERT INTO "receipt_numbering" ("next_number")
SELECT "last_value" + CASE WHEN "is_called" THEN 1 ELSE 0 END FROM "receipt_number_seq";

-- Da el próximo número libre y avanza el contador. El FOR UPDATE hace esperar
-- a otro pago hasta que este termine: nunca salen dos iguales. Salta los ya
-- usados, por si el administrador eligió uno menor que los del sistema.
-- El formato es el mismo de receiptNumberLabel() (receipts/domain).
CREATE FUNCTION "next_receipt_number"() RETURNS TEXT AS $$
DECLARE
  candidate INTEGER;
  label TEXT;
BEGIN
  SELECT next_number INTO candidate FROM receipt_numbering WHERE id = 1 FOR UPDATE;
  IF candidate IS NULL THEN
    RAISE EXCEPTION 'receipt_numbering no tiene su fila';
  END IF;
  LOOP
    label := 'REC-' || lpad(candidate::TEXT, GREATEST(6, length(candidate::TEXT)), '0');
    candidate := candidate + 1;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM payments WHERE receipt_number = label);
  END LOOP;
  UPDATE receipt_numbering SET next_number = candidate WHERE id = 1;
  RETURN label;
END;
$$ LANGUAGE plpgsql VOLATILE SET search_path = public;

ALTER TABLE "payments" ALTER COLUMN "receipt_number" SET DEFAULT next_receipt_number();

-- Ya nadie la usa, y dejarla haría creer que el número sale de ahí.
DROP SEQUENCE "receipt_number_seq";
