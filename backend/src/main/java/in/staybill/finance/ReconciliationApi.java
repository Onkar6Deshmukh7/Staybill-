package in.staybill.finance;

import static in.staybill.finance.FinanceApi.*;

import com.fasterxml.jackson.databind.ObjectMapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.interceptor.TransactionAspectSupport;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.*;

@RestController
@RequestMapping("/api/reconciliations")
@Transactional(rollbackFor = Exception.class)
public class ReconciliationApi {
    private final JdbcTemplate db;
    private final Ledger ledger;
    private final ObjectMapper mapper;

    ReconciliationApi(JdbcTemplate db, Ledger ledger, ObjectMapper mapper) {
        this.db = db;
        this.ledger = ledger;
        this.mapper = mapper;
    }

    record Correction(
            UUID key,
            String type,
            long id,
            LocalDate start,
            LocalDate end,
            Long bed,
            Long amount,
            Long deposit,
            Boolean exclusive,
            String reason) {}

    private long revision() {
        return db.queryForObject("SELECT revision FROM finance_state", Long.class);
    }

    @PostMapping
    public long preview(@RequestBody Correction input) throws Exception {
        ledger.lock();
        check(
                input.key != null && input.reason != null && !input.reason.isBlank(),
                "Include a request key and reason.");
        String json = mapper.writeValueAsString(input);
        var prior =
                db.queryForList(
                        "SELECT id,correction=?::jsonb AS same FROM reconciliation WHERE"
                            + " request_key=?",
                        json,
                        input.key.toString());
        if (!prior.isEmpty()) {
            check(Boolean.TRUE.equals(prior.getFirst().get("same")), "Request key already used.");
            return (Long) prior.getFirst().get("id");
        }
        check(
                ledger.plan(false).isEmpty(),
                "Billing has pending entries. Run billing before previewing a correction.");
        boolean stay = "STAY".equals(input.type);
        check(stay || "BILL".equals(input.type), "Select a stay or bill.");
        var original =
                db.queryForList(
                        stay
                                ? "SELECT * FROM occupancy WHERE id=?"
                                : "SELECT * FROM electricity_bill WHERE id=?",
                        input.id);
        check(!original.isEmpty(), "Record no longer exists.");
        var snapshot =
                Map.of(
                        "revision",
                        revision(),
                        "day",
                        Ledger.today(),
                        "record",
                        original.getFirst());
        // Exercise the real constraints and billing code, then undo the proposed edits.
        var tx = TransactionAspectSupport.currentTransactionStatus();
        Object savepoint = tx.createSavepoint();
        apply(input);
        List<Ledger.Change> changes = ledger.plan(true);
        tx.rollbackToSavepoint(savepoint);
        tx.releaseSavepoint(savepoint);
        return db.queryForObject(
                """
                INSERT INTO reconciliation(request_key,reason,requested_by,source_snapshot,proposed_changes,correction)
                VALUES(?,?,'admin',?::jsonb,?::jsonb,?::jsonb) RETURNING id
                """,
                Long.class,
                input.key.toString(),
                input.reason,
                mapper.writeValueAsString(snapshot),
                mapper.writeValueAsString(changes),
                json);
    }

    @PostMapping("/{id}/approve")
    public void approve(@PathVariable long id) throws Exception {
        ledger.lock();
        var rows =
                db.queryForList(
                        """
                        SELECT approved_at,cancelled_at,correction::text,proposed_changes::text,
                          (source_snapshot->>'revision')::bigint AS version,source_snapshot->>'day' AS day
                        FROM reconciliation WHERE id=? FOR UPDATE
                        """,
                        id);
        check(!rows.isEmpty(), "Preview missing.");
        var row = rows.getFirst();
        if (row.get("approved_at") != null) return;
        check(
                row.get("cancelled_at") == null
                        && Objects.equals(row.get("version"), revision())
                        && Ledger.today().toString().equals(row.get("day")),
                "Stale preview. Cancel it and calculate again.");
        apply(mapper.readValue((String) row.get("correction"), Correction.class));
        var changes = ledger.plan(true);
        check(
                mapper.readTree((String) row.get("proposed_changes"))
                        .equals(mapper.readTree(mapper.writeValueAsString(changes))),
                "Amounts changed. Calculate again.");
        ledger.post(changes, id);
        db.update("UPDATE reconciliation SET approved_at=now(),approved_by='admin' WHERE id=?", id);
    }

    @PostMapping("/{id}/cancel")
    public void cancel(@PathVariable long id) {
        ledger.lock();
        check(
                db.update(
                                "UPDATE reconciliation SET cancelled_at=now() WHERE id=? AND"
                                    + " approved_at IS NULL",
                                id)
                        == 1,
                "An approved correction cannot be cancelled.");
    }

    private void apply(Correction c) {
        check(c.amount != null && c.amount >= 0 && c.amount <= 9999999999L, "Check the amount.");
        if ("BILL".equals(c.type)) {
            validPeriod(c.start, c.end);
            db.update(
                    "UPDATE electricity_bill SET starts_on=?,ends_on=?,amount_paise=? WHERE id=?",
                    c.start,
                    c.end,
                    c.amount,
                    c.id);
            return;
        }
        check(
                c.start != null
                        && c.start.getYear() >= 2000
                        && !c.start.isAfter(Ledger.today())
                        && (c.end == null
                                || c.end.isAfter(c.start) && !c.end.isAfter(Ledger.today())),
                "Check the stay dates.");
        check(
                c.deposit != null && c.deposit >= 0 && c.deposit <= 9999999999L,
                "Check the deposit.");
        var old =
                db.queryForMap(
                        "SELECT resident_id,bed_id,starts_on,ends_on FROM occupancy WHERE id=?",
                        c.id);
        long person = (Long) old.get("resident_id");
        check((old.get("ends_on") == null) == (c.end == null), "Use checkout to close a stay.");
        check(
                !db.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM settlement WHERE resident_id=? AND"
                            + " completed_at IS NOT NULL)",
                        Boolean.class,
                        person),
                "Settlement already completed.");
        check(
                Objects.equals(old.get("bed_id"), c.bed)
                        || db.queryForObject(
                                """
                                SELECT EXISTS(SELECT 1 FROM bed d JOIN room r ON d.room_id=r.id JOIN building b ON r.building_id=b.id
                                WHERE d.id=? AND d.enabled AND b.archived_at IS NULL AND r.archived_at IS NULL)
                                """,
                                Boolean.class,
                                c.bed),
                "Select an active bed.");
        db.execute("SET CONSTRAINTS distinct_beds,distinct_stays DEFERRED");
        db.update(
                "UPDATE occupancy SET ends_on=? WHERE resident_id=? AND ends_on=?",
                c.start,
                person,
                old.get("starts_on"));
        if (c.end != null) {
            db.update(
                    "UPDATE occupancy SET starts_on=? WHERE resident_id=? AND starts_on=?",
                    c.end,
                    person,
                    old.get("ends_on"));
            db.update(
                    "UPDATE settlement SET checkout_on=? WHERE resident_id=? AND checkout_on=?",
                    c.end,
                    person,
                    old.get("ends_on"));
        }
        db.update(
                """
                UPDATE occupancy SET bed_id=?,starts_on=?,ends_on=?,monthly_rent_paise=?,required_deposit_paise=?,
                    exclusive=coalesce(?,exclusive) WHERE id=?
                """,
                c.bed,
                c.start,
                c.end,
                c.amount,
                c.deposit,
                c.exclusive,
                c.id);
        db.execute("SET CONSTRAINTS distinct_beds,distinct_stays IMMEDIATE");
    }
}
