-- Preserve the bill period as it was on the date of each posting.
ALTER TABLE ledger_transaction ADD COLUMN bill_start date, ADD COLUMN bill_end date;

CREATE FUNCTION snapshot_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT starts_on, ends_on INTO NEW.bill_start, NEW.bill_end
    FROM electricity_bill WHERE id = NEW.electricity_bill_id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER snapshot_bill BEFORE INSERT ON ledger_transaction
FOR EACH ROW WHEN (NEW.electricity_bill_id IS NOT NULL) EXECUTE FUNCTION snapshot_period();

-- One revision bump for a bulk posting. Updates and deletes are already forbidden.
DROP TRIGGER changed ON ledger_transaction;
CREATE TRIGGER changed AFTER INSERT ON ledger_transaction
FOR EACH STATEMENT EXECUTE FUNCTION advance_revision();
