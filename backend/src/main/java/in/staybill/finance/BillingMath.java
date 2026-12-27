package in.staybill.finance;

import static java.time.temporal.ChronoUnit.DAYS;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.*;

public final class BillingMath {
    private BillingMath() {}

    public record Stay(
            long id,
            long resident,
            long room,
            LocalDate start,
            LocalDate end,
            long rent,
            long deposit,
            LocalDate anchor) {
        boolean present(LocalDate day) {
            return !day.isBefore(start) && (end == null || day.isBefore(end));
        }
    }

    static LocalDate boundary(LocalDate anchor, YearMonth month) {
        return month.atDay(Math.min(anchor.getDayOfMonth(), month.lengthOfMonth()));
    }

    public static LocalDate cycle(LocalDate anchor, LocalDate day) {
        YearMonth month = YearMonth.from(day);
        LocalDate start = boundary(anchor, month);
        return start.isAfter(day) ? boundary(anchor, month.minusMonths(1)) : start;
    }

    public static LocalDate next(LocalDate anchor, LocalDate start) {
        return boundary(anchor, YearMonth.from(start).plusMonths(1));
    }

    // Changes in the required deposit take effect on the following billing date.
    static long releasedDeposit(List<Stay> history, LocalDate day, long paid) {
        if (history.size() < 2 || paid == 0) return 0;
        Stay first = history.getFirst();
        long required = first.deposit(), peak = required;
        for (int i = 1; i < history.size(); i++) {
            Stay stay = history.get(i);
            if (next(first.anchor(), cycle(first.anchor(), stay.start())).isAfter(day)) break;
            required = stay.deposit();
            peak = Math.max(peak, required);
        }
        return Math.max(0, Math.min(paid, peak) - required);
    }

    // Round once per cycle, including every room segment.
    public static long rent(List<Stay> stays, LocalDate start, LocalDate end) {
        long weighted = 0;
        for (Stay stay : stays) {
            LocalDate from = start.isAfter(stay.start) ? start : stay.start;
            LocalDate to = stay.end == null || end.isBefore(stay.end) ? end : stay.end;
            if (to.isAfter(from)) weighted += DAYS.between(from, to) * stay.rent;
        }
        return divide(weighted, DAYS.between(start, end));
    }

    static long divide(long value, long divisor) {
        return BigDecimal.valueOf(value)
                .divide(BigDecimal.valueOf(divisor), 0, RoundingMode.HALF_UP)
                .longValueExact();
    }

    // Scale fractions to the least common multiple of the daily headcounts.
    public static Map<Long, Long> electricity(
            List<Stay> stays, LocalDate start, LocalDate end, long total) {
        Map<Long, BigInteger> weights = new TreeMap<>();
        BigInteger scale = BigInteger.ONE;
        for (LocalDate day = start; day.isBefore(end); day = day.plusDays(1)) {
            LocalDate date = day;
            var present = stays.stream().filter(s -> s.present(date)).toList();
            if (present.isEmpty()) continue;
            BigInteger count = BigInteger.valueOf(present.size());
            BigInteger factor = count.divide(scale.gcd(count));
            if (!factor.equals(BigInteger.ONE)) {
                weights.replaceAll((person,weight) -> weight.multiply(factor));
                scale = scale.multiply(factor);
            }
            BigInteger portion = scale.divide(count);
            for (Stay s : present) weights.merge(s.resident, portion, BigInteger::add);
        }
        if (weights.isEmpty())
            throw new IllegalArgumentException("No occupied days in this electricity period.");
        BigInteger units = weights.values().stream().reduce(BigInteger.ZERO,BigInteger::add);
        Map<Long,BigInteger> remainders = new TreeMap<>();
        Map<Long, Long> result = new TreeMap<>();
        long allocated = 0;
        for (var entry : weights.entrySet()) {
            BigInteger[] parts = entry.getValue().multiply(BigInteger.valueOf(total)).divideAndRemainder(units);
            long share = parts[0].longValueExact();
            remainders.put(entry.getKey(),parts[1]);
            result.put(entry.getKey(), share);
            allocated += share;
        }
        var order = new ArrayList<>(weights.keySet());
        order.sort(Comparator.comparing(remainders::get,Comparator.reverseOrder()));
        for (int i = 0; i < total - allocated; i++) result.merge(order.get(i), 1L, Long::sum);
        return result;
    }
}
