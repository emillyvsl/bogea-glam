ALTER TABLE "bookings" ADD COLUMN "auto_complete" BOOLEAN NOT NULL DEFAULT true;

-- Preserve historical records when enabling automatic completion.
UPDATE "bookings" SET "auto_complete" = false
WHERE "status" IN ('Confirmado', 'Em atendimento') AND "booking_date" + "end_minute" * INTERVAL '1 minute'
      < CURRENT_TIMESTAMP AT TIME ZONE 'America/Rio_Branco';
