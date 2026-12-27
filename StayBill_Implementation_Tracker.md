# StayBill implementation tracker

## 2026-12-27 · Exclusive occupancy

Added custom room capacities, optional exclusive pricing, shared and whole-room assignments, same-room mode changes, occupancy history, corrections and database-level overlap protection. Verified seven-person electricity weights, competing bookings, historical conflicts, deposit and rent carry, checkout release and a five-bed browser walkthrough.

## Phase 1 · Complete · 2026-12-25

- Built the Java 25 Spring Boot application with JDBC and Actuator.
- Built the React TypeScript status page with Vite and served it through Nginx.
- Started PostgreSQL 17 with persistent storage and loopback-only host ports.
- Verified all three containers healthy with Docker Compose. In headless Chromium, the page displayed both services as operational and Check again returned HTTP success with status UP through the proxy. Direct Spring readiness also returned UP.

## Phase 2 · Database and domain model · Complete · 2026-12-25

- Added the Flyway V1 PostgreSQL model, including payment and deposit views. The domain is represented in SQL. Java services and business workflows belong to later phases.
- Confirmed migration success and healthy containers after rebuilding. Ran backend/src/test/sql/constraints.sql against PostgreSQL 17. Verified capacity, adjacent stays, bed and resident overlap rejection, due date, ledger immutability on update, resident isolation for adjustments, payment reference uniqueness and daily penalty uniqueness. Verified zero ledger rows after rollback.
- These tests exercise constraints in one session. See Phase 8 for concurrent workflow coverage.

## Phase 3 · Housing management · 2026-12-25

- Implemented local admin overview, building rates, room creation with automatic bed slots, bed availability, resident registration, history, archival and restoration. Added a configurable deposit percentage and per-stay rent override.
- Added transactional check-in, transfer and checkout. Date intervals must be at least one day. Checkout only releases the bed. The financial close remains in Phase 6.
- Verified the browser workflow on the isolated QA stack. API checks covered competing check-ins, occupied bed protection, failed transfer rollback, same-day handover, stale transfer rejection, original billing date, rent and deposit snapshots, checkout and archived room exclusion.
- Login and role restrictions followed in Phase 7.

## Phase 4 · Financial ledger · Implemented

Monthly billing, proration, carry dates, deposit movements, room electricity allocation, payments, credits and statement views. Startup and scheduled billing share the manual posting path.

## Phase 5 · Reconciliation · Implemented

Stay and electricity corrections, affected-resident previews, reason and source snapshots, atomic approval, cancellation, stale checks, idempotent retries and linked differences.

## Phase 6 · Penalties and checkout · Implemented

Daily per-cycle penalties, prospective rate changes, automatic deposit release, manual deductions, external refund records and zero-balance completion with explicit final-bill confirmation.

## Phase 7 · User interfaces · Implemented

Admin and read-only resident access keys, overview totals, statements, resident history, payment filters, room bills, review history and settlement controls.

## Phase 8 · Verification

JUnit exercises short months, proration and allocation. PostgreSQL checks cover integrity constraints. Node integration suites exercise competing check-ins, rollback, transfers, backdated and duplicate payments, credits, policy defaults, penalties, stale previews, concurrent approval, roommate redistribution, access isolation, deposit deduction and checkout closure. Browser smoke tests exercised admin and resident flows. Run commands are in README.md.

## Phase 9 · Deployment prepared, public rollout pending

Docker images and local stack verified. Production Compose, Caddy and installer syntax checked. EC2, DNS, public TLS and remote health verification require a connected AWS account, domain and billable infrastructure authorization. No cloud resources created.

## Phase 10 · Documentation

README, architecture notes, implementation tracker and deployment guide updated. Record remote verification after rollout.

## Backlog

- Allow admins to permanently delete a building only if it has no occupancy or financial history. Keep archiving available for buildings with historical records.
- Let each building specify which room capacities it offers. Require default rents only for those capacities. A building with only two-bed rooms should support shared and exclusive stays without requiring single or triple room rates.

## Resident billing updates

- Added monthly billing days (1st through 31st), explicit check-in and move dates, combined registration and check-in, room search, stay corrections, transfer deposit options and next-bill estimates.

## Optional future work

- Allow changes to a room’s physical capacity after renovation while preserving past stays and billing history. Outside the current project scope.
