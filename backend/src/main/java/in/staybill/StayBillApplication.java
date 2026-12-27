package in.staybill;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
@org.springframework.scheduling.annotation.EnableScheduling
public class StayBillApplication {
    public static void main(String[] args) {
        SpringApplication.run(StayBillApplication.class, args);
    }
}
