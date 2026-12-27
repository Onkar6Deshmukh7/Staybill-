# StayBill

Local development for a single PG organization's billing and reconciliation system.

For a temporary portfolio site, see [Render and Neon deployment](deploy/Render.md).

## Run with Docker Compose

Start Docker Desktop or Docker Engine with modern Compose. Use Node 22 to generate a private admin key on first setup. From this directory run

```sh
node setup.mjs
docker compose up --build -d --wait
docker compose ps
```

Open [StayBill](http://localhost:5180) and paste the value of ADMIN_KEY from the local .env file. To copy it privately from PowerShell, run

```powershell
((Get-Content .env | Select-String '^ADMIN_KEY=').Line -split '=',2)[1] | Set-Clipboard
```

## Review walkthrough

1. Select **Add building** and set three monthly rates per resident. Under **Rooms & beds**, add a double and a single room.
2. Register two residents under **Residents**. Choose **Check in now and assign a room**, enter the actual check-in date and assign different beds. Monthly billing defaults to the check-in day. Days 29–31 use the last day of shorter months and resume on the selected day afterward. Dates follow India time.
3. Select **View bills & payments**. Record a payment for rent and charges, then a separate receipt for the deposit. Use distinct external references. The app never transfers funds. A backdated payment can reverse penalties through linked adjustments.
4. Transfer one resident to the single room five days ago. A transfer or checkout must be after the current stay began and no later than today. Inspect current and next-cycle balances.
5. Under **Electricity**, record a room bill from the first check-in up to today (end excluded). Review both ledgers.
6. Under **Reconciliation**, change the transfer date or bill amount. Compare the preview with each ledger before approval. Approve once, then inspect the linked adjustments. Cancel stale previews and recalculate them.
7. Use **Billing → Resident access** to generate a resident key. Copy it immediately and use a private browser window to view that person's statement. Issuing a replacement key revokes the previous one.
8. Check out a resident. In Billing, review deposit release and any deductions. Enter outstanding power bills before completion. Record an external payment or refund for the net amount and confirm no pending items. Completed accounts are frozen. Register a return visit separately.

Use **Change room or sharing** for a move. The move date counts toward the new room. The next bill shows the rent difference and any deposit adjustment. For a cheaper room, keep the existing deposit (default) or apply the surplus to the next bill. Any unpaid part of a reduction lowers the deposit due. A higher requirement only adds the difference. Record actual receipts separately using the original payment dates.

Use **Correct stay** to fix a recorded check-in or revise the deposit. Preview the changes before approval. The forecast assumes no further transactions or changes before the next billing day.

Use **Settings** to edit the deposit percentage or daily penalty and check service health. Billing runs at startup and daily at 00:05 India time. **Run billing** catches up manually. The following endpoints should return an UP status.

- [Readiness through Nginx](http://localhost:5180/api/health)
- [Spring readiness including PostgreSQL](http://localhost:8085/actuator/health/readiness)
- [Spring liveness](http://localhost:8085/actuator/health/liveness)

Use `docker compose logs backend` for startup errors. Stop with `docker compose down`. The named PostgreSQL volume persists across restarts.

## Exclusive occupancy

Under **Rooms & beds**, set the physical bed count and optional whole-room rent. For four or more beds, choose Custom and set the per-person rent. Single-bed rooms use the ordinary one-bed rate.

During check-in choose **Exclusive** to reserve an entire multi-bed room. If no exclusive price is configured, enter the agreed monthly rent. To switch modes later, use **Residents → Transfer / change occupancy**, select the same room and choose an effective date after the current segment began. Other occupants must leave by that date. A transfer or checkout releases the reservation and preserves manually disabled beds.

## Configuration

All published ports bind to loopback. Configure custom ports in .env. PostgreSQL initializes its password only when creating a new data directory. Never commit .env or share the admin key. Change ADMIN_KEY to a fresh random 32-byte hex value and recreate the backend to rotate it. Use [the EC2 guide](deploy/README.md) for the separate deployment configuration.

## Database verification

Spring runs Flyway at startup. Add numbered migrations under backend/src/main/resources/db/migration for future changes. Run the following in PowerShell against the local development stack. The script stops on unexpected errors and rolls back test records. Identity sequences advance.

```powershell
Get-Content -Raw backend/src/test/sql/constraints.sql | docker compose exec -T db psql -U staybill -d staybill
```

Expected output is BEGIN, DO, ROLLBACK. See [architecture notes](StayBill_Architecture_Notes.md) and [implementation tracker](StayBill_Implementation_Tracker.md).

## Optional development outside Docker

With Docker running the backend, use Node 22.17 or later in the 22 series and run `npm ci` then `npm run dev` in frontend. Vite proxies /api to port 8085 by default.

To run Spring locally, run `docker compose up -d --wait db`. Export ADMIN_KEY into your shell and optionally DB_URL and POSTGRES_PASSWORD. With JDK 25 and Maven 3.9, run `mvn spring-boot:run` in backend. Set `$env:API_TARGET='http://127.0.0.1:8080'` before starting Vite in PowerShell.

## Housing and financial API checks

Run this in a separate PowerShell session from the project root. The test creates records on the QA stack. Its database is separate from the default workspace.

```powershell
$env:WEB_PORT='15180'
$env:API_PORT='18085'
$env:DB_PORT='15440'
docker compose -p staybill-qa up -d --build --wait
node tests/finance.mjs
node tests/exclusive.mjs
node tests/housing.mjs
node tests/move.mjs
docker compose -p staybill-qa down
```
