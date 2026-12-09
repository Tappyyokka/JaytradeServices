# Phase S6.1 — Persistent Resale Demo Catalogue

**Status:** Implemented and verified against the isolated database on 2026-12-08.

## Implementation

- Added a deterministic catalogue of 15 published demo listings across five reserved `example.invalid` seller identities. Product descriptions identify the listings as demonstrations. Each listing has a stable price, location, condition, three local images and synthetic create/submit/approve history.
- Added guarded seed and cleanup scripts. Both are read-only by default. Writes require explicit `--apply`, `--normal-local`, development mode and the local resale gate. The scripts verify the exact normal-local connection target, migration state, seller/listing ownership, assets and dependency references before writing. The seed refuses to fabricate an administrator and records approval against an existing eligible administrator. Cleanup refuses changed fixtures, sessions, applications, unrelated listing ownership or other references.
- Added deterministic fixture and integration coverage for catalogue contents, validator compatibility, transactional rollback, identity collisions, repeat seeding, API retrieval, image bytes, cleanup refusal when a seller has session activity, unrelated-row preservation, repeated cleanup and financial reconciliation.
- No schema or migration changes were made. The existing S6 migration remains `20261208140000_resale_listing_foundation`.
- No Marketplace frontend source files were changed. The existing resale page consumes the API catalogue and photo endpoints.

## Image asset limitation

The repository did not contain suitable product photos. The 45 bundled PNGs are original local **synthetic product illustrations**, generated at 640 × 420 and marked “SYNTHETIC DEMO - PRODUCT ILLUSTRATION.” They are not photographs of real products. They satisfy the existing image validator and were served by the local API. Replace them with authorized product photography if photographic realism is required before using this catalogue outside demonstrations.

## Verification performed

The guarded runner verified the configured and connected database as `indipay_registration_phase2`, loopback `::1:5432`, with `indipay_phase2_app` as both current and session role. It verified the existing isolated cleanup guard and the 34-migration state at `20261208140000_resale_listing_foundation`. No migration was applied, and no normal-local or production database was queried or changed.

| Check | Result |
|---|---|
| Unit and guard tests plus isolated PostgreSQL integration test | **15 passed, 0 failed, 0 skipped** |
| Integration data | 5 sellers, 15 published listings, 45 images, 45 moderation events; deterministic repeat seed was a no-op |
| API | All 15 listings returned; prices, location, condition, disabled purchase state and photo count matched; each listing’s image endpoint returned the exact fixture bytes |
| Rollback and cleanup safety | Invalid image write rolled back; identity collision rejected; seller activity blocked cleanup; unrelated draft seller/listing preserved; cleanup was idempotent |
| Financial reconciliation | Before and after snapshots matched: 3 Customer Money accounts, zero balance, zero Customer Money ledger/payment/refund rows; legacy wallet/ledger/order totals unchanged |
| Final isolated fixture check | 0 demo sellers, listings, images or moderation events remain |
| Backend syntax | `node --check` passed for the catalogue, seed, cleanup, unit/integration tests and browser fixture runner |
| Frontend production build | `npm run build` passed (Vite 8.3.5; 2,199 modules) |
| Browser | Existing resale page loaded the isolated API catalogue, showed 15 products, and continued to show them after refresh. The screenshot showed the page in dark mode at a narrow mobile-sized browser window, including listing images and prices. No payment or purchase operation was initiated. |

One pg deprecation warning about `client.query()` while another query is executing appeared in the existing guarded test process. It did not fail the tests or alter reconciliation; it was not suppressed or addressed as part of this feature.

## Normal-local operator commands

These commands are provided for manual use only. They were **not** executed in this work. The first command in each pair is read-only; the second writes only after explicit operator invocation. The scripts abort unless the configured local development target is exactly `indipay` on loopback with role `postgres`, the resale development gate is enabled, the expected migration is current and all fixture/dependency checks pass.

```powershell
Set-Location "C:\Users\LENOVO\jaytradejobs\indipay\JaytradeServices\backend"

# Read-only seed preflight
node scripts/seed-resale-demo.js --normal-local

# Explicitly apply the synthetic seed
node scripts/seed-resale-demo.js --normal-local --apply

# Read-only cleanup preflight
node scripts/cleanup-resale-demo.js --normal-local

# Explicitly remove only the exact unchanged synthetic fixtures
node scripts/cleanup-resale-demo.js --normal-local --apply
```

No migration command is required for S6.1. Review the preflight output before choosing either `--apply` command. The seed requires an existing active `ADMIN` with the explicit `SUPER` or `MARKETPLACE` admin role; it does not create or modify an administrator.

## Remaining limitations

- The artwork is synthetic illustration rather than product photography.
- Browser verification was performed at the available narrow viewport in dark mode. Other exact viewport widths and light mode were not visually exercised. Frontend source was deliberately left unchanged.
- The existing pg deprecation warning remains for separate investigation.

