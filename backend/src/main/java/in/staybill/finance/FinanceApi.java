package in.staybill.finance;

import com.fasterxml.jackson.databind.ObjectMapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.*;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.*;

@RestController
@RequestMapping("/api")
@Transactional
public class FinanceApi {
    private final JdbcTemplate db;
    private final Ledger ledger;
    private final ObjectMapper mapper;

    FinanceApi(JdbcTemplate db, Ledger ledger, ObjectMapper mapper) {
        this.db = db;
        this.ledger = ledger;
        this.mapper = mapper;
    }

    static void check(boolean condition, String message) {
        if (!condition) throw new IllegalArgumentException(message);
    }

    @GetMapping("/me")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> self(@RequestAttribute(required = false) Long resident) {
        if (resident == null) return Map.of("role", "Admin");
        return Map.of(
                "role",
                "Resident",
                "today",
                Ledger.today(),
                "person",
                db.queryForMap(
                        "SELECT full_name,billing_anchor::text FROM resident WHERE id=?", resident),
                "stays",
                db.queryForList(
                        """
                        SELECT b.name,r.label,d.slot,o.starts_on::text,o.ends_on::text,
                            o.monthly_rent_paise,o.required_deposit_paise,o.exclusive
                        FROM occupancy o JOIN bed d ON d.id=o.bed_id JOIN room r ON r.id=d.room_id
                        JOIN building b ON b.id=r.building_id WHERE resident_id=? ORDER BY starts_on DESC
                        """,
                        resident),
                "statement",
                statement(resident));
    }

    record RentSegment(String room, long days, long rent) {}

    record NextBill(LocalDate start, LocalDate date, long rent, long deposit,
                    long cycleRent, List<RentSegment> segments) {}

    private Optional<NextBill> nextBill(long resident) {
        var active = db.queryForObject(
                "SELECT max(billing_anchor) FROM resident r JOIN occupancy o ON o.resident_id=r.id"
                        + " WHERE r.id=? AND ends_on IS NULL", LocalDate.class, resident);
        if (active == null) return Optional.empty();
        LocalDate start = BillingMath.cycle(active, Ledger.today());
        LocalDate end = BillingMath.next(active, start);
        var parts = db.query("""
                SELECT r.label, least(coalesce(o.ends_on, ?), ?) - greatest(o.starts_on, ?) AS days,
                       o.monthly_rent_paise
                FROM occupancy o JOIN room r ON r.id=o.reserved_room_id
                WHERE o.resident_id=? AND o.starts_on<? AND (o.ends_on IS NULL OR o.ends_on>?)
                ORDER BY o.starts_on
                """, (rs, i) -> new RentSegment(rs.getString(1), rs.getLong(2), rs.getLong(3)),
                end, end, start, resident, end, start);
        if (parts.isEmpty()) return Optional.empty();
        long deposit = db.queryForObject(
                "SELECT required_deposit_paise FROM occupancy WHERE resident_id=? AND ends_on IS NULL",
                Long.class, resident);
        long weighted = parts.stream().mapToLong(p -> p.days() * p.rent()).sum();
        long cycleRent = BillingMath.divide(weighted, java.time.temporal.ChronoUnit.DAYS.between(start, end));
        return Optional.of(new NextBill(start, end, parts.getLast().rent(), deposit, cycleRent, parts));
    }

    @GetMapping("/finance/{resident}")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> statement(@PathVariable long resident) {
        return Map.of(
                "nextBill", nextBill(resident),
                "lines",
                db.queryForList(
                        """
                        SELECT t.id,t.kind,t.account,t.amount_paise,t.effective_on::text,t.payment_method,
                               t.payment_reference,t.note,t.original_id,t.reconciliation_id,t.electricity_bill_id,
                               c.starts_on::text,greatest(c.due_on,
                                  (SELECT min(starts_on)+6 FROM occupancy WHERE resident_id=t.resident_id))::text AS due_on,
                               coalesce(t.bill_start,e.starts_on)::text AS bill_start,
                               coalesce(t.bill_end,e.ends_on)::text AS bill_end
                        FROM ledger_transaction t LEFT JOIN billing_cycle c ON c.id=t.cycle_id
                        LEFT JOIN electricity_bill e ON e.id=t.electricity_bill_id
                        WHERE t.resident_id=? ORDER BY t.id DESC
                        """,
                        resident),
                "settlements",
                db.queryForList(
                        """
                        SELECT id,checkout_on::text,completed_at::text FROM settlement WHERE resident_id=?
                        """,
                        resident),
                "balance",
                balance(resident));
    }

    private long balance(long id) {
        return db.queryForObject(
                "SELECT coalesce(sum(amount_paise),0) FROM ledger_transaction WHERE resident_id=?",
                Long.class,
                id);
    }

    @GetMapping("/finance")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> finance() {
        return Map.of(
                "bills",
                db.queryForList(
                        """
                        SELECT id,room_id,starts_on::text,ends_on::text,amount_paise FROM electricity_bill ORDER BY id DESC
                        """),
                "penalty",
                db.queryForObject("SELECT daily_penalty_paise FROM billing_policy", Long.class),
                "balances",
                db.queryForList(
                        """
                        SELECT r.id,coalesce(sum(l.amount_paise),0) AS total,
                            coalesce(sum(l.amount_paise) FILTER (WHERE effective_on<=? OR s.id IS NOT NULL),0) AS current,
                            s.checkout_on::text,s.completed_at::text
                        FROM resident r LEFT JOIN ledger_transaction l ON l.resident_id=r.id
                        LEFT JOIN settlement s ON s.resident_id=r.id GROUP BY r.id,s.id ORDER BY r.id
                        """,
                        Ledger.today()),
                "previews",
                db.queryForList(
                        """
                        SELECT id,reason,created_at::text,approved_at::text,cancelled_at::text,
                               proposed_changes::text AS changes,correction::text AS correction,
                               source_snapshot->>'revision' AS revision
                        FROM reconciliation ORDER BY id DESC
                        """),
                "revision",
                db.queryForObject("SELECT revision FROM finance_state", Long.class));
    }

    record Command(
            UUID key,
            String kind,
            Long resident,
            Long room,
            LocalDate date,
            LocalDate end,
            Long amount,
            String method,
            String reference,
            String account,
            String note,
            boolean confirmed) {}

    @PostMapping("/finance")
    public void submit(@RequestBody Command c)
            throws com.fasterxml.jackson.core.JsonProcessingException {
        ledger.lock();
        check(c.key != null && c.kind != null, "Request key and transaction type are required.");
        String payload = mapper.writeValueAsString(c);
        if (db.update(
                        "INSERT INTO command_receipt VALUES (?,?::jsonb) ON CONFLICT DO NOTHING",
                        c.key,
                        payload)
                == 0) {
            check(
                    db.queryForObject(
                            "SELECT payload=?::jsonb FROM command_receipt WHERE request_key=?",
                            Boolean.class,
                            payload,
                            c.key),
                    "This request key has already been used.");
            return;
        }
        LocalDate today = Ledger.today();
        if (c.kind.equals("RUN")) {
            ledger.sync();
            return;
        }
        if (!c.kind.equals("COMPLETE")) {
            check(
                    c.amount != null && c.amount >= 0 && c.amount <= 9999999999L,
                    "Enter a valid amount in paise.");
        }
        if (c.kind.equals("POLICY")) {
            db.update("UPDATE billing_policy SET daily_penalty_paise=?", c.amount);
            db.update(
                    """
                    INSERT INTO penalty_rate VALUES(?,?) ON CONFLICT(starts_on) DO UPDATE SET paise=excluded.paise
                    """,
                    today.plusDays(1),
                    c.amount);
            return;
        }
        if (!c.kind.equals("COMPLETE")) {
            check(
                    c.amount > 0
                            && c.date != null
                            && !c.date.isAfter(today)
                            && c.date.getYear() >= 2000,
                    "Enter a positive amount and a date through today.");
        }
        if (c.kind.equals("ELECTRICITY")) {
            validPeriod(c.date, c.end);
            db.update(
                    "INSERT INTO electricity_bill(room_id,starts_on,ends_on,amount_paise)"
                        + " VALUES(?,?,?,?)",
                    c.room,
                    c.date,
                    c.end,
                    c.amount);
            ledger.sync();
            return;
        }
        check(
                c.resident != null
                        && db.queryForObject(
                                """
                                SELECT EXISTS(SELECT 1 FROM resident WHERE id=?) AND NOT EXISTS(
                                 SELECT 1 FROM settlement WHERE resident_id=? AND completed_at IS NOT NULL)
                                """,
                                Boolean.class,
                                c.resident,
                                c.resident),
                "Resident missing or settlement already completed.");
        ledger.sync();
        var open =
                db.queryForList(
                        "SELECT id FROM settlement WHERE resident_id=? AND completed_at IS NULL",
                        Long.class,
                        c.resident);
        Long settlement = open.isEmpty() ? null : open.getFirst();
        if (c.kind.equals("COMPLETE")) {
            check(
                    settlement != null && c.confirmed && balance(c.resident) == 0,
                    "Resolve the balance and confirm all bills before completion.");
            check(
                    !db.queryForObject(
                            """
                            SELECT EXISTS(SELECT 1 FROM reconciliation WHERE approved_at IS NULL AND cancelled_at IS NULL
                            AND (proposed_changes @> jsonb_build_array(jsonb_build_object('resident',?::bigint))
                              OR (correction->>'type'='STAY' AND (correction->>'id')::bigint IN
                                (SELECT id FROM occupancy WHERE resident_id=?))))
                            """,
                            Boolean.class,
                            c.resident,
                            c.resident),
                    "Approve or cancel pending corrections first.");
            db.update(
                    "UPDATE settlement SET completed_at=now(),confirmed_by='admin' WHERE id=?",
                    settlement);
            return;
        }
        boolean payment = c.kind.equals("PAYMENT");
        boolean refund = c.kind.equals("REFUND");
        boolean deduction = c.kind.equals("DEPOSIT_DEDUCTION");
        check(payment || refund || deduction || c.kind.equals("CREDIT"), "Unknown transaction.");
        if (payment || refund) {
            check(
                    c.reference != null
                            && !c.reference.isBlank()
                            && c.method != null
                            && !c.method.isBlank(),
                    "Enter the external payment method and reference.");
        } else check(c.note != null && !c.note.isBlank(), "Include a reason.");
        if (refund)
            check(
                    settlement != null && c.amount <= -balance(c.resident),
                    "Refund exceeds checkout credit.");
        if (deduction) {
            long remaining =
                    db.queryForObject(
                            """
                            SELECT least(coalesce(-sum(amount_paise) FILTER (WHERE kind='PAYMENT'),0),
                                         coalesce((SELECT required_deposit_paise FROM occupancy
                                                   WHERE resident_id=? ORDER BY starts_on DESC LIMIT 1),0))
                                   - coalesce(sum(amount_paise) FILTER (WHERE kind='DEPOSIT_DEDUCTION'),0)
                            FROM ledger_transaction WHERE resident_id=? AND account='DEPOSIT'
                            """,
                            Long.class,
                            c.resident, c.resident);
            check(
                    settlement != null && c.amount <= remaining,
                    "Deduction exceeds collected deposit.");
        }
        String account =
                deduction || payment && "DEPOSIT".equals(c.account) ? "DEPOSIT" : "OPERATING";
        String note = refund ? c.method.strip() + " · " + c.reference.strip() : c.note;
        if (payment || refund)
            db.update("INSERT INTO external_reference VALUES (?)", c.reference.strip());
        db.update(
                """
                INSERT INTO ledger_transaction(resident_id,request_key,kind,account,amount_paise,effective_on,
                    posted_by,payment_method,payment_reference,note,settlement_id)
                VALUES(?,?,?,?,?,?,'admin',?,?,?,?)
                """,
                c.resident,
                c.key.toString(),
                c.kind,
                account,
                payment || c.kind.equals("CREDIT") ? -c.amount : c.amount,
                c.date,
                payment ? c.method.strip() : null,
                payment ? c.reference.strip() : null,
                note,
                settlement);
        if (payment || c.kind.equals("CREDIT")) ledger.sync();
    }

    static void validPeriod(LocalDate start, LocalDate end) {
        check(
                start != null
                        && start.getYear() >= 2000
                        && end != null
                        && end.isAfter(start)
                        && !end.isAfter(Ledger.today().plusDays(1))
                        && !end.isAfter(start.plusYears(1)),
                "Use an electricity period of up to one year, through today. End date is"
                    + " exclusive.");
    }
}
