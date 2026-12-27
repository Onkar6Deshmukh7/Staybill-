package in.staybill.finance;

import static in.staybill.finance.BillingMath.*;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

class BillingMathTest {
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
