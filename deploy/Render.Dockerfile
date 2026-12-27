FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/index.html frontend/tsconfig.json frontend/vite.config.ts ./
COPY frontend/src src
RUN VITE_SHOW_SAMPLE=true npm run build

FROM maven:3.9.11-eclipse-temurin-25 AS build
WORKDIR /build
COPY backend/pom.xml .
COPY backend/src src
COPY --from=ui /ui/dist src/main/resources/static/
RUN mvn -B -ntp package

FROM eclipse-temurin:25-jre-alpine
WORKDIR /app
COPY --from=build /build/target/staybill.jar app.jar
ENV SPRING_PROFILES_ACTIVE=render
USER 10001
EXPOSE 10000
ENTRYPOINT ["java","-Xmx240m","-XX:+UseSerialGC","-jar","app.jar"]
