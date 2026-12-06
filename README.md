# Amrutam Healthcare — Backend API

A healthcare appointment management **engineering demonstration** using Node.js, Express, Prisma and PostgreSQL. The React frontend is maintained separately. This is not a certified clinical system or production payment service. Use synthetic data only.

**Status:** stabilization implementation complete for the current milestone; runtime acceptance pending.

## Capabilities

- Patient and doctor registration, bcrypt password hashing, JWT authentication and role authorization.
- Doctor profiles, availability slots and appointment booking.
- Transactional slot claims and cancellation with preserved historical appointments.
- Owner-scoped clinical consultations and prescriptions; closed records are read-only.
- Simulated billing ledger with controlled status transitions; no real money moves.
- Audit events, administrator analytics and Swagger documentation.

## Architecture

```mermaid
flowchart LR
  Client[React client] --> API[Express routes and middleware]
  API --> C[Controllers]
  C --> S[Services]
  S --> R[Repositories]
  S --> T[Transactional operations]
  R --> P[Prisma]
  T --> P
  P --> DB[(PostgreSQL)]
  S --> E[Audit events]
  E --> DB
```

The PostgreSQL migration adds a partial unique index that allows multiple cancelled bookings per slot but only one non-cancelled booking. Clinical and payment mutations coordinate using a parent appointment row lock. The Prisma schema does not describe the partial unique index directly; preserve its SQL migration.

## Local demo setup

Requires Node.js 22.18+ (22.x or 24+), npm, Docker Compose, and OpenSSL. Use a fresh local checkout and a new database volume. Existing installations should back up their database and review migration and credential changes first.

```bash
git clone https://github.com/ashstrc/amrutam-healthcare-backend.git
cd amrutam-healthcare-backend
umask 077
DB_PASSWORD=$(openssl rand -hex 24)
JWT_KEY=$(openssl rand -hex 32)
printf 'PORT=4000\nPOSTGRES_PASSWORD=%s\nJWT_SECRET=%s\nDATABASE_URL=postgresql://postgres:%s@localhost:5432/amrutam_db?schema=public\n' "$DB_PASSWORD" "$JWT_KEY" "$DB_PASSWORD" > .env
unset DB_PASSWORD JWT_KEY
docker compose up -d --build
docker compose logs backend
```

The configuration above is for a fresh checkout only; do not overwrite an existing .env or expect a new POSTGRES_PASSWORD to change an already initialized database role. API documentation: http://localhost:4000/api-docs.

For host-side development, start only the postgres Compose service. Run `npm ci`, `npm exec -- prisma generate`, `npm exec -- prisma migrate deploy`, and `npm run dev`. Prisma reads `DATABASE_URL` from the environment or `.env` for migrations. Client generation runs without a database connection. Docker generates the client at build time and applies migrations before starting the API.

## Verification

```bash
npm ci
npm exec -- prisma generate
npm test
```

There are 11 backend policy test cases and one opt-in PostgreSQL integration case. These counts describe authored tests, not passing results. The frontend has four workflow tests and a combined test/lint/build command.

See [release acceptance](docs/RELEASE-ACCEPTANCE.md) for the isolated database command and manual demonstration.

## Roles and boundaries

| Role | Access |
|---|---|
| Patient | Own appointments, clinical records and ledger |
| Doctor | Own profile, slots and assigned patient workflows |
| Administrator | Operational analytics, audit and authorized billing operations; no general clinical record access |

Public registration does not create administrators. Use a separately provisioned demo administrator. No default administrator password is distributed.

## Limitations

No real payment gateway, clinical validation, healthcare compliance audit, verified doctor identity, production deployment assurance or post-closure amendment workflow. Failed-payment retry and booking-time fee snapshots are future improvements. Audit events are not a durable transactional outbox. Do not expose the demo to real patient traffic.

## Author

Ashmit Kumar — backend and full-stack engineering.
