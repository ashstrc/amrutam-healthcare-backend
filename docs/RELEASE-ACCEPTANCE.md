# Backend release acceptance

Use synthetic accounts and records on a disposable local database. Follow the [README setup](../README.md#local-demo-setup) to run the API and Swagger. Use Node.js 22.18+ on the 22.x line or Node.js 24+, npm, Docker, and OpenSSL.

## Database-free checks

From the backend repository root:

```bash
npm ci
npm exec -- prisma generate
npm exec -- prisma validate
npm test
npm run test:coverage
npm audit
npm audit --omit=dev
```

Client generation and schema validation can run without `DATABASE_URL`. The ordinary test run exercises the 11 authentication, clinical, and payment policy cases. It reports the three PostgreSQL cases as skipped until explicitly enabled. `npm run test:watch` reruns the tests as files change. Native coverage summarizes source files loaded by the run.

Prisma CLI, Client, and the PostgreSQL adapter use the same stable version. Prisma 7 loads its CLI settings from `prisma.config.mjs` and generates the client under `src/generated/prisma`. The npm override is scoped to `@prisma/config@7.10.1` because it pins an affected Effect release. Remove the override when upgrading to a Prisma Config version that includes the fix. [Prisma 7 upgrade guide](https://www.prisma.io/docs/orm/more/upgrade-guides/upgrading-versions/upgrading-to-prisma-7) · [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw)

## Isolated PostgreSQL checks

Run these separately after client generation. The subshell creates its own PostgreSQL 17 container and database, binds a free loopback port, and removes its container on exit. It supplies its own disposable credentials without editing `.env`.

```bash
(
  set -euo pipefail
  test_password=$(openssl rand -hex 24)
  test_container=$(docker run -d --rm -p 127.0.0.1::5432 \
    -e POSTGRES_PASSWORD="$test_password" -e POSTGRES_DB=amrutam_lifecycle_test postgres:17)
  trap 'docker stop "$test_container" >/dev/null' EXIT

  for attempt in {1..30}; do
    if docker exec "$test_container" pg_isready -h 127.0.0.1 -U postgres -d amrutam_lifecycle_test; then
      break
    fi
    sleep 1
  done
  docker exec "$test_container" pg_isready -h 127.0.0.1 -U postgres -d amrutam_lifecycle_test

  test_port=$(docker port "$test_container" 5432/tcp | cut -d: -f2)
  export DATABASE_URL="postgresql://postgres:${test_password}@127.0.0.1:${test_port}/amrutam_lifecycle_test?schema=public"
  npm exec -- prisma migrate deploy
  npm exec -- prisma migrate status
  npm exec -- prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code

  docker exec "$test_container" psql -X -v ON_ERROR_STOP=1 -U postgres -d amrutam_lifecycle_test \
    -c 'SELECT migration_name, checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NULL AS retained FROM "_prisma_migrations" ORDER BY started_at' \
    -c "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'Appointment_slot_active_key'"
  sha256sum prisma/migrations/*/migration.sql

  RUN_DB_INTEGRATION=1 node --test tests/appointment-lifecycle.integration.test.js
)
```

Verify that both migrations are finished and retained, their checksums match the checked-in SQL, and `Appointment_slot_active_key` is unique on `slotId` for rows whose status differs from `CANCELLED`. The Prisma schema diff checks the structures Prisma models. The catalog query checks the partial index separately.

The three integration cases exercise concurrent slot claims, the database's duplicate-booking rejection, cancellation and rebooking with history, clinical owner access and immutability, and simulated-ledger ownership and transitions under concurrent writes. The test runner requires an explicit opt-in and checks that the connected database name ends in `_test` before writing fixtures.

## Synthetic API walkthrough

Start the local stack using the [README](../README.md#local-demo-setup) and open [Swagger](http://localhost:4000/api-docs). Use the generated access tokens in Swagger's **Authorize** dialog. The routes below are relative to `/api/v1`.

1. Register a doctor and two patients with `POST /auth/register`. Use roles `DOCTOR`, `PATIENT`, and `PATIENT`, demo names, distinct emails such as `doctor-demo@example.invalid` and `patient-a-demo@example.invalid`, and synthetic passwords of at least eight characters. Save each `data.accessToken`. `GET /auth/profile` with a token returns the current user without a password.
2. As the doctor, call `POST /doctors/profile` with `{"specialization":"GENERAL_PHYSICIAN","licenseNumber":"DEMO-001","yearsOfExperience":1,"consultationFee":100}`. Save `data.id` as the doctor ID. Call `POST /slots` with ISO 8601 values for `date`, `startTime`, and `endTime`. Choose a start time tomorrow and an end time 30 minutes later. Save `data.id` as the slot ID.
3. As patient A, call `POST /appointments` with `doctorId` and `slotId`. Patient B's attempt to use the same slot should fail, as should patient B's attempt to cancel patient A's booking.
4. As patient A, call `POST /payments` with the first `appointmentId`. The response shows a `PENDING` ledger entry for the doctor's fee. The doctor can use `PATCH /payments/{id}/status` with `{"status":"COMPLETED"}`. Cancellation is blocked while the entry is pending or completed. Change the ledger status to `REFUNDED` and have patient A cancel with `DELETE /appointments/{id}`.
5. As patient B, book the same slot. Verify patient A still sees the cancelled appointment in `GET /appointments/my`. As the doctor, confirm patient B's new appointment with `PATCH /appointments/{id}/status` and `{"status":"CONFIRMED"}`.
6. As the doctor, create a consultation with `POST /consultations` using the new `appointmentId` and a synthetic `diagnosis`. Create a prescription with `POST /prescriptions` using its `consultationId` and synthetic `instructions`. Patient B can read these records by ID. Patient A is denied.
7. End the consultation with `PATCH /consultations/{id}/end`. Verify that `PUT /consultations/{id}` and `PUT /prescriptions/{id}` reject edits, then mark the appointment `COMPLETED` as the doctor.

## Remaining limits

The demo uses simulated ledger entries. Payment collection, settlement, failed-payment retry, and booking-time fee snapshots are outside the current scope. Clinical validation, regulatory compliance, verified doctor identity, production operations, and amendment of closed clinical records are outside this acceptance. Audit delivery is asynchronous and has no durable transactional outbox. Use local synthetic data for all demonstrations.
