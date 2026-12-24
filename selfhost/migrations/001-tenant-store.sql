DO $$ BEGIN
IF to_regclass('public.tenant_keys') IS NULL THEN
CREATE TABLE tenant_keys (
 tenant uuid NOT NULL, version int NOT NULL, wrapped bytea NOT NULL,
 PRIMARY KEY (tenant,version)
);
END IF;
END $$;
DO $$ BEGIN
IF to_regclass('public.records') IS NULL THEN
CREATE TABLE records (
 tenant uuid NOT NULL, kind text NOT NULL, id uuid NOT NULL, version int NOT NULL,
 lookup text, ciphertext text NOT NULL, updated timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant,kind,id), UNIQUE (tenant,kind,lookup),
 FOREIGN KEY (tenant,version) REFERENCES tenant_keys(tenant,version)
);
END IF;
END $$;
ALTER TABLE tenant_keys ADD COLUMN IF NOT EXISTS created timestamptz NOT NULL DEFAULT now();
ALTER TABLE tenant_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_keys FORCE ROW LEVEL SECURITY;
ALTER TABLE records ENABLE ROW LEVEL SECURITY;
ALTER TABLE records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON tenant_keys;
CREATE POLICY tenant_scope ON tenant_keys USING (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)
 WITH CHECK (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid);
DROP POLICY IF EXISTS tenant_scope ON records;
CREATE POLICY tenant_scope ON records USING (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)
 WITH CHECK (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid);

ALTER TABLE records DROP CONSTRAINT IF EXISTS records_tenant_kind_lookup_key;
CREATE UNIQUE INDEX IF NOT EXISTS directory_identity ON records(tenant,kind,lookup) WHERE kind IN ('Users','Groups');
CREATE INDEX IF NOT EXISTS contact_lookup ON records(tenant,kind,lookup);
DO $$ BEGIN
IF to_regclass('public.transient') IS NULL THEN
CREATE TABLE transient (
 tenant uuid NOT NULL, purpose text NOT NULL, lookup text NOT NULL, ciphertext text NOT NULL,
 expires timestamptz NOT NULL, PRIMARY KEY(tenant,purpose,lookup)
);
END IF;
END $$;
ALTER TABLE transient ENABLE ROW LEVEL SECURITY;
ALTER TABLE transient FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON transient;
CREATE POLICY tenant_scope ON transient USING (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid)
 WITH CHECK (tenant=NULLIF(current_setting('app.tenant',true),'')::uuid);
