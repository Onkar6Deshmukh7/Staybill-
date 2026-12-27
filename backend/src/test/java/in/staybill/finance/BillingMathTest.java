package in.staybill.finance;

import static in.staybill.finance.BillingMath.*;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

class BillingMathTest {
    @Test
    void decemberMoveCreditsOnlyFundedSurplusOnJanuaryFourth() {
        var checkIn = LocalDate.of(2026, 11, 4);
        var move = LocalDate.of(2026, 12, 13);
        var start = cycle(checkIn, move);
        var end = next(checkIn, start);
        assertEquals(LocalDate.of(2027, 1, 4), end);
        var old = new Stay(1, 1, 1, checkIn, move, 2000000, 1000000, checkIn);
        for (long deposit : List.of(750000L, 1000000L)) {
            var history = List.of(old, new Stay(2, 1, 2, move, null, 1500000, deposit, checkIn));
            assertEquals(2000000, rent(history, checkIn, start));
            assertEquals(1645161, rent(history, start, end));
            assertEquals(0, releasedDeposit(history, move, 1000000));
            assertEquals(0, releasedDeposit(history, end, 500000));
            long credit = releasedDeposit(history, end, 1000000);
            assertEquals(1000000 - deposit, credit);
            assertEquals(deposit == 750000 ? 895161 : 1145161,
                    rent(history, end, next(checkIn, end)) + rent(history, start, end) - 2000000 - credit);
        }
    }

    @Test
    void everyMoveDayRoundsOnceAcrossAllCycleLengths() {
        for (LocalDate start : List.of(
                LocalDate.of(2025, 2, 4), LocalDate.of(2024, 2, 4),
                LocalDate.of(2026, 4, 4), LocalDate.of(2026, 12, 4))) {
            int days = start.lengthOfMonth();
            var end = start.plusDays(days);
            for (int i = 1; i < days; i++) {
                var move = start.plusDays(i);
                var old = new Stay(1, 1, 1, start, move, 2000001, 0, start);
                var changed = new Stay(2, 1, 2, move, null, 1500007, 0, start);
                long expected = (2000001L * i + 1500007L * (days - i) + days / 2) / days;
                assertEquals(expected, rent(List.of(old, changed), start, end), move.toString());
                assertEquals(start, cycle(start, move));
                assertEquals(end, next(start, start));
            }
        }
    }

    @Test
    void oneExclusiveDayThenSevenSharing() {
        var stays = new java.util.ArrayList<Stay>();
        for(int i=1;i<=7;i++) {
            stays.add(new Stay(i,i,1,i==1 ? first : first.plusDays(1),null,0,0,first));
        }
        var shares = electricity(stays,first,first.plusDays(2),1400);
        assertEquals(800L,shares.get(1L));
        for(long i=2;i<=7;i++) assertEquals(100L,shares.get(i));
    }
    final LocalDate first = LocalDate.of(2024, 1, 1);
    final LocalDate feb = first.plusMonths(1);

    @Test
    void anchorRecoversAfterShortFebruary() {
        LocalDate anchor = first.plusDays(30);
        assertEquals(LocalDate.of(2024, 2, 29), next(anchor, anchor));
        assertEquals(LocalDate.of(2024, 3, 31), next(anchor, next(anchor, anchor)));
        assertEquals(anchor, cycle(anchor, LocalDate.of(2024, 2, 28)));
        assertEquals(LocalDate.of(2025, 2, 28), cycle(anchor, LocalDate.of(2025, 3, 1)));
    }

    @Test
    void partialStayAndTransferRoundOnce() {
        var a = new Stay(1, 1, 1, first.plusDays(5), first.plusDays(10), 310000, 0, first);
        var b = new Stay(2, 1, 2, first.plusDays(10), null, 620000, 0, first);
        assertEquals(470000, rent(List.of(a, b), first, feb));
        assertEquals(620000, rent(List.of(a, b), feb, feb.plusMonths(1)));
        assertEquals(50000, rent(List.of(a), first, feb));
    }

    @Test
    void sharesAreExactAndIndependentOfInputOrder() {
        var a = new Stay(1, 1, 1, first, null, 0, 0, first);
        var b = new Stay(2, 2, 1, first, null, 0, 0, first);
        var c = new Stay(3, 3, 1, first, null, 0, 0, first);
        assertEquals(
                Map.of(1L, 34L, 2L, 33L, 3L, 33L), electricity(List.of(c, b, a), first, feb, 100));
        assertThrows(IllegalArgumentException.class, () -> electricity(List.of(), first, feb, 100));
    }
}
