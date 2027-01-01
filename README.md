# Food Expiry Tracker

Food Expiry Tracker is an offline-first pantry PWA backed by AWS DynamoDB and a daily Slack digest. The browser app is the primary user interface: it stores a household pantry in IndexedDB, can be installed on Android or iPhone, and continues to work without a network connection. When sync is configured, it sends local changes to AWS and receives changes from every connected device.

## Features

- Add, edit, remove, restore, search, filter, and sort pantry items.
- Mark one unit as used or remove an item entirely.
- Track expired items, items expiring within seven days, and items expiring within a configurable in-app window.
- View dashboard totals for quantities and calories by category and a rolling eight-week expiry timeline.
- Import or export pantry data as CSV, including the stable item ID and audit timestamps.
- Store data locally in IndexedDB so the app is usable offline.
- Install as a PWA on Android or iOS.
- Request persistent browser storage and show an update prompt when a new service-worker version is ready.
- Synchronize changes across devices through one shared DynamoDB dataset.
- Detect same-name/category/expiration duplicates and offer quantity merging.
- Scan EAN-13, EAN-8, UPC-A, and UPC-E barcodes with camera, photo, or manual fallback.
- Scan nutrition label photos with in-browser OCR and prefill registered nutrient values for review.
- Resolve barcode nutrition through USDA FoodData Central and Open Food Facts.
- Store per-serving nutrition on pantry items and report macro/micronutrient inventory totals.
- Edit nutrition manually, track incomplete/pending items, and reuse corrected products across devices.
- Track named household profiles, nutrient goals, daily food logs, and 7/30-day nutrition history.
- Track daily water and creatine intake in a Base section with per-profile targets and quick logging.
- Keep a household-wide catalog of pantry foods with nutrition independently of pantry quantities.
- Create household-wide recipes from catalog foods and log recipe servings in one step.
- Browse recipes on a dedicated Recipes tab with search, cuisine/type filters, sorting, and a detail page showing ingredients, instructions, and per-serving nutrition.
- Write recipe instructions with bold, italic, bulleted and numbered lists in a safe markdown subset.
- Plan meals on a household-wide week view (Breakfast, Lunch, Dinner, Snack) with recipes, catalog foods, or notes, and log planned items in one step.
- Export and import nutrition profiles, catalog foods, recipes, log entries, and meal plan entries as a JSON backup.
- Post an 08:00 America/New_York Slack digest of items in their effective notification window.
- Keep the legacy unauthenticated CSV upload Function URL as an alternative server-side write path.

## Architecture

```text
PWA / browser
  - IndexedDB is the source of truth while offline
  - local state changes are marked syncPending
  - Settings stores sync/lookup endpoints, shared secret, and sync cursor in localStorage
  - Barcode resolution uses existing items, a local products cache, then the Lookup Lambda
        |
        | POST /lookup, x-api-key header
        v
Lookup Lambda
  - queries USDA FoodData Central and Open Food Facts in parallel
  - returns one normalized NutritionData candidate
        |
        | POST /sync, x-api-key header
        v
AWS Lambda Function URL
  - validates and merges item changes
  - uses updatedAt for last-write-wins behavior
        |
        v
DynamoDB table FoodItemsV2
  - stable UUID item ID as partition key
  - ExpirationIndex GSI for Slack expiration queries
  - deletion tombstones and 90-day TTL cleanup
NutritionDataV1
  - PROFILE/<profileId>, FOOD/<foodId>, and LOG#<profileId>/<date>#<entryId> records
  - ByUpdated GSI supports incremental nutrition sync

EventBridge Scheduler -> Notify Lambda -> SSM Slack webhook -> Slack digest
CSV Function URL -> Upload Lambda -> DynamoDB
```

The deployed static PWA is built from `apps/web` and hosted on GitHub Pages. AWS resources are provisioned by `template.yaml` with AWS SAM.

## Repository layout

```text
packages/core/src/
  types.ts             Food item, repository, CSV, sync, and response types
  items.ts             Stable-ID creation and natural-key rules
  dates.ts             ISO date and America/New_York date helpers
  barcode.ts           GS1 check digits, canonicalization, and GTIN variants
  nutrients.ts         Ordered nutrient registry and source nutrient maps
  nutrition.ts         Whole-item totals, nutrition state, coverage, and pantry totals
  category-map.ts      Source category text to app-category mapping
  nutrition-normalize.ts USDA and Open Food Facts response normalizers
  nutrition-validation.ts Nutrition object validation
  csv.ts               CSV parsing, validation, and export
  summary.ts           Expiration buckets and active-item summaries
  notification.ts      Effective per-item notification-window filter
  digest.ts            Slack payload formatting and pagination
  sync-validation.ts   Sync request validation

apps/web/
  src/main.ts          PWA UI, interactions, local state, and sync orchestration
  src/repository.ts    IndexedDB v6 schema, pantry CRUD, nutrition stores, and migration
  src/resolver.ts      Existing-item/cache/Lambda barcode resolution
  src/scanner.ts       Lazy native/ZXing camera, photo, and manual scanner
  src/nutrition-ocr.ts Lazy Tesseract.js OCR and nutrition-label value parsing
  src/nutrition-ui.ts  Nutrition cards, detail labels, and editor UI
  src/styles.css       Application styles
  public/              Manifest and install icon
  vite.config.ts       GitHub Pages base path and generated offline service worker

services/aws/src/
  upload/handler.ts    Auth-free text/csv upload Function URL
  sync/handler.ts      Shared-secret sync Function URL
  lookup/handler.ts    USDA/OFF barcode Lookup Function URL
  notify/handler.ts    Daily Slack digest
  shared/db.ts         DynamoDB writes, expiration queries, and sync metadata
  shared/config.ts     Slack webhook SSM lookup
  shared/sync-auth.ts  Sync secret SSM lookup

tests/                 Vitest unit tests
template.yaml          DynamoDB, Lambda, scheduler, IAM, logs, CORS, and outputs
.github/workflows/     GitHub Pages build and deployment
samples/items.csv      Example CSV import
SPEC.md                Historical v1 specification
TRANSITION.md          Historical v1-to-v2 implementation plan
```

`SPEC.md` describes the original CSV-only AWS design and is no longer the authoritative implementation specification. `TRANSITION.md` records the v1-to-v2 decisions and is mostly a historical plan. This README, `template.yaml`, and the source files describe the current system.

## Local development

### Requirements

- Node.js 22 or newer
- npm (the repository uses npm workspaces)
- AWS SAM CLI and AWS credentials only for SAM build/deploy operations
- AWS CLI/SSM access only when configuring the Slack and sync secrets

### Install and run

```sh
npm ci
npm run dev
```

The PWA runs at:

```text
http://localhost:5173/food-expiry-tracker/
```

The PWA can be fully exercised without AWS credentials. Data remains local to the browser profile and origin. Each browser/device has independent IndexedDB until sync settings are configured.

### Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Run the Vite PWA at the project base path |
| `npm test` | Run all Vitest tests once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run build` | Build both the SAM stack and PWA |
| `npm run build:aws` | Run `sam build` only |
| `npm run build:web` | Build only `apps/web/dist` |
| `npm run deploy` | Run `sam deploy` |

The AWS and PWA package manifests are private npm workspaces:

- `@food-expiry/core`
- `@food-expiry/aws`
- `@food-expiry/web`

TypeScript is strict and targets ES2022 with NodeNext module resolution.

## PWA behavior

The app uses IndexedDB database `food-expiry`, database version 6. It stores pantry `items` and `products` plus nutrition `profiles`, `foods`, `recipes`, `logEntries`, and `planEntries`. The `items` natural-key index is `(trimmed lower-case name) | (lower-case category) | expirationDate`; it is used to detect duplicates and imports. The `barcode` index is non-unique and supports existing-item and barcode-duplicate resolution. The `products` store is keyed by canonical barcode and caches names/category hints/nutrition locally. Nutrition profiles, recipes, and log entries use UUID IDs; catalog foods use deterministic barcode or name/category IDs.

Local writes:

- Add/edit/quantity changes set `syncPending: true`.
- Delete uses a tombstone record (`deletedAt`) instead of immediately removing the row.
- Restore removes the deletion tombstone and marks the row pending.
- The client retries sync automatically after local changes are scheduled, when the app becomes online, on window focus, and when the document becomes visible.
- Sync sends at most 100 pending changes per request. Additional batches remain pending for another pass.

Scanner behavior:

- Native `BarcodeDetector` is used on supporting browsers, primarily Android Chrome.
- A pure-JS ZXing fallback is bundled in a lazy chunk for iPhone Safari and unsupported browsers.
- Camera tracking, torch controls, manual digits, and photo decoding are available.
- A barcode is accepted only after two identical, check-digit-valid reads within one second.
- Offline scans may save `barcode` with `nutritionPending: true`; pending items retry lookup when online, on focus, or on visibility changes.
- Nutrition-label photos are OCR-processed in the browser by Tesseract.js and mapped to the nutrient registry. The extracted serving details and values open in the editable nutrition form; review them before saving because OCR can misread labels.
- The OCR engine and English language data load on first use. The image is processed locally and is not sent to AWS; first-time OCR setup requires downloading the OCR assets.

Production service-worker behavior:

- Vite generates `sw.js` during `npm run build:web`.
- The generated worker precaches the app shell and production assets.
- Navigations fall back to `index.html` from the cache when offline.
- Same-origin asset responses may be cached after fetch.
- A waiting update is announced in the UI; **Restart to update** asks the worker to activate and reload.

Browser persistence is not guaranteed. The Settings screen can request `navigator.storage.persist()`, but site-data deletion or browser eviction can still remove IndexedDB state. Export a CSV backup for important local-only data.

## Nutrition storage and sync

Nutrition tracking uses the separate `NutritionDataV1` DynamoDB table and the `/nutrition-sync` route on the existing sync Lambda. Profiles, catalog foods, and recipes (`RECIPE/<recipeId>`) are household-wide; log entries are scoped by profile and sync cursor. Concurrent edits to one recipe on two devices use last-write-wins on `updatedAt`, keeping the later edit for the whole recipe. Local writes remain in IndexedDB and are queued with `syncPending` until nutrition sync succeeds.

Recipes may carry `cuisine` (American, Italian, Asian, Mexican, Mediterranean, or Misc; missing values read as Misc), an optional `type` (Breakfast, Entree, Side, Snack, Dessert, or Drink), and `instructions` written in a limited markdown subset (bold, italic, bulleted and numbered lists; rendered as DOM nodes, never HTML). Instructions are limited to 8,000 characters and 12,000 UTF-8 bytes, and a serialized recipe record may be up to 16 KB. Legacy recipes without the new fields remain valid and are only rewritten when edited. The JSON nutrition backup includes the new fields and validates them on import.

Deploy order matters for recipe fields: deploy the AWS stack (backend validation) before releasing the web app. An older client that saves a recipe without `cuisine`, `type`, or `instructions` overwrites the whole record and drops those fields for that recipe, so keep the rollout window short.

Meal plan entries (`PLAN/<date>#<planEntryId>`) are household-wide records synced through the same `/nutrition-sync` route with their own `planEntries` cursor; each entry is one of a recipe, a catalog food, or a free-text note per day and slot, last-write-wins on `updatedAt`. Plan entries are at most 4 KB, use the same 90-day tombstone TTL, and may carry an `expiresAt` based on the planned date when `PLAN_RETENTION_MONTHS` is set above `0` (default disabled, matching `LOG_RETENTION_MONTHS`). The first pull on a new device pages through history 200 records at a time. The IndexedDB schema is version 6 with a `planEntries` store, and the JSON backup includes plan entries.

Log history is retained indefinitely by default. The server constant `LOG_RETENTION_MONTHS` defaults to `0`; set it above `0` to expire old log records through DynamoDB TTL. At 10 entries per day across 4 profiles, about a year of history is roughly 9 MB, so the retention setting is optional rather than a free-tier necessity.

Provisioned DynamoDB capacity is allocated across the existing pantry tables and nutrition table as documented in `template.yaml`: 22 RCU and 20 WCU total. Capacity changes should be deployed carefully because DynamoDB applies daily provisioned-capacity decrease limits.

## CSV format

The app accepts UTF-8 CSV with a BOM and flexible header order. Header names are trimmed.

Required columns:

- `name`
- `category`
- `expiration_date`
- `calories`

Optional columns:

- `quantity`, integer greater than or equal to 1; defaults to `1`
- `notify_window`, positive integer number of days
- `id`, UUID
- `created_at`, valid timestamp
- `updated_at`, valid timestamp

Valid categories, in display order, are:

```text
Drink, Fruit, Grain, Meal, Meat/Beans, Medicine, Nuts/Seeds, Snack, Veggie, Vitamin, Misc
```

Rules:

- Names are non-empty and limited to 120 characters.
- `expiration_date` must be a real ISO `YYYY-MM-DD` calendar date.
- `calories` must be a non-negative integer.
- Quantity must be a positive integer.
- Duplicate natural keys are collapsed to the last row in the file.
- An invalid row rejects the entire import; the UI reports the exact line and reason.
- CSV export excludes deleted/tombstoned items and writes every field in quoted CSV format.

Example:

```csv
name,category,expiration_date,calories,quantity,notify_window
Whole Milk,Meal,2026-11-10,150,2,14
Chicken Breast,Meat/Beans,2026-11-05,220,1,
```

See [samples/items.csv](./samples/items.csv).

## Sync protocol

The PWA and sync Lambda exchange JSON at the Lambda Function URL:

```json
{
  "cursor": "2026-11-02T10:00:00.000Z",
  "changes": [
    {
      "id": "90bf5a93-dda6-5a7f-9f64-b4eb014513c1",
      "name": "Milk",
      "category": "Meal",
      "expirationDate": "2026-11-10",
      "calories": 120,
      "quantity": 1,
      "createdAt": "2026-11-01T10:00:00.000Z",
      "updatedAt": "2026-11-02T10:00:00.000Z",
      "barcode": "0036000291452",
      "nutritionPending": false,
      "nutrition": {
        "v": 1,
        "source": "off",
        "sourceId": "0036000291452",
        "fetchedAt": "2026-11-02T10:00:00.000Z",
        "serving": { "amount": 30, "unit": "g" },
        "servingsPerContainer": 2,
        "perServing": { "calories": 200, "protein": 5 }
      }
    }
  ]
}
```

The cursor is optional and valid timestamps are accepted. A batch can contain at most 100 changes.

Server behavior:

- Requires the `x-api-key` header to match `/food-expiry/sync-api-key` in SSM Parameter Store.
- Uses constant-time secret comparison.
- Rejects malformed requests with `400`.
- Uses `updatedAt` for last-write-wins item updates.
- Returns accepted/changed items and a scan-derived cursor.
- Uses `serverUpdatedAt` for change tracking and the Slack "data last updated" timestamp.
- Records deleted items as tombstones and sets a DynamoDB TTL 90 days after deletion.
- Scans DynamoDB for items changed since the cursor plus a two-minute overlap.
- Updates the `__METADATA__` DynamoDB record instead of modifying item data for sync metadata.

Duplicate handling happens in the PWA: if a remote item matches an existing local natural key under a different UUID, it asks whether to merge quantities. User confirmation can merge the local item and tombstone the remote UUID.

Local sync settings are stored separately on every device:

- Sync endpoint base URL
- Barcode lookup endpoint base URL
- Shared secret
- Local sync cursor
- Last successful sync time
- Default in-app alert window

The secret is stored in browser `localStorage`; it is not a user login and provides only a single shared pantry credential.

## Barcode lookup protocol

The PWA POSTs one canonical barcode to the Lookup Lambda:

```json
{ "barcode": "0036000291452" }
```

The Lambda validates the barcode, queries USDA and Open Food Facts in parallel with 6-second source timeouts, normalizes one record, and returns `found`, `not_found`, or a retryable `error`. Found candidates include name/category hints and compact per-serving `NutritionData`. Missing nutrients remain omitted, so unknown values never become zero.

Lookup order is existing non-deleted item with the same barcode, local `products` cache, then the Lambda. Corrections written to an existing item are also written to the local products cache for that barcode. Pending lookups are retried on the app's online/focus/visibility triggers.

## USDA food search

The nutrition-side Add food and Edit food forms include a **Search USDA** button that queries the same Lookup Lambda:

- `POST /usda/search` with `{ "query": string, "page": integer }` searches USDA FoodData Central Foundation and SR Legacy datasets (25 results per page, Foundation ranked first).
- `POST /usda/food` with `{ "fdcId": integer }` returns per-100 g nutrient values plus cleaned household portions.

Both routes use the same `x-api-key` shared secret, CORS settings, cached secrets, and USDA API key as the barcode route. Upstream calls abort after 8 seconds; HTTP 429 and 5xx responses return `{ "status": "error", "retryable": true, "reason": "rate_limited" | "upstream" | "timeout" }`. Search queries are never logged — only action, counts, status, and timing. The USDA free key defaults to roughly 1,000 requests per hour, so searches run on submit (never per keystroke) and the client caches results in memory for the session.

Selected foods become catalog entries with a random UUID `id` and the USDA record id stored as `nutrition.sourceId` (plus `nutrition.dataType`). Duplicate USDA records are detected by `sourceId`, not by name, so foods without barcodes never share a computed identity.

## AWS backend

### Resources

The SAM template provisions:

- `FoodItemsV2` DynamoDB table with a UUID `id` partition key.
- `ExpirationIndex` GSI on `expirationPk` and `expirationSk`.
- `expiresAt` TTL for deleted records.
- `UploadFunction`: unauthenticated `text/csv` upload endpoint.
- `SyncFunction`: authenticated shared-secret POST endpoint.
- `LookupFunction`: shared-secret barcode lookup endpoint using the account's unreserved concurrency pool.
- `NotifyFunction`: scheduled Slack digest.
- `DailyNotificationSchedule`: 08:00 America/New_York daily, using EventBridge Scheduler.
- Separate 14-day CloudWatch log groups for each Lambda.
- The `SyncEndpoint`, `LookupEndpoint`, and `UploadEndpoint` CloudFormation outputs.

The table and GSI use 12 RCU and 5 WCU each (24 RCU / 10 WCU combined), with `FoodItemsV2` retained when the CloudFormation stack is deleted. `UpdateReplacePolicy: Delete` makes replacement of an old table safe while this repository's transition data is not needed.

`ExpirationIndex` currently uses `ALL` projection because the deployed GSI cannot change projection properties in place. This means barcode and embedded nutrition are projected into the GSI and increase GSI storage/write usage. DynamoDB will not accept an in-place projection change; changing it would require a separately named GSI or a planned table replacement. A 50-item full sync with roughly 1-2 KB nutrition objects per item is approximately 100 table WCUs plus 50 projected GSI WCUs. This is a payload check, not an instruction to raise the existing 5 WCU per resource.

The sync Function URL allows CORS only from:

- `https://bfluharty.github.io`
- `http://localhost:5173`
- `http://127.0.0.1:5173`

Allowed methods are `POST`; allowed headers are `content-type` and `x-api-key`.

### Required SSM parameters

Create the Slack webhook parameter:

```sh
aws ssm put-parameter \
  --name /food-expiry/slack-webhook-url \
  --type SecureString \
  --value "https://hooks.slack.com/services/..." \
  --overwrite
```

Create the sync secret parameter:

```sh
aws ssm put-parameter \
  --name /food-expiry/sync-api-key \
  --type SecureString \
  --value "a-long-random-secret" \
  --overwrite
```

Create the USDA FoodData Central API key parameter:

```sh
aws ssm put-parameter \
  --name /food-expiry/usda-api-key \
  --type SecureString \
  --value "<key from api.data.gov>" \
  --overwrite
```

Do not use `DEMO_KEY` in production. The USDA free key defaults to roughly 1,000 requests per hour; the Lookup Lambda handles HTTP 429 responses as source errors.

Use the sync secret in the PWA Settings page on every device. The Slack parameter must exist before the scheduled NotifyFunction runs. The sync and USDA parameters are cached in their Lambda execution environments.

The server-side Slack notification window is currently fixed at 30 days in `services/aws/src/config.ts`; the PWA also defaults to 30 days but stores a device-specific override in `localStorage`. `SPEC.md` mentions an old notification-window SSM parameter, but the current implementation does not read that parameter.

### Build and deploy AWS

From the repository root:

```sh
npm ci
npm run build:aws
npm run deploy
```

`samconfig.toml` deploys to the `us-east-1` region under stack name `food-expiry-tracker`, resolves an S3 deployment bucket, and enables IAM capabilities. `sam deploy` can prompt for confirmation unless the CloudFormation changeset is approved.

After deployment:

1. Create or verify the Slack, sync, and USDA SSM parameters.
2. Copy `SyncEndpoint` and `LookupEndpoint` from the CloudFormation outputs.
3. Open Settings in the PWA.
4. Enter the sync endpoint, lookup endpoint, and exact shared sync secret.
5. Save settings, then choose **Sync now**.

The sync Lambda writes to the `/aws/lambda/food-expiry-sync` CloudWatch log group. Invalid sync requests are logged with the validation reason, without logging food records. To view them, open CloudWatch Logs, choose **Log groups**, then select `/aws/lambda/food-expiry-sync`. The SAM-generated function role includes Lambda basic logging permissions; if you configure a custom role, grant `logs:CreateLogGroup`, `logs:CreateLogStream`, and `logs:PutLogEvents` for the log group.

To publish a sync-validation change, run `npm run build:aws` followed by `npm run deploy` and approve the CloudFormation changeset. Note that `sam build` caches installed dependencies under `.aws-sam/deps`; after changing `packages/core` (which the Lambda bundles from source), delete `.aws-sam` and rebuild or the deployed bundle will keep the stale copy. To publish the updated UI, push to `master` and wait for the **Deploy pantry PWA** workflow. The app uses a service worker, so accept **Restart to update** when it appears or reload the app after deployment.

To see stack outputs manually:

```sh
aws cloudformation describe-stacks \
  --stack-name food-expiry-tracker \
  --region us-east-1 \
  --query "Stacks[0].Outputs"
```

### CSV upload endpoint

The upload endpoint remains unauthenticated and accepts `text/csv` bodies:

```sh
curl -X POST \
  -H "content-type: text/csv" \
  --data-binary "@samples/items.csv" \
  "UPLOAD_ENDPOINT"
```

The handler:

- Rejects a non-`text/csv` content type with `415`.
- Rejects the entire file with `400` if validation reports any row error.
- Generates a deterministic UUIDv5-style ID from the lower-case natural key for stable re-uploads.
- Uses `BatchWriteItem` in chunks of 25 with retries for unprocessed items.
- Updates the server data timestamp used by Slack digests.

Treat the URL as write access to the shared AWS table; it does not require the sync secret.

## Slack digest

The NotifyFunction runs daily at 08:00 Eastern, including DST-aware handling through the `America/New_York` scheduler timezone and core date helper.

It:

1. Reads `/food-expiry/slack-webhook-url`.
2. Queries `ExpirationIndex` from today through `9999-12-31`.
3. Excludes tombstoned items in DynamoDB.
4. Applies the item-level `notifyWindow` override or the 30-day server default.
5. Excludes already-expired items and orders output by expiration date.
6. Adds a Slack user mention (`<@U0CE1LDJY6R>`), including on empty digests.
7. Includes the last server data update timestamp.
8. Splits large messages into Slack payloads while keeping date sections together and omitting repeat mentions.

Digest failures are thrown for Lambda/CloudWatch visibility.

## GitHub Pages deployment

The workflow `.github/workflows/pages.yml`:

- Runs on pushes to `master` and manual workflow dispatch.
- Uses Node.js 22 and `npm ci`.
- Builds `apps/web/dist`.
- Uploads the dist directory and deploys it with GitHub Pages Actions.

Repository Pages settings must use **GitHub Actions** as the Pages build source. The Vite base is fixed to `/food-expiry-tracker/`, so renaming or moving the GitHub Pages site requires changing `apps/web/vite.config.ts` and the sync CORS origin if needed.

## Testing

Vitest currently covers:

- CSV validation and all-or-nothing import behavior
- Natural-key normalization and duplicate collapse
- CSV export/import round trips
- Per-item notification windows
- Sync request validation and batch limits
- ISO date validation and date math
- Slack digest grouping, empty states, and payload splitting
- Barcode check digits, canonicalization, GTIN variants, and leading-zero matching
- Nutrition-label OCR parsing, registry coverage, serving-size extraction, and unit conversion
- Nutrient registry values, nutrition totals, coverage, and display rounding
- USDA/OFF nutrition normalizers and source candidate selection
- Nutrition and sync validation, unknown nutrient rejection, and 4 KB size limits
- Category mapping and category fallback behavior
- Lookup Lambda found/miss/retryable-error contracts with mocked fetch
- Barcode resolver existing-item/cache/network behavior

Manual QA targets iPhone installed PWA, Android Chrome PWA, online/offline camera scanning, permission denial, photo/manual fallback, batch mode, existing-item attachment, and correction reuse across devices.

Run:

```sh
npm test
```

Tests import the workspace package `@food-expiry/core`; no browser or AWS emulator is required for the current unit suite.

## Security and operational notes

- The sync endpoint is shared-secret authenticated, not tied to individual users.
- Sync CORS is origin allow-listed, but CORS is browser protection rather than an authentication mechanism.
- The CSV upload endpoint has no authentication and should be treated as exposed write access.
- Store secrets in SSM SecureString parameters rather than source control or SAM parameter defaults.
- Never commit AWS credentials or Slack/sync secrets.
- CloudWatch log groups retain logs for 14 days.
- DynamoDB tombstones exist for 90 days before TTL cleanup.
- The PWA stores the sync secret in browser local storage, so backups and browser clearing affect local configuration.
- Barcode lookup sends the barcode online to USDA and Open Food Facts through the Lookup Lambda. Pantry records remain local/device-synchronized; the PWA privacy text discloses lookup activity.
- USDA data is public-domain/CC0. Open Food Facts data is ODbL and is attributed in item detail and Settings views.
- The app may create duplicate local records for remote conflicts; it tracks `possibleDuplicate` and asks for merge confirmation.
- There is no native push notification implementation; alerts are in-app plus the daily Slack digest.
