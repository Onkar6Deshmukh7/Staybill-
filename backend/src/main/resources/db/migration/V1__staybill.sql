CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE billing_policy (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    deposit_percent numeric(5,2) NOT NULL CHECK (deposit_percent BETWEEN 0 AND 100),
    daily_penalty_paise bigint NOT NULL CHECK (daily_penalty_paise >= 0)
);
INSERT INTO billing_policy (deposit_percent, daily_penalty_paise) VALUES (50, 10000);

CREATE TABLE building (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (btrim(name) <> ''),
    archived_at timestamptz
);

-- Capacity identifies single, double and triple rooms within each building.
CREATE TABLE room_type (
    building_id bigint REFERENCES building,
    capacity smallint CHECK (capacity BETWEEN 1 AND 3),
    default_rent_paise bigint NOT NULL CHECK (default_rent_paise >= 0),
    PRIMARY KEY (building_id, capacity)
);

CREATE TABLE room (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    building_id bigint NOT NULL,
    label text NOT NULL CHECK (btrim(label) <> ''),
    capacity smallint NOT NULL,
    rent_override_paise bigint CHECK (rent_override_paise >= 0),
    archived_at timestamptz,
    FOREIGN KEY (building_id, capacity) REFERENCES room_type,
    UNIQUE (building_id, label),
    UNIQUE (id, capacity)
);

CREATE TABLE bed (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    room_id bigint NOT NULL,
    capacity smallint NOT NULL,
    slot smallint NOT NULL CHECK (slot BETWEEN 1 AND capacity),
    FOREIGN KEY (room_id, capacity) REFERENCES room (id, capacity),
    UNIQUE (room_id, slot)
);

CREATE TABLE resident (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name text NOT NULL CHECK (btrim(full_name) <> ''),
    billing_anchor date NOT NULL,
    archived_at timestamptz
);

-- Snapshot agreed terms so subsequent policy edits leave prior stays intact.
CREATE TABLE occupancy (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resident_id bigint NOT NULL REFERENCES resident,
    bed_id bigint NOT NULL REFERENCES bed,
    starts_on date NOT NULL,
    ends_on date CHECK (ends_on > starts_on),
    monthly_rent_paise bigint NOT NULL CHECK (monthly_rent_paise >= 0),
    required_deposit_paise bigint NOT NULL CHECK (required_deposit_paise >= 0),
    EXCLUDE USING gist (bed_id WITH =, daterange(starts_on, ends_on, '[)') WITH &&),
    EXCLUDE USING gist (resident_id WITH =, daterange(starts_on, ends_on, '[)') WITH &&)
);

CREATE TABLE billing_cycle (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resident_id bigint NOT NULL REFERENCES resident,
    starts_on date NOT NULL,
    ends_on date NOT NULL CHECK (ends_on > starts_on),
    due_on date GENERATED ALWAYS AS (starts_on + 6) STORED,
    UNIQUE (resident_id, id),
    EXCLUDE USING gist (resident_id WITH =, daterange(starts_on, ends_on, '[)') WITH &&)
);

CREATE TABLE electricity_bill (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    room_id bigint NOT NULL REFERENCES room,
    starts_on date NOT NULL,
    ends_on date NOT NULL CHECK (ends_on > starts_on),
    amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
    EXCLUDE USING gist (room_id WITH =, daterange(starts_on, ends_on, '[)') WITH &&)
);

CREATE TABLE reconciliation (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_key text NOT NULL UNIQUE CHECK (btrim(request_key) <> ''),
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    requested_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    source_snapshot jsonb NOT NULL,
    proposed_changes jsonb NOT NULL,
    approved_at timestamptz,
    approved_by text,
    CHECK ((approved_at IS NULL) = (approved_by IS NULL))
);

CREATE TABLE settlement (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resident_id bigint NOT NULL REFERENCES resident,
    checkout_on date NOT NULL,
    completed_at timestamptz,
    UNIQUE (resident_id, checkout_on),
    UNIQUE (resident_id, id)
);
CREATE UNIQUE INDEX one_open_settlement ON settlement (resident_id) WHERE completed_at IS NULL;

-- Positive amounts increase the resident's obligation. Credits reduce it.
CREATE TABLE ledger_transaction (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resident_id bigint NOT NULL REFERENCES resident,
    request_key text NOT NULL UNIQUE CHECK (btrim(request_key) <> ''),
    kind text NOT NULL CHECK (kind IN (
        'RENT', 'ELECTRICITY', 'PAYMENT', 'CREDIT', 'ADJUSTMENT', 'PENALTY',
        'DEPOSIT_CHARGE', 'DEPOSIT_DEDUCTION', 'DEPOSIT_RELEASE', 'REFUND'
    )),
    account text NOT NULL CHECK (account IN ('OPERATING', 'DEPOSIT')),
    amount_paise bigint NOT NULL CHECK (amount_paise <> 0),
    effective_on date NOT NULL,
    posted_at timestamptz NOT NULL DEFAULT now(),
    posted_by text NOT NULL,
    cycle_id bigint,
    electricity_bill_id bigint REFERENCES electricity_bill,
    settlement_id bigint,
    original_id bigint,
    reconciliation_id bigint REFERENCES reconciliation,
    payment_method text,
    payment_reference text UNIQUE,
    UNIQUE (resident_id, id, account),
    FOREIGN KEY (resident_id, cycle_id) REFERENCES billing_cycle (resident_id, id),
    FOREIGN KEY (resident_id, settlement_id) REFERENCES settlement (resident_id, id),
    FOREIGN KEY (resident_id, original_id, account) REFERENCES ledger_transaction (resident_id, id, account),
    CHECK (original_id IS NULL OR original_id <> id),
    CHECK ((kind = 'ADJUSTMENT') = (original_id IS NOT NULL)),
    CHECK (kind <> 'ELECTRICITY' OR electricity_bill_id IS NOT NULL),
    CHECK (kind <> 'PENALTY' OR cycle_id IS NOT NULL),
    CHECK (kind IN ('PAYMENT','ADJUSTMENT','REFUND') OR
           (account = 'DEPOSIT') = (kind IN ('DEPOSIT_CHARGE','DEPOSIT_DEDUCTION','DEPOSIT_RELEASE'))),
    CHECK (kind = 'ADJUSTMENT' OR
           (amount_paise < 0) = (kind IN ('PAYMENT','CREDIT','DEPOSIT_RELEASE'))),
    CHECK ((kind = 'PAYMENT') = (payment_method IS NOT NULL)),
    CHECK ((kind = 'PAYMENT') = (payment_reference IS NOT NULL)),
    CHECK (btrim(payment_method) <> ''),
    CHECK (btrim(payment_reference) <> '' AND payment_reference = btrim(payment_reference))
);
CREATE UNIQUE INDEX one_daily_penalty ON ledger_transaction (cycle_id, effective_on)
    WHERE kind = 'PENALTY';
CREATE INDEX resident_statement ON ledger_transaction (resident_id, effective_on, id);

CREATE FUNCTION reject_ledger_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Post a compensating entry instead of changing ledger history';
END;
$$;
CREATE TRIGGER immutable_ledger BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_transaction
FOR EACH STATEMENT EXECUTE FUNCTION reject_ledger_mutation();

CREATE VIEW payment AS
SELECT id AS transaction_id, resident_id, -amount_paise AS amount_paise,
       effective_on AS paid_on, payment_method, payment_reference
FROM ledger_transaction WHERE kind = 'PAYMENT';

CREATE VIEW security_deposit AS
SELECT resident_id, sum(amount_paise) AS outstanding_paise
FROM ledger_transaction WHERE account = 'DEPOSIT' GROUP BY resident_id;
