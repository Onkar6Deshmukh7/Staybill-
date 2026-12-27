package in.staybill.finance;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.*;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Map;

@RestController
public class Access implements HandlerInterceptor, WebMvcConfigurer {
    private final JdbcTemplate db;
    private final byte[] admin;

    Access(JdbcTemplate db, @Value("${ADMIN_KEY}") String key) {
        if (key.length() < 32)
            throw new IllegalArgumentException(
                    "Provide a random ADMIN_KEY of at least 32 characters");
        this.db = db;
        admin = key.getBytes(StandardCharsets.UTF_8);
    }

    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/**");
    }

    private static String digest(String value) {
        try {
            return HexFormat.of()
                    .formatHex(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) {
        res.setHeader("Cache-Control", "no-store");
        String header = req.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            String token = header.substring(7);
            if (MessageDigest.isEqual(admin, token.getBytes(StandardCharsets.UTF_8))) return true;
            var ids =
                    db.queryForList(
                            "SELECT id FROM resident WHERE access_digest = ?",
                            Long.class,
                            digest(token));
            if (!ids.isEmpty()) {
                // Allow only the read-only self endpoint for resident keys.
                if (req.getMethod().equals("GET")
                        && req.getRequestURI().equals("/api/me")
                        && handler instanceof org.springframework.web.method.HandlerMethod method
                        && method.getMethod().getName().equals("self")) {
                    req.setAttribute("resident", ids.getFirst());
                    return true;
                }
                res.setStatus(403);
                return false;
            }
        }
        res.setStatus(401);
        return false;
    }

    @PostMapping("/api/residents/{id}/access")
    public Map<String, String> issue(@PathVariable long id) {
        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        String key = HexFormat.of().formatHex(random);
        if (db.update("UPDATE resident SET access_digest=? WHERE id=?", digest(key), id) != 1)
            throw new IllegalArgumentException("Unknown resident.");
        return Map.of("key", key);
    }

    @DeleteMapping("/api/residents/{id}/access")
    public void revoke(@PathVariable long id) {
        db.update("UPDATE resident SET access_digest=NULL WHERE id=?", id);
    }
}
