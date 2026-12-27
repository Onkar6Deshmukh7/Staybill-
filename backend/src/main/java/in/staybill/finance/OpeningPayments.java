package in.staybill.finance;

import static in.staybill.finance.BillingMath.*;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

// Posted inside the housing transaction, before the first penalty calculation.
public record OpeningPayments(boolean paidOnSchedule, boolean confirmed, long expectedRent,
                              long expectedDeposit, long expectedTotal, LocalDate asOf, List<Receipt> receipts) {
    public record Receipt(String account, LocalDate date, long amount, String method, String reference) {}

    private static void check(boolean ok, String reason) {
        if (!ok) throw new ResponseStatusException(HttpStatus.CONFLICT, reason);
    }

    public void recordFor(JdbcTemplate db, long resident, LocalDate start, LocalDate anchor,
                          long monthly, long deposit) {
        check(confirmed && Ledger.today().equals(asOf) && monthly == expectedRent && deposit == expectedDeposit,
                "Review the rent, deposit and payment dates again. Refresh if the terms changed.");
        check(!db.queryForObject("SELECT EXISTS(SELECT FROM ledger_transaction WHERE resident_id=? AND kind='PAYMENT')",
                Boolean.class, resident), "Payments already exist. Review them in Billing first.");
        var stay = new Stay(0, resident, 0, start, null, monthly, deposit, anchor);
        long total = 0;
        for (var from = cycle(anchor, start); !from.isAfter(asOf); from = next(anchor, from)) {
            long charge = rent(List.of(stay), from, next(anchor, from));
            total += charge;
            if (paidOnSchedule && charge > 0)
                opening(db, resident, "OPERATING", from.isBefore(start) ? start : from, charge);
        }
        check(total + deposit == expectedTotal, "Check-in totals changed. Refresh and review the charges.");
        if (paidOnSchedule) {
            check(receipts == null || receipts.isEmpty(), "Choose one payment option.");
            if (deposit > 0) opening(db, resident, "DEPOSIT", start, deposit);
            return;
        }
        check(receipts != null && !receipts.isEmpty(), "Add a payment or select unpaid.");
        for (Receipt r : receipts) {
            check(r != null && r.date != null && !r.date.isAfter(asOf) && r.date.getYear() >= 2000
                    && r.amount > 0 && r.amount <= 9999999999L && r.method != null && !r.method.isBlank()
                    && r.reference != null && !r.reference.isBlank(), "Check payment date, amount, method and reference.");
            if ("DEPOSIT".equals(r.account)) deposit -= r.amount;
            else {
                check("OPERATING".equals(r.account), "Choose rent or deposit.");
                total -= r.amount;
            }
            check(deposit >= 0 && total >= 0, "Check-in payments exceed charges. Record advances separately in Billing.");
            save(db, resident, r);
        }
    }

    private void opening(JdbcTemplate db, long resident, String account, LocalDate date, long amount) {
        save(db, resident, new Receipt(account, date, amount, "Opening record",
                "OPEN-" + resident + "-" + account + "-" + date));
    }

    private void save(JdbcTemplate db, long resident, Receipt r) {
        String ref = r.reference.strip();
        db.update("INSERT INTO external_reference VALUES (?)", ref);
        db.update("""
                INSERT INTO ledger_transaction(resident_id,request_key,kind,account,amount_paise,
                    effective_on,posted_by,payment_method,payment_reference,note)
                VALUES(?,?,'PAYMENT',?,?,?,'admin',?,?,?)
                """, resident, UUID.randomUUID().toString(), r.account, -r.amount, r.date,
                r.method.strip(), ref, paidOnSchedule ? "On-time payment confirmed at check-in" : "Recorded at check-in");
    }
}
