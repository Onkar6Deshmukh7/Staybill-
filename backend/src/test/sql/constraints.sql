\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
    b bigint;
    r bigint;
    first_bed bigint;
    second_bed bigint;
    alice bigint;
    bob bigint;
    cycle bigint;
    charge bigint;
BEGIN
    INSERT INTO building (name) VALUES ('Test ' || txid_current()) RETURNING id INTO b;
    INSERT INTO room_type VALUES (b, 2, 1000000);
    INSERT INTO room (building_id, label, capacity) VALUES (b, '101', 2) RETURNING id INTO r;
    INSERT INTO bed (room_id, capacity, slot) VALUES (r, 2, 1) RETURNING id INTO first_bed;
    INSERT INTO bed (room_id, capacity, slot) VALUES (r, 2, 2) RETURNING id INTO second_bed;
    BEGIN
        INSERT INTO bed (room_id, capacity, slot) VALUES (r, 2, 3);
        RAISE EXCEPTION 'Accepted bed above capacity';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    INSERT INTO resident (full_name, billing_anchor) VALUES ('Alice', '2026-01-01') RETURNING id INTO alice;
    INSERT INTO resident (full_name, billing_anchor) VALUES ('Bob', '2026-01-01') RETURNING id INTO bob;
    INSERT INTO occupancy (resident_id, bed_id, starts_on, ends_on, monthly_rent_paise, required_deposit_paise)
    VALUES (alice, first_bed, '2026-01-01', '2026-01-12', 1000000, 500000),
           (alice, second_bed, '2026-01-12', NULL, 1000000, 500000),
           (bob, first_bed, '2026-01-12', NULL, 1000000, 500000);
    BEGIN
        UPDATE occupancy SET starts_on = '2026-01-11' WHERE resident_id = bob;
        RAISE EXCEPTION 'Accepted overlapping bed stays';
    EXCEPTION WHEN exclusion_violation THEN NULL;
    END;
    BEGIN
        UPDATE occupancy SET starts_on = '2026-01-11' WHERE resident_id = alice AND bed_id = second_bed;
        RAISE EXCEPTION 'Accepted simultaneous beds for Alice';
    EXCEPTION WHEN exclusion_violation THEN NULL;
    END;

    INSERT INTO billing_cycle (resident_id, starts_on, ends_on)
    VALUES (alice, '2026-01-01', '2026-02-01') RETURNING id INTO cycle;
    IF (SELECT due_on FROM billing_cycle WHERE id = cycle) <> date '2026-01-07' THEN
        RAISE EXCEPTION 'Wrong due date';
    END IF;
    INSERT INTO ledger_transaction (resident_id, request_key, kind, account, amount_paise, effective_on, posted_by, cycle_id)
    VALUES (alice, 'rent-' || cycle, 'RENT', 'OPERATING', 1000000, '2026-01-01', 'test', cycle) RETURNING id INTO charge;
    BEGIN
        UPDATE ledger_transaction SET amount_paise = 42 WHERE id = charge;
        RAISE EXCEPTION 'Ledger mutation accepted' USING ERRCODE = 'XX000';
    EXCEPTION WHEN raise_exception THEN NULL;
    END;
    BEGIN
        INSERT INTO ledger_transaction (resident_id, request_key, kind, account, amount_paise, effective_on, posted_by, original_id)
        VALUES (bob, 'adjust-' || cycle, 'ADJUSTMENT', 'OPERATING', -100, '2026-02-01', 'test', charge);
        RAISE EXCEPTION 'Accepted cross-resident adjustment';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    INSERT INTO ledger_transaction (resident_id, request_key, kind, account, amount_paise, effective_on, posted_by, payment_method, payment_reference)
    VALUES (alice, 'pay-' || cycle, 'PAYMENT', 'OPERATING', -500000, '2026-01-02', 'test', 'UPI', 'ref-' || cycle);
    BEGIN
        INSERT INTO ledger_transaction (resident_id, request_key, kind, account, amount_paise, effective_on, posted_by, payment_method, payment_reference)
        VALUES (alice, 'retry-' || cycle, 'PAYMENT', 'OPERATING', -500000, '2026-01-02', 'test', 'UPI', 'ref-' || cycle);
        RAISE EXCEPTION 'Duplicate payment accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    INSERT INTO ledger_transaction (resident_id, request_key, kind, account, amount_paise, effective_on, posted_by, cycle_id)
    VALUES (alice, 'fee-' || cycle, 'PENALTY', 'OPERATING', 10000, '2026-01-08', 'test', cycle);
    BEGIN
        INSERT INTO ledger_transaction (resident_id, request_key, kind, account, amount_paise, effective_on, posted_by, cycle_id)
        VALUES (alice, 'retry-fee-' || cycle, 'PENALTY', 'OPERATING', 10000, '2026-01-08', 'test', cycle);
        RAISE EXCEPTION 'Duplicate daily penalty accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
END;
$$;
ROLLBACK;
