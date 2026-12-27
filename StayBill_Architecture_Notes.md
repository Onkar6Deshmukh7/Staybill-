# StayBill architecture

## High-level design

One organization uses one PostgreSQL database. The React client calls the Spring Boot modular monolith over HTTP. Nginx serves the compiled client and forwards the health request on the same origin. Compose provides service discovery, startup ordering and a durable database volume.

## Runtime checks

PostgreSQL must accept TCP connections before Spring starts. Actuator readiness includes the JDBC database check. Liveness stays independent of PostgreSQL so a database interruption can be distinguished from an application failure. The frontend checks readiness on load and on demand. Its own container health check only tests static serving.

## Application boundaries

Spring JDBC keeps SQL and transaction boundaries explicit. Housing owns occupancy and agreed terms. Finance owns derived charges, receipts, corrections and settlements. The housing service invokes the ledger in the same transaction when occupancy changes. No distributed queue or separate payment service is needed.

Access is a Spring MVC interceptor over /api/**. The admin key comes from configuration. Random resident keys are returned once and stored as SHA-256 digests. A resident can only read GET /api/me, with identity supplied by the interceptor. The browser keeps the key in session storage. Sign-out clears it from that tab. Admin revocation invalidates subsequent resident requests. A shared admin key does not provide individual staff attribution. Audit labels identify the role.

## Data model

Flyway versions the PostgreSQL schema. Building and capacity identify a room type and its default rent. Room overrides can replace that default. A composite foreign key and unique numbered slots cap the beds in a room. Occupancy links resident and bed and stores the agreed monthly rent and deposit after any individual discount. The single policy row starts at 50 percent and ₹100 per late day.

Dates use inclusive starts and exclusive ends. A null occupancy end means an ongoing stay. Each resident owns a billing anchor and dated billing cycles independent of transfers. The due date is day seven inclusive. Room electricity bills cover non-overlapping periods.

Money uses integer paise. Ledger entries use positive amounts for charges and negative amounts for payments and credits. Effective date controls when an entry applies. Posting time records when it was written. Payment is a projection of ledger entries with method and reference. One payment currently targets one account. Splitting one receipt across accounts would require an allocation model. The security_deposit view sums the deposit account's signed obligations. Cash collected and refundable amounts must be calculated separately from movement types during settlement.

## Integrity and transaction boundaries

PostgreSQL GiST exclusion constraints use btree_gist to reject overlapping periods for a bed or resident even under concurrent writes. A transfer closes the previous occupancy and inserts its successor in one transaction so a conflict rolls back both changes.

The ledger rejects updates, deletes and truncation through a trigger. Corrections reference an original entry for the same resident and account. Unique request keys, external references and daily penalty keys protect against duplicates. Finance commands persist their UUID and JSON payload in the transaction. An exact replay succeeds without posting again. Reusing the key with changed content fails. Money transfers are external and each payment or refund needs its own reference.

ReconciliationApi uses a JDBC savepoint to apply the proposed change, check constraints and run the same billing calculation used at posting. It restores the original source before persisting a preview. Changing a transfer boundary adjusts both adjacent segments. Temporarily deferred exclusion checks are forced before the plan is computed.

Approval locks the policy and preview rows. It rejects cancelled previews, changed database revisions, changed business dates and mismatching recalculated plans. Approval updates the source and posts the entire difference list atomically. The old source snapshot and financial entries remain available. A repeated approval returns without writing. The organization-wide revision is conservative. Even an unrelated edit can require another preview. A source corrected to add a previously unbilled resident creates a first charge with the review ID. Existing amounts are changed only through linked entries.

The local database user owns the schema. Production will need separate migration and restricted application privileges. The current trigger protects against accidental mutations by ordinary SQL operations.

## Phase 3 implementation

HousingController exposes a repeatable-read GET /api/housing snapshot for the local admin client. Buildings, rooms and residents use POST for creation and PUT by ID for edits including archival. PUT /api/beds/{id} controls availability and PUT /api/policy updates the deposit percentage. POST /api/residents/{id}/check-in, /transfer and /checkout use ISO dates. API amounts are integer paise. React displays rupees.

HousingService takes a row lock on the single billing policy before each write. This serializes short housing edits to prevent a concurrent archive or policy change during assignment. For a single organization it keeps lock ordering simple. Larger deployments would need narrower locks and paginated reads. Ordinary metadata edits currently use the last accepted write.

Transfers and checkouts require the current occupancy ID. A conditional update rejects stale requests and zero-length stays. A transfer inserts the new stay in the same Spring transaction. PostgreSQL rejects competing assignments and the transaction rolls back on failure. Dates are evaluated in Asia/Kolkata. Future moves are excluded. Rent defaults resolve from stay override, then room override, then building rate by capacity. Required deposits round half up to one paise. Changes trigger billing before commit.

Room capacity and building are fixed at creation to preserve historic bed identities. Archive and replace a room for a layout change. Archiving a building hides its rooms and beds until restoration. Occupied resources cannot be disabled or archived. Checkout records the exclusive end date and preserves the resident's billing anchor.

## Billing calculations and API

BillingMath computes monthly boundaries from the original day each month. A day beyond February's length falls on its final day and returns to the original day when possible. Cycle rent is the sum of monthly rates multiplied by respective occupied days, divided by the actual cycle length. Rounding happens once. An open stay projects through cycle end. Transfer differences normally take effect at the next boundary. Checkout brings all amounts into the final balance.

Electricity amounts cover at most one year per room bill. Each occupied day is split equally among actual residents. BigInteger weights use the least common multiple of daily headcounts for exact shares at any supported capacity. Vacant days receive no weight. An entirely vacant period is rejected. Shares use the largest remainder method with resident ID as the tie breaker. A transfer date belongs to the new bed. The ledger saves the room bill period on posting.

## Room capacity and exclusive stays

V5 keeps all prior assignments as individual bed bookings. A PostgreSQL trigger derives the room from the bed and a composite foreign key enforces that mapping. A GiST exclusion constraint checks the room, date range and reserved bed range. Shared stays reserve one bed ID. Exclusive stays reserve the entire ID range inside that room. Only one resident is billed and counted. The physical layout and enabled flags remain unchanged.

The optional room rate for exclusive use is independent of shared rent. A negotiated stay rate takes precedence. Switching modes starts a new stay segment, even on the same bed. The existing ledger computes prorated differences and deposit changes with the original billing anchor. Reconciliation can correct the mode and agreed terms retroactively under the same exclusion constraint.

Ledger builds a deterministic target per resident, rent cycle, deposit movement, electricity bill or penalty day. It compares each target with the original plus all prior adjustments. A zero difference produces no entry. Changes are batched and the original charge key is unique. Full-history calculation is a deliberate small-organization tradeoff. Large backfills can be slow. Routine check-in, transfer, checkout and backdated payment effects post automatically. Editing an existing stay or electricity bill uses the separate review workflow.

The first seven days include the billing day. For partial first months the grace period starts at check-in. Penalties start on day eight for each overdue rent cycle and run through the payment day, stopping before checkout. Operating receipts and credits cover rent oldest first. Deposit receipts are excluded. Policy changes start tomorrow. Corrections to rent or backdated receipts can change historical penalties.

Checkout reverses the deposit requirement. Actual deposit receipts remain credits. Deductions may not exceed collected deposit less previous deductions. A refund reduces net credit. Completion requires zero total, no relevant pending previews and admin confirmation that all external bills are present. Missing bills cannot be inferred from the database. A completed account is frozen and a returning resident needs a separate registration.

| HTTP | Endpoint | Purpose |
|---|---|---|
| GET | /api/me | Identify role and return only the signed-in resident's account |
| POST, DELETE | /api/residents/{id}/access | Issue or revoke a resident key |
| GET | /api/finance | Accounts, bills, policy and preview history |
| GET | /api/finance/{resident} | Statement and checkout status |
| POST | /api/finance | RUN, ELECTRICITY, PAYMENT, CREDIT, POLICY, DEPOSIT_DEDUCTION, REFUND or COMPLETE |
| POST | /api/reconciliations | Preview a STAY or BILL correction |
| POST | /api/reconciliations/{id}/approve | Apply once after revalidation |
| POST | /api/reconciliations/{id}/cancel | Close an unapproved preview |

See tests/finance.mjs for complete request examples. The code uses Spring dependency injection, controller and service separation, transaction boundaries, immutable Java records and an append-only ledger with compensating entries.
