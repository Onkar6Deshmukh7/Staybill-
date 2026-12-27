package in.staybill.finance;

import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.view.RedirectView;

// The single-container deployment serves the UI without the local Nginx proxy.
@Profile("render")
@RestController
public class RenderHealth {
    @GetMapping("/api/health")
    public RedirectView readiness() {
        return new RedirectView("/actuator/health/readiness");
    }
}
