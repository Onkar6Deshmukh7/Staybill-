package in.staybill.finance;

import static in.staybill.finance.BillingMath.*;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.*;
import java.util.*;

@Service
public class Ledger {
    private final JdbcTemplate db;

    Ledger(JdbcTemplate db) {
        this.db = db;
    }

    static LocalDate today() {
        return LocalDate.now(ZoneId.of("Asia/Kolkata"));
    }

    void lock() {
        db.queryForObject("SELECT singleton FROM billing_policy FOR UPDATE", Boolean.class);
    }

    record Charge(
            long resident, String kind, LocalDate start, LocalDate end, Long bill, long amount) {
        String key() {
            String source =
                    switch (kind) {
                        case "DEPOSIT_CHARGE", "DEPOSIT_RELEASE" -> "required";
                        case "PENALTY" -> end + "/" + start;
                        case "ELECTRICITY" -> bill.toString();
                        default -> start.toString();
                    };
            return kind + "/" + resident + "/" + source;
        }
    }

    record Original(long id, Charge charge) {}

    record Change(
            String key,
            long resident,
            String kind,
            LocalDate start,
            LocalDate end,
            Long bill,
            long before,
            long after,
            Long original,
            LocalDate effective) {}

    record Receipt(long resident, LocalDate day, long value, boolean deposit) {}

    List<Stay> stays() {
        return db.query(
                """
                SELECT o.id, resident_id, room_id, starts_on, ends_on, monthly_rent_paise,
                       required_deposit_paise, billing_anchor
                FROM occupancy o JOIN bed b ON b.id=o.bed_id JOIN resident r ON r.id=o.resident_id
                ORDER BY starts_on,o.id
                """,
                (rs, i) ->
                        new Stay(
                                rs.getLong(1),
                                rs.getLong(2),
                                rs.getLong(3),
                                rs.getObject(4, LocalDate.class),
                                rs.getObject(5, LocalDate.class),
                                rs.getLong(6),
                                rs.getLong(7),
                                rs.getObject(8, LocalDate.class)));
    }

    private Map<String, Original> posted() {
        Map<String, Original> result = new TreeMap<>();
        db.query(
                """
                SELECT t.id,t.charge_key,t.resident_id,t.kind,
                       CASE WHEN t.kind='PENALTY' THEN right(t.charge_key,10)::date
                            ELSE coalesce(c.starts_on,t.effective_on) END,c.ends_on,t.electricity_bill_id,
                       t.amount_paise + coalesce(sum(a.amount_paise),0)
                FROM ledger_transaction t LEFT JOIN billing_cycle c ON c.id=t.cycle_id
                LEFT JOIN ledger_transaction a ON a.original_id=t.id
                WHERE t.charge_key IS NOT NULL AND t.original_id IS NULL
                GROUP BY t.id,c.id
                """,
                rs -> {
                    result.put(
                            rs.getString(2),
                            new Original(
                                    rs.getLong(1),
                                    new Charge(
                                            rs.getLong(3),
                                            rs.getString(4),
                                            rs.getObject(5, LocalDate.class),
                                            rs.getObject(6, LocalDate.class),
                                            rs.getObject(7, Long.class),
                                            rs.getLong(8))));
                });
        return result;
    }

    private List<Charge> targets(List<Stay> all, LocalDate now) {
        List<Charge> result = new ArrayList<>();
        Map<Long, List<Stay>> people = new TreeMap<>();
        for (Stay s : all) people.computeIfAbsent(s.resident(), k -> new ArrayList<>()).add(s);
        var payments =
                db.query(
                        """
                        SELECT resident_id,effective_on,-amount_paise,account='DEPOSIT' FROM ledger_transaction
                        WHERE kind IN ('PAYMENT','CREDIT') ORDER BY effective_on
                        """,
                        (rs, i) ->
                                new Receipt(
                                        rs.getLong(1),
                                        rs.getObject(2, LocalDate.class),
                                        rs.getLong(3), rs.getBoolean(4)));
        TreeMap<LocalDate, Long> rates = new TreeMap<>();
        db.query(
                "SELECT starts_on,paise FROM penalty_rate",
                rs -> {
                    rates.put(rs.getObject(1, LocalDate.class), rs.getLong(2));
                });
        for (var entry : people.entrySet()) {
            long id = entry.getKey();
            var history = entry.getValue();
            Stay first = history.getFirst(), last = history.getLast();
            LocalDate anchor = first.anchor();
            result.add(new Charge(id, "DEPOSIT_CHARGE", first.start(), null, null, last.deposit()));
            if (last.end() != null)
                result.add(
                        new Charge(id, "DEPOSIT_RELEASE", last.end(), null, null, -last.deposit()));
            LocalDate stop = last.end() == null ? now.plusDays(1) : last.end();
            var paid = payments.stream().filter(p -> p.resident == id).toList();
            long cumulative = 0;
            for (LocalDate start = cycle(anchor, first.start());
                    start.isBefore(stop);
                    start = next(anchor, start)) {
                LocalDate end = next(anchor, start);
                long amount = rent(history, start, end);
                if (amount == 0) continue;
                result.add(new Charge(id, "RENT", start, end, null, amount));
                LocalDate occupiedFrom = start.isBefore(first.start()) ? first.start() : start;
                // Upgrades only enter the overdue base once their carry date has arrived.
                LocalDate cycleStart = start;
                long initial =
                        history.stream()
                                .filter(s -> s.present(occupiedFrom))
                                .findFirst()
                                .map(
                                        s ->
                                                rent(
                                                        List.of(
                                                                new Stay(
                                                                        s.id(),
                                                                        id,
                                                                        s.room(),
                                                                        occupiedFrom,
                                                                        null,
                                                                        s.rent(),
                                                                        s.deposit(),
                                                                        anchor)),
                                                        cycleStart,
                                                        end))
                                .orElse(amount);
                long due = cumulative + Math.min(initial, amount);
                for (LocalDate day = occupiedFrom.plusDays(7);
                        day.isBefore(stop);
                        day = day.plusDays(1)) {
                    long threshold = day.isBefore(end.plusDays(7)) ? due : cumulative + amount;
                    long received = 0, deposited = 0;
                    for (Receipt p : paid) {
                        if (!p.day.isBefore(day)) break;
                        if (p.deposit) deposited += p.value;
                        else received += p.value;
                    }
                    // Only a funded reduction can cover rent. Never count the retained deposit.
                    received += releasedDeposit(history, day, deposited);
                    if (received >= cumulative + amount) break;
                    if (received >= threshold) continue;
                    long fee = rates.floorEntry(day).getValue();
                    if (fee > 0) result.add(new Charge(id, "PENALTY", day, end, null, fee));
                }
                cumulative += amount;
            }
        }
        db.query(
                "SELECT id,room_id,starts_on,ends_on,amount_paise FROM electricity_bill ORDER BY"
                    + " id",
                rs -> {
                    long bill = rs.getLong(1), room = rs.getLong(2);
                    LocalDate end = rs.getObject(4, LocalDate.class);
                    var shares =
                            electricity(
                                    all.stream().filter(s -> s.room() == room).toList(),
                                    rs.getObject(3, LocalDate.class),
                                    end,
                                    rs.getLong(5));
                    shares.forEach(
                            (id, amount) -> {
                                var anchor = people.get(id).getFirst().anchor();
                                result.add(
                                        new Charge(
                                                id,
                                                "ELECTRICITY",
                                                next(anchor, cycle(anchor, end.minusDays(1))),
                                                null,
                                                bill,
                                                amount));
                            });
                });
        return result;
    }

    List<Change> plan(boolean correction) {
        LocalDate now = today();
        var all = stays();
        var originals = posted();
        Map<Long, Stay> latest = new HashMap<>();
        for (Stay s : all) latest.put(s.resident(), s);
        Map<String, Charge> target = new TreeMap<>();
        for (Charge charge : targets(all, now)) target.put(charge.key(), charge);
        originals.forEach(
                (key, old) ->
                        target.putIfAbsent(
                                key,
                                new Charge(
                                        old.charge.resident,
                                        old.charge.kind,
                                        old.charge.start,
                                        old.charge.end,
                                        old.charge.bill,
                                        0)));
        var changes = new ArrayList<Change>();
        var closed =
                db.queryForList(
                        "SELECT resident_id FROM settlement WHERE completed_at IS NOT NULL",
                        Long.class);
        for (var entry : target.entrySet()) {
            var c = entry.getValue();
            Original original = originals.get(entry.getKey());
            long before = original == null ? 0 : original.charge.amount;
            if (before == c.amount) continue;
            // Finalized penalties remain immutable even when calculation rules evolve.
            if (closed.contains(c.resident) && c.kind.equals("PENALTY")) continue;
            if (closed.contains(c.resident))
                throw new IllegalArgumentException("This change affects a completed settlement.");
            Stay last = latest.get(c.resident);
            LocalDate effective = c.start;
            // A zero-rate opening stay has no monetary row to adjust.
            boolean transferred =
                    c.kind.equals("DEPOSIT_CHARGE") && last.start().isAfter(c.start)
                            || c.kind.equals("RENT")
                                    && last.start().isAfter(c.start)
                                    && last.start().isBefore(c.end)
                                    && all.stream()
                                            .anyMatch(
                                                    s ->
                                                            s.resident() == c.resident
                                                                    && s.start()
                                                                            .isBefore(
                                                                                    last.start()));
            if ((correction || original != null || transferred) && !c.kind.equals("PENALTY")) {
                LocalDate event = correction || c.bill != null ? now : last.start();
                effective = next(last.anchor(), cycle(last.anchor(), event));
            }
            if (last.end() != null && effective.isAfter(last.end())) effective = last.end();
            changes.add(
                    new Change(
                            entry.getKey(),
                            c.resident,
                            c.kind,
                            c.start,
                            c.end,
                            c.bill,
                            before,
                            c.amount,
                            original == null ? null : original.id,
                            effective));
        }
        return changes;
    }

    void post(List<Change> changes, Long preview) {
        Map<String, Long> cycles = new HashMap<>();
        Map<Long, LocalDate> anchors = new HashMap<>();
        List<Object[]> rows = new ArrayList<>();
        for (Change c : changes) {
            Long cycleId = null;
            if (c.end != null) {
                LocalDate start = c.start;
                if (c.kind.equals("PENALTY")) {
                    LocalDate anchor =
                            anchors.computeIfAbsent(
                                    c.resident,
                                    id ->
                                            db.queryForObject(
                                                    "SELECT billing_anchor FROM resident WHERE"
                                                        + " id=?",
                                                    LocalDate.class,
                                                    id));
                    start = cycle(anchor, c.end.minusDays(1));
                }
                String key = c.resident + "/" + start;
                if (!cycles.containsKey(key)) {
                    db.update(
                            """
                            INSERT INTO billing_cycle(resident_id,starts_on,ends_on)
                            VALUES(?,?,?) ON CONFLICT(resident_id,starts_on) DO NOTHING
                            """,
                            c.resident,
                            start,
                            c.end);
                    cycles.put(
                            key,
                            db.queryForObject(
                                    "SELECT id FROM billing_cycle WHERE resident_id=? AND"
                                        + " starts_on=?",
                                    Long.class,
                                    c.resident,
                                    start));
                }
                cycleId = cycles.get(key);
            }
            rows.add(
                    new Object[] {
                        c.resident,
                        UUID.randomUUID().toString(),
                        c.original == null ? c.kind : "ADJUSTMENT",
                        c.kind.startsWith("DEPOSIT") ? "DEPOSIT" : "OPERATING",
                        c.after - c.before,
                        c.effective,
                        cycleId,
                        c.bill,
                        c.original,
                        preview,
                        c.key,
                        c.kind + " · " + c.start
                    });
        }
        if (!rows.isEmpty())
            db.batchUpdate(
                    """
                    INSERT INTO ledger_transaction(resident_id,request_key,kind,account,amount_paise,effective_on,
                        posted_by,cycle_id,electricity_bill_id,original_id,reconciliation_id,charge_key,note)
                    VALUES (?,?,?,?,?,?,'billing',?,?,?,?,?,?)
                    """,
                    rows);
    }

    @Scheduled(cron = "0 5 0 * * *", zone = "Asia/Kolkata")
    @org.springframework.context.event.EventListener(
            org.springframework.boot.context.event.ApplicationReadyEvent.class)
    @Transactional
    public void sync() {
        lock();
        db.update(
                """
                INSERT INTO settlement(resident_id,checkout_on)
                SELECT resident_id,max(ends_on) FROM occupancy GROUP BY resident_id
                HAVING bool_and(ends_on IS NOT NULL) ON CONFLICT DO NOTHING
                """);
        post(plan(false), null);
    }
}
