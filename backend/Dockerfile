FROM maven:3.9.11-eclipse-temurin-25 AS build
WORKDIR /build
COPY pom.xml .
COPY src src
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp package

FROM eclipse-temurin:25-jre-alpine
WORKDIR /app
COPY --from=build /build/target/staybill.jar app.jar
USER 10001
ENTRYPOINT ["java", "-jar", "app.jar"]
