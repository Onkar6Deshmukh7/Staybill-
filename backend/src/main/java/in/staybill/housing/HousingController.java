package in.staybill.housing;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class HousingController {
    private final JdbcTemplate db;
    private final HousingService housing;

    HousingController(JdbcTemplate db, HousingService housing) {
        this.db = db;
        this.housing = housing;
    }

    static LocalDate today() {
        return LocalDate.now(ZoneId.of("Asia/Kolkata"));
    }

    @GetMapping("/housing")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> snapshot() {
        return Map.of(
                "today", today(),
                "checkInPayments", true,
                "deposit",
                        db.queryForObject(
                                "SELECT deposit_percent FROM billing_policy", BigDecimal.class),
                "buildings",
                        db.queryForList(
                                """
                                SELECT id, name, archived_at IS NOT NULL AS archived FROM building ORDER BY name
                                """),
                "rates", db.queryForList("SELECT * FROM room_type ORDER BY capacity"),
                "rooms",
                        db.queryForList(
                                """
                                SELECT r.id, building_id, label, capacity, rent_override_paise, exclusive_rent_paise,
                                       coalesce(rent_override_paise, default_rent_paise) AS rent,
                                       archived_at IS NOT NULL AS archived
                                FROM room r JOIN room_type USING (building_id, capacity) ORDER BY label
                                """),
                "beds", db.queryForList("SELECT id, room_id, slot, enabled FROM bed ORDER BY slot"),
                "residents",
                        db.queryForList(
                                """
                                SELECT id, full_name, billing_anchor::text, archived_at IS NOT NULL AS archived,
                                  coalesce((SELECT -sum(amount_paise) FROM ledger_transaction
                                    WHERE resident_id=resident.id AND account='DEPOSIT' AND kind='PAYMENT'),0)
                                    AS deposit_paid
                                FROM resident ORDER BY full_name
                                """),
                "stays",
                        db.queryForList(
                                """
                                SELECT id, resident_id, bed_id, starts_on::text, ends_on::text,
                                       monthly_rent_paise, required_deposit_paise, exclusive
                                FROM occupancy ORDER BY starts_on DESC, id DESC
                                """));
    }

    record Building(String name, Long single, Long doubleRent, Long triple, boolean archived) {}

    record Room(Long building, String label, int capacity, Long rent, Long exclusiveRent, boolean archived) {}

    record Resident(String name, LocalDate anchor, boolean archived, Integer billingDay, Move checkIn) {}

    record Availability(boolean enabled) {}

    record Policy(BigDecimal deposit) {}

    record Move(Long occupancy, Long bed, LocalDate date, Long rent, boolean exclusive, boolean keepDeposit,
                in.staybill.finance.OpeningPayments payments) {}

    @PostMapping("/buildings")
    public long createBuilding(@RequestBody Building input) {
        return housing.building(null, input);
    }

    @PutMapping("/buildings/{id}")
    public long updateBuilding(@PathVariable long id, @RequestBody Building input) {
        return housing.building(id, input);
    }

    @PostMapping("/rooms")
    public long createRoom(@RequestBody Room input) {
        return housing.room(null, input);
    }

    @PutMapping("/rooms/{id}")
    public long updateRoom(@PathVariable long id, @RequestBody Room input) {
        return housing.room(id, input);
    }

    @PostMapping("/residents")
    public long register(@RequestBody Resident input) {
        return housing.resident(null, input);
    }

    @PutMapping("/residents/{id}")
    public long updateResident(@PathVariable long id, @RequestBody Resident input) {
        return housing.resident(id, input);
    }

    @PutMapping("/beds/{id}")
    public void availability(@PathVariable long id, @RequestBody Availability input) {
        housing.availability(id, input.enabled());
    }

    @PutMapping("/policy")
    public void policy(@RequestBody Policy input) {
        housing.policy(input.deposit());
    }

    @PostMapping("/residents/{id}/check-in")
    public void checkIn(@PathVariable long id, @RequestBody Move input) {
        housing.move(id, input, HousingService.Action.CHECK_IN);
    }

    @PostMapping("/residents/{id}/transfer")
    public void transfer(@PathVariable long id, @RequestBody Move input) {
        housing.move(id, input, HousingService.Action.TRANSFER);
    }

    @PostMapping("/residents/{id}/checkout")
    public void checkout(@PathVariable long id, @RequestBody Move input) {
        housing.move(id, input, HousingService.Action.CHECKOUT);
    }

    @ExceptionHandler(ResponseStatusException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    Map<String, String> conflict(ResponseStatusException error) {
        return Map.of("message", error.getReason());
    }

    @ExceptionHandler(org.springframework.dao.DataIntegrityViolationException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    Map<String, String> duplicate() {
        return Map.of("message", "Check for a duplicate payment reference, name, room number or overlapping stay.");
    }
}
