package in.staybill.housing;

import in.staybill.housing.HousingController.*;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;

@Service
@Transactional
public class HousingService {
    private final JdbcTemplate db;

    private final in.staybill.finance.Ledger ledger;

    HousingService(JdbcTemplate db, in.staybill.finance.Ledger ledger) {
        this.db = db;
        this.ledger = ledger;
    }

    // Single organization. Serialize short housing edits against the same policy snapshot.
    private BigDecimal lockPolicy() {
        return db.queryForObject(
                "SELECT deposit_percent FROM billing_policy FOR UPDATE", BigDecimal.class);
    }

    private static void require(boolean ok, String message) {
        if (!ok) throw new ResponseStatusException(HttpStatus.CONFLICT, message);
    }

    private static String name(String value) {
        require(
                value != null && !value.isBlank() && value.length() <= 100,
                "Enter a name or label up to 100 characters.");
        return value.strip();
    }

    private static long amount(Long value) {
        require(
                value != null && value >= 0 && value <= 9999999999L,
                "Enter a valid non-negative rent in paise.");
        return value;
    }

    private boolean exists(String sql, Object... params) {
        return db.queryForObject("SELECT EXISTS (" + sql + ")", Boolean.class, params);
    }

    public void policy(BigDecimal deposit) {
        lockPolicy();
        require(
                deposit != null
                        && deposit.signum() >= 0
                        && deposit.compareTo(BigDecimal.valueOf(100)) <= 0
                        && deposit.stripTrailingZeros().scale() <= 2,
                "Deposit must be between 0 and 100 percent, with up to two decimal places.");
        db.update("UPDATE billing_policy SET deposit_percent = ?", deposit);
    }

    public long building(Long id, Building input) {
        lockPolicy();
        String label = name(input.name());
        if (id == null) {
            id =
                    db.queryForObject(
                            "INSERT INTO building (name) VALUES (?) RETURNING id",
                            Long.class,
                            label);
        } else {
            if (input.archived()) {
                require(
                        !exists(
                                """
                                SELECT 1 FROM room JOIN bed ON room.id = bed.room_id
                                JOIN occupancy ON bed.id = occupancy.bed_id
                                WHERE building_id = ? AND ends_on IS NULL
                                """,
                                id),
                        "Move or check out all residents before archiving this building.");
            }
            require(
                    db.update(
                                    """
                                    UPDATE building SET name = ?, archived_at = CASE WHEN ? THEN now() END WHERE id = ?
                                    """,
                                    label,
                                    input.archived(),
                                    id)
                            == 1,
                    "Building not found.");
        }
        long[] rents = {amount(input.single()), amount(input.doubleRent()), amount(input.triple())};
        for (int i = 0; i < rents.length; i++) {
            db.update(
                    """
                    INSERT INTO room_type (building_id, capacity, default_rent_paise) VALUES (?, ?, ?)
                    ON CONFLICT (building_id, capacity) DO UPDATE SET default_rent_paise = excluded.default_rent_paise
                    """,
                    id,
                    i + 1,
                    rents[i]);
        }
        return id;
    }

    public long room(Long id, Room input) {
        lockPolicy();
        require(
                exists(
                        "SELECT 1 FROM building WHERE id = ? AND archived_at IS NULL",
                        input.building()),
                "Select an active building.");
        require(input.capacity() >= 1 && input.capacity() <= Short.MAX_VALUE, "Enter a valid bed count.");
        if (input.exclusiveRent() != null) amount(input.exclusiveRent());
        if (input.capacity() > 3) {
            require(input.rent() != null, "Set the per-bed rent for this room size.");
            db.update("""
                    INSERT INTO room_type(building_id,capacity,default_rent_paise)
                    VALUES (?,?,?) ON CONFLICT DO NOTHING
                    """, input.building(), input.capacity(), amount(input.rent()));
        }
        if (input.rent() != null) amount(input.rent());
        String label = name(input.label());
        if (id == null) {
            id =
                    db.queryForObject(
                            """
                            INSERT INTO room (building_id, label, capacity, rent_override_paise,exclusive_rent_paise)
                            VALUES (?, ?, ?, ?, ?) RETURNING id
                            """,
                            Long.class,
                            input.building(),
                            label,
                            input.capacity(),
                            input.rent(),
                            input.exclusiveRent());
            db.update("""
                    INSERT INTO bed(room_id,capacity,slot)
                    SELECT ?,?,n FROM generate_series(1,?) AS n
                    """,id,input.capacity(),input.capacity());
        } else {
            if (input.archived()) {
                require(
                        !exists(
                                """
                                SELECT 1 FROM occupancy JOIN bed ON bed.id = occupancy.bed_id
                                WHERE room_id = ? AND ends_on IS NULL
                                """,
                                id),
                        "Move or check out all residents before archiving this room.");
            }
            require(
                    db.update(
                                    """
                                    UPDATE room SET label = ?, rent_override_paise = ?, exclusive_rent_paise = ?,
                                        archived_at = CASE WHEN ? THEN now() END
                                    WHERE id = ? AND building_id = ? AND capacity = ?
                                    """,
                                    label,
                                    input.rent(),
                                    input.exclusiveRent(),
                                    input.archived(),
                                    id,
                                    input.building(),
                                    input.capacity())
                            == 1,
                    "Room not found or building or capacity changed. Create a new room for a"
                        + " different layout.");
        }
        return id;
    }

    public void availability(long id, boolean enabled) {
        lockPolicy();
        require(
                enabled
                        || !exists(
                                "SELECT 1 FROM occupancy WHERE bed_id = ? AND ends_on IS NULL", id),
                "Occupied beds cannot be disabled.");
        require(
                db.update(
                                """
                                UPDATE bed SET enabled = ? FROM room r JOIN building b ON b.id = r.building_id
                                WHERE bed.id = ? AND bed.room_id = r.id AND r.archived_at IS NULL AND b.archived_at IS NULL
                                """,
                                enabled,
                                id)
                        == 1,
                "Active bed not found.");
    }

    public long resident(Long id, Resident input) {
        lockPolicy();
        String label = name(input.name());
        if (id == null) {
            LocalDate anchor = input.anchor();
            if (input.billingDay() != null) {
                int day = input.billingDay();
                require(day >= 1 && day <= 31, "Choose a billing day from 1 to 31.");
                // Keep the existing date column. Store a real occurrence of the requested day,
                // even when the check-in month is too short (e.g. the 31st in February).
                LocalDate checkIn = input.checkIn() == null ? null : input.checkIn().date();
                var month = java.time.YearMonth.from(checkIn == null ? HousingController.today() : checkIn);
                if (month.lengthOfMonth() < day) month = month.plusMonths(1);
                anchor = month.atDay(day);
            }
            require(anchor != null, "Choose a monthly billing day.");
            long created = db.queryForObject(
                    "INSERT INTO resident (full_name, billing_anchor) VALUES (?, ?) RETURNING id",
                    Long.class,
                    label,
                    anchor);
            if (input.checkIn() != null) move(created, input.checkIn(), Action.CHECK_IN);
            return created;
        }
        if (input.archived()) {
            require(
                    !exists(
                            "SELECT 1 FROM occupancy WHERE resident_id = ? AND ends_on IS NULL",
                            id),
                    "Check out this resident first.");
        }
        require(
                db.update(
                                """
                                UPDATE resident SET full_name = ?, archived_at = CASE WHEN ? THEN now() END
                                WHERE id = ? AND billing_anchor = ?
                                """,
                                label,
                                input.archived(),
                                id,
                                input.anchor())
                        == 1,
                "Resident not found or billing day changed.");
        return id;
    }

    enum Action {
        CHECK_IN,
        TRANSFER,
        CHECKOUT
    }

    public void move(long resident, Move move, Action action) {
        BigDecimal percent = lockPolicy();
        LocalDate date = move.date();
        require(move.payments() == null || action == Action.CHECK_IN,
                "Record payments for an existing stay in Billing.");
        require(
                date != null && !date.isAfter(HousingController.today()) && date.getYear() >= 2000,
                "Use a date from 2000 through today.");
        require(
                !exists("SELECT 1 FROM settlement WHERE resident_id=?", resident),
                "This registration has a checkout. Register a new stay separately.");
        require(
                exists("SELECT 1 FROM resident WHERE id = ? AND archived_at IS NULL", resident),
                "Select an active resident.");
        long previousDeposit = 0;
        if (action != Action.CHECK_IN) {
            var current = db.queryForList(
                    "SELECT starts_on,required_deposit_paise FROM occupancy WHERE id=? AND resident_id=? AND ends_on IS NULL",
                    move.occupancy(), resident);
            require(!current.isEmpty(), "This stay changed. Refresh and try again.");
            LocalDate start = ((java.sql.Date) current.getFirst().get("starts_on")).toLocalDate();
            require(date.isAfter(start), "This stay started on " + start
                    + ". Choose a later date or correct the check-in date first.");
            previousDeposit = (Long) current.getFirst().get("required_deposit_paise");
            require(
                    db.update(
                                    """
                                    UPDATE occupancy SET ends_on = ?
                                    WHERE id = ? AND resident_id = ? AND ends_on IS NULL AND starts_on < ?
                                      AND (bed_id IS DISTINCT FROM ? OR exclusive <> ?)
                                    """,
                                    date,
                                    move.occupancy(),
                                    resident,
                                    date,
                                    move.bed(), move.exclusive())
                            == 1,
                    "Choose another bed or change how the room is shared.");
        }
        if (action == Action.CHECKOUT) {
            require(move.bed() == null, "Checkout cannot assign a bed.");
            ledger.sync();
            return;
        }
        var rates =
                db.queryForList(
                        """
                        SELECT CASE WHEN ? AND r.capacity>1 THEN exclusive_rent_paise
                            ELSE coalesce(rent_override_paise, default_rent_paise) END FROM bed
                        JOIN room r ON r.id = bed.room_id
                        JOIN room_type rt ON rt.building_id = r.building_id AND rt.capacity = r.capacity
                        JOIN building b ON b.id = r.building_id
                        WHERE bed.id = ? AND enabled AND r.archived_at IS NULL AND b.archived_at IS NULL
                        """,
                        Long.class,
                        move.exclusive(),
                        move.bed());
        require(!rates.isEmpty(), "Select an enabled bed in an active room.");
        require(move.rent()!=null || rates.getFirst()!=null,
                "Set a whole-room rent or enter an agreed rent for exclusive occupancy.");
        long rent = move.rent() == null ? rates.getFirst() : amount(move.rent());
        long deposit =
                BigDecimal.valueOf(rent)
                        .multiply(percent)
                        .movePointLeft(2)
                        .setScale(0, RoundingMode.HALF_UP)
                        .longValueExact();
        // Snapshot the total requirement. Ledger posts only the difference, never a second deposit.
        if (action == Action.TRANSFER && move.keepDeposit()) {
            deposit = Math.max(previousDeposit, deposit);
        }
        db.update(
                """
                INSERT INTO occupancy (resident_id, bed_id, starts_on, monthly_rent_paise, required_deposit_paise,exclusive)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                resident,
                move.bed(),
                date,
                rent,
                deposit,move.exclusive());
        if (move.payments() != null) {
            LocalDate anchor = db.queryForObject("SELECT billing_anchor FROM resident WHERE id=?",
                    LocalDate.class, resident);
            move.payments().recordFor(db, resident, date, anchor, rent, deposit);
        }
        ledger.sync();
    }
}
