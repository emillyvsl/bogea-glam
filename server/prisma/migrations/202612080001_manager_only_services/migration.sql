ALTER TABLE "services" ADD COLUMN "manager_only" BOOLEAN NOT NULL DEFAULT false;
INSERT INTO "categories" ("name") VALUES ('TESTES') ON CONFLICT ("name") DO NOTHING;
INSERT INTO "services" ("name","category","description","duration","price","active","image","manager_only")
SELECT 'Teste de mecha','TESTES','Teste de mecha registrado pelo gerenciador.',30,0,true,'',true
WHERE NOT EXISTS (SELECT 1 FROM "services" WHERE lower("name") IN ('teste de mecha','teste de mexa'));
UPDATE "services" SET "manager_only"=true,"price"=0 WHERE lower("name") IN ('teste de mecha','teste de mexa');
