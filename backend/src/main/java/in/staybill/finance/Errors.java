package in.staybill.finance;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestControllerAdvice
public class Errors {
    @ExceptionHandler({IllegalArgumentException.class, DataIntegrityViolationException.class})
    @ResponseStatus(HttpStatus.CONFLICT)
    Map<String, String> conflict(Exception e) {
        return Map.of(
                "message",
                e instanceof IllegalArgumentException
                        ? e.getMessage()
                        : "Duplicate reference, conflicting stay or overlapping bill. Check the"
                              + " source records.");
    }
}
