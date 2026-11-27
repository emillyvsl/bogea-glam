ALTER TABLE "bookings" ADD COLUMN "birth_date" DATE, ADD COLUMN "birthday_consent" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "birthday_greetings" ("id" SERIAL PRIMARY KEY, "year" INTEGER NOT NULL, "aliases" TEXT[] NOT NULL, "status" TEXT NOT NULL DEFAULT 'Enviando', "phone" TEXT NOT NULL, "sid" TEXT, "error" TEXT, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "birthday_greetings_year_idx" ON "birthday_greetings"("year");
