ALTER TABLE resident ADD COLUMN access_digest text UNIQUE;
ALTER TABLE ledger_transaction ADD COLUMN charge_key text;
ALTER TABLE ledger_transaction ADD COLUMN note text;
CREATE UNIQUE INDEX original_charge ON ledger_transaction(charge_key) WHERE original_id IS NULL;
CREATE INDEX adjustments_by_source ON ledger_transaction(original_id);
CREATE UNIQUE INDEX one_change_per_preview ON ledger_transaction(reconciliation_id,charge_key);
ALTER TABLE reconciliation ADD COLUMN correction jsonb;
ALTER TABLE reconciliation ADD COLUMN cancelled_at timestamptz;
ALTER TABLE settlement ADD COLUMN confirmed_by text;
CREATE TABLE finance_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  revision bigint NOT NULL DEFAULT 0
);
INSERT INTO finance_state DEFAULT VALUES;
CREATE FUNCTION advance_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE finance_state SET revision = revision + 1;
    RETURN NULL;
END;
$$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['occupancy','resident','billing_policy','electricity_bill','settlement','ledger_transaction','bed','room','building','billing_cycle'] LOOP
    EXECUTE format('CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION advance_revision()', t);
  END LOOP;
END $$;
CREATE TABLE penalty_rate (
    starts_on date PRIMARY KEY,
    paise bigint NOT NULL CHECK(paise >= 0)
);
INSERT INTO penalty_rate SELECT date '1900-01-01',daily_penalty_paise FROM billing_policy;
CREATE TABLE command_receipt (
    request_key uuid PRIMARY KEY,
    payload jsonb NOT NULL
);
CREATE UNIQUE INDEX one_cycle_start ON billing_cycle(resident_id,starts_on);
CREATE TABLE external_reference(reference text PRIMARY KEY);
INSERT INTO external_reference SELECT payment_reference FROM ledger_transaction WHERE kind='PAYMENT';
ALTER TABLE occupancy DROP CONSTRAINT occupancy_bed_id_daterange_excl;
ALTER TABLE occupancy DROP CONSTRAINT occupancy_resident_id_daterange_excl;
ALTER TABLE occupancy ADD CONSTRAINT distinct_beds
 EXCLUDE USING gist (bed_id WITH =, daterange(starts_on,ends_on,'[)') WITH &&) DEFERRABLE;
ALTER TABLE occupancy ADD CONSTRAINT distinct_stays
 EXCLUDE USING gist (resident_id WITH =, daterange(starts_on,ends_on,'[)') WITH &&) DEFERRABLE;
