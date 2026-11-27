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
- Post an 08:00 America/New_York Slack digest of items in their effective notification window.
- Keep the legacy unauthenticated CSV upload Function URL as an alternative server-side write path.

## Architecture

```text
PWA / browser
  - IndexedDB is the source of truth while offline
  - local state changes are marked syncPending
  - Settings stores sync endpoint, shared secret, and cursor in localStorage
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
  csv.ts               CSV parsing, validation, and export
  summary.ts           Expiration buckets and active-item summaries
  notification.ts      Effective per-item notification-window filter
  digest.ts            Slack payload formatting and pagination
  sync-validation.ts   Sync request validation

apps/web/
  src/main.ts          PWA UI, interactions, local state, and sync orchestration
  src/repository.ts    IndexedDB schema, CRUD, tombstones, and IndexedDB migration
  src/styles.css       Application styles
  public/              Manifest and install icon
  vite.config.ts       GitHub Pages base path and generated offline service worker

services/aws/src/
  upload/handler.ts    Auth-free text/csv upload Function URL
  sync/handler.ts      Shared-secret sync Function URL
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

The app uses IndexedDB database `food-expiry`, object store `items`, and database version 2. The natural-key index is `(trimmed lower-case name) | (lower-case category) | expirationDate`. It is used to detect duplicates and imports; item identity in local storage and AWS is the UUID `id`.

Local writes:

- Add/edit/quantity changes set `syncPending: true`.
- Delete uses a tombstone record (`deletedAt`) instead of immediately removing the row.
- Restore removes the deletion tombstone and marks the row pending.
- The client retries sync automatically after local changes are scheduled, when the app becomes online, on window focus, and when the document becomes visible.
- Sync sends at most 100 pending changes per request. Additional batches remain pending for another pass.

Production service-worker behavior:

- Vite generates `sw.js` during `npm run build:web`.
- The generated worker precaches the app shell and production assets.
- Navigations fall back to `index.html` from the cache when offline.
- Same-origin asset responses may be cached after fetch.
- A waiting update is announced in the UI; **Restart to update** asks the worker to activate and reload.

Browser persistence is not guaranteed. The Settings screen can request `navigator.storage.persist()`, but site-data deletion or browser eviction can still remove IndexedDB state. Export a CSV backup for important local-only data.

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
Fruit, Grain, Meal, Meat/Beans, Medicine, Nuts/Seeds, Snack, Veggie, Misc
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
      "updatedAt": "2026-11-02T10:00:00.000Z"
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
- Shared secret
- Local sync cursor
- Last successful sync time
- Default in-app alert window

The secret is stored in browser `localStorage`; it is not a user login and provides only a single shared pantry credential.

## AWS backend

### Resources

The SAM template provisions:

- `FoodItemsV2` DynamoDB table with a UUID `id` partition key.
- `ExpirationIndex` GSI on `expirationPk` and `expirationSk`.
- `expiresAt` TTL for deleted records.
- `UploadFunction`: unauthenticated `text/csv` upload endpoint.
- `SyncFunction`: authenticated shared-secret POST endpoint.
- `NotifyFunction`: scheduled Slack digest.
- `DailyNotificationSchedule`: 08:00 America/New_York daily, using EventBridge Scheduler.
- Separate 14-day CloudWatch log groups for each Lambda.
- The `SyncEndpoint` and `UploadEndpoint` CloudFormation outputs.

The table and GSI use 12 RCU and 5 WCU each (24 RCU / 10 WCU combined), with `FoodItemsV2` retained when the CloudFormation stack is deleted. `UpdateReplacePolicy: Delete` makes replacement of an old table safe while this repository's transition data is not needed.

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

Use the same secret in the PWA Settings page on every device. The Slack parameter must exist before the scheduled NotifyFunction runs. The sync parameter is read by the sync Lambda and is cached in its Lambda execution environment.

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

1. Create or verify both SSM parameters.
2. Copy `SyncEndpoint` from the CloudFormation outputs.
3. Open Settings in the PWA.
4. Enter the sync endpoint and exact shared sync secret.
5. Save settings, then choose **Sync now**.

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
- The app may create duplicate local records for remote conflicts; it tracks `possibleDuplicate` and asks for merge confirmation.
- There is no native push notification implementation; alerts are in-app plus the daily Slack digest.

