# Nutrition Tracking: Profiles, Goals, Food Catalog and Daily Logging: Implementation Spec

Status: approved design, ready for implementation.
Audience: the implementing agent. Read `README.md` and `NUTRITION_SPEC.md` first. The barcode scanning and nutrition-per-item feature described in `NUTRITION_SPEC.md` is **already implemented**; this spec builds on it. Where this spec changes something from that feature, it says so explicitly (section 4).

## 1. Goal

Turn the app from pantry-only into pantry plus personal nutrition tracking for a family:

- Each family member has a **profile** (name only, no password) with their own nutrient goals.
- A new **Nutrition** tab, separate from Overview and My food, shows where the selected profile stands today against each goal, and lets them browse history.
- A permanent **food catalog** keeps every food's nutrition forever, even after the pantry item is used up or cleaned up.
- The user **logs** what they ate (food + servings) on the Nutrition tab; that is multiplied by the saved per-serving nutrition and counted toward that day.

Logging consumption is **completely independent of the pantry**. Logging never changes pantry quantity, and using up a pantry item never logs anything. The only link is that a pantry item and a catalog food represent the same food.

## 2. Non-goals (do not build)

- Creating or editing catalog foods from the Nutrition tab. Foods enter the catalog only through the pantry side (section 6).
- Shortcuts from My food rows to logging.
- Recipes/combos, meal slots (breakfast/lunch/dinner), quick-add of free-form calories, name search against external databases.
- Targets presets (for example FDA daily values prefill), per-profile avatars or colors, passwords or per-profile access control.
- Retroactive re-evaluation of history against old targets (history is judged against current targets).
- Backfilling calories-only legacy pantry items. They join the catalog only when nutrition is added to them.
- Any change to the Slack digest, CSV code or the upload Lambda.
- Paid services of any kind; everything must remain within AWS free-tier limits.

## 3. Decisions already made

| Topic | Decision |
|---|---|
| Devices | No shared devices; each device remembers its last-used profile; switching is in Settings |
| Profile fields | Name only (rename, archive, permanent delete supported) |
| Goal classes | Hardcoded defaults per nutrient (section 5); each profile may override the class of any nutrient |
| Monitor nutrients | Selected via the per-nutrient mode dropdown; displayed as a solid grey bar with the amount, no goal |
| Over-target | Only calories gets a "too high" state; other Target nutrients are simply "met" at or above 100% |
| Limit status | Green up to 80%, amber from 80% to 100%, red over 100% |
| Targets over time | One current set of targets, used for all history |
| Catalog | Household-wide, permanent, populated only from pantry items with nutrition |
| Log entries | Nutrient totals recomputed from the catalog food whenever the food's nutrition or name is corrected |
| Servings | Fractional servings, chips for 1/2, 1, 1 1/2, 2; recent foods list; backdate, edit servings, delete |
| History views | Day navigation, 7-day and 30-day averages, per-nutrient trend |
| Day boundary | Midnight, America/New_York (reuse existing date helpers) |
| Storage/free tier | Provisioned DynamoDB capacity rebalanced (section 11.4); JSON backup export/import; retention knob provided but disabled by default |

## 4. Changes to the existing implementation

1. **Per-nutrient class**: add a hardcoded classification map (section 5) in `packages/core`.
2. **No change to the pantry item schema or the existing `/sync` item protocol.** Catalog food IDs are derivable (section 6.2), so items do not store a `foodId`.
3. The earlier spec's non-goal about consumption tracking no longer applies; nothing else in it is revoked.

## 5. Nutrient classification (defaults, per-profile overridable)

`packages/core/src/nutrient-class.ts` exports `nutrientClass: Record<NutrientKey, 'target' | 'limit' | 'monitor' | undefined>` — the built-in default class for each nutrient — plus `effectiveClass(profile, key)`, which returns `profile.tracking[key]` when present and the default otherwise. `nutrientGroups` provides display ordering by food type (macros, fatty acids, vitamins, minerals, other); it no longer groups by class because classes are per-profile.

**Target (meet consistently)**

- Calories and macros: `calories`, `protein`, `totalFat`, `totalCarbs`, `fiber`
- Essential fatty acids: `omega3`
- Vitamins: `vitaminA`, `vitaminC`, `vitaminD`, `vitaminE`, `vitaminK`, `thiamin`, `riboflavin`, `niacin`, `pantothenicAcid`, `vitaminB6`, `biotin`, `folate`, `vitaminB12`, `choline`
- Minerals: `calcium`, `iron`, `phosphorus`, `iodine`, `magnesium`, `zinc`, `selenium`, `copper`, `manganese`, `chromium`, `molybdenum`, `potassium`, `chloride`

**Limit (stay under)**: `saturatedFat`, `transFat`, `addedSugars`, `sodium`

**Monitor (awareness only, no goal)**: `monounsaturatedFat`, `polyunsaturatedFat`, `cholesterol`, `totalSugars`, `sugarAlcohol`, `caffeine`

UI groups (in this order): Calories and macros; Essential fatty acids; Vitamins; Minerals; Limits; Monitor. Labels and units come from the registry (canonical units; display in those units).

## 6. Food catalog

### 6.1 Record

```ts
interface CatalogFood {
  id: string;                  // deterministic, see 6.2
  idKey?: string;              // identity key the id was derived from
  name: string;                // display name from the pantry item at last upsert
  category?: string;           // pantry category at last upsert
  barcode?: string;            // canonical barcode if known
  nutrition: NutritionData;    // reuse the existing type; perServing is what logging uses
  createdAt: string;
  updatedAt: string;           // ISO; last-write-wins
  deletedAt?: string;          // soft-delete tombstone; kept permanently (no TTL)
}
```

Catalog foods can be soft-deleted from the log dialog. A deleted food keeps its full record (including nutrition) and syncs like any other catalog change with last-write-wins on `updatedAt`. Deleted foods are hidden from the log picker, its Recent list, and the recipe ingredient picker, but still resolve for recipe calculations, past entries, Copy, and nutrition detail views. Re-adding a food with the same identity clears `deletedAt`. Deleting a catalog food never touches pantry items or quantities. The catalog is household-wide and shared by every profile.

### 6.2 Identity

`idKey` is `bc:<canonical barcode>` when the item has a barcode that passes `canonicalBarcode`, otherwise `nm:<trimmed lower-case name>|<lower-case category>`. A missing, empty, null, or invalid barcode is treated as having no barcode. `id` is a deterministic UUIDv5-style hash of `idKey` (reuse the helper the upload Lambda already uses for natural keys), and `idKey` is stored on the record so the sync Lambda can verify the derivation.

Determinism guarantees two devices creating the same food produce the same record, so no duplicates. Renaming a barcode-less item produces a new food at the next upsert; the old food and all its history stay.

### 6.3 Upsert rules (pantry side only)

Upsert the food from a pantry item whenever the item **has `nutrition` with at least one `perServing` value, is not in the Medicine category, and is not deleted**, at these moments:

- Item add, edit or nutrition-editor save.
- A pending nutrition lookup resolving (`nutritionPending` cleared).
- The one-time v4 migration (section 9.1).
- A remote item with nutrition arriving via sync: create the food only if it does not already exist locally; never overwrite a local food with a newer `updatedAt`.

Upsert content: `idKey`, `name`, `category`, `barcode` and `nutrition` copied from the item. Only a canonical barcode is stored; an invalid barcode is treated as absent. Skip the write if nothing changed (deep compare) to avoid sync churn. Set `updatedAt` to now. Deleting or using up a pantry item never touches the catalog.

## 7. Profiles and goals

### 7.1 Profile record

```ts
interface Profile {
  id: string;                         // UUID
  name: string;                       // 1-60 chars, unique case-insensitively among non-archived profiles
  targets: Partial<Record<NutrientKey, number>>;  // numeric goal for nutrients whose effective class is target or limit
  monitored: NutrientKey[];           // nutrients whose effective class is monitor
  tracking?: Partial<Record<NutrientKey, NutrientClass>>;  // per-profile class overrides; absent keys use the section 5 defaults
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;                 // permanent delete tombstone
}
```

- A nutrient's effective class is `tracking[key]` when present, otherwise the section 5 default. `tracking` stores only deviations from the defaults.
- A nutrient is tracked on the Nutrition tab when its effective class is `monitor` and it appears in `monitored`, or its effective class is `target`/`limit` and it has an entry in `targets`.
- `0` is a valid target value (for example a trans-fat limit of 0). Values are finite numbers >= 0 and <= 1,000,000 in canonical units.

### 7.2 First launch and switching

- `localStorage` key `currentProfileId` per device.
- When there is no current profile, show a full-screen **Who's using Pantry?** screen before anything else: a list of non-archived profiles to select, plus **Create new**. Selecting a profile enters the app. If sync is not configured, show a link on this screen to the sync settings so existing profiles can be pulled; when sync completes, refresh the list.
- **Create new**: name field, then the goals form (7.3). All fields optional; a profile with no goals is allowed (the Nutrition tab then prompts to open Settings).
- Settings shows the current profile and a **Switch user** action that returns to the picker. The device remembers the last-selected profile and goes straight into the app on later launches.
- If the stored `currentProfileId` no longer exists or is archived or deleted, fall back to the picker.

### 7.3 Goals editor (profile creation and Settings)

One shared component showing **every** registry nutrient (including classless ones such as `alcohol`), in the group order of section 5, with its unit:

- Each row has a mode selector: **Off / Target / Limit / Monitor**, preselected to the nutrient's current effective tracked mode (Off when untracked) and annotated with its default class.
- Target and Limit modes show a numeric goal input (required when the mode is selected); Monitor needs no value.
- A **Fill goals from FDA daily values** button prefills goal inputs from the registry's `dailyValue` where present.
- Save validates numbers, rebuilds `targets`/`monitored`, and stores only non-default classes in `tracking`; the profile's `updatedAt` is bumped and `syncPending` set.

Only nutrients with a value (Target/Limit) or a Monitor selection appear on the Nutrition tab.

### 7.4 Profile management (Settings)

- Rename (uniqueness rule above).
- **Archive**: sets `archivedAt`; hidden from the picker; reversible via a **Show archived** list in Settings; history is retained.
- **Delete permanently**: requires confirmation; sets `deletedAt` on the profile and purges that profile's log entries locally and on the server (11.3). Not reversible.

## 8. Log entries and calculations

### 8.1 Record

```ts
interface LogEntry {
  id: string;                         // UUID
  profileId: string;
  date: string;                       // YYYY-MM-DD, America/New_York, not in the future
  foodId: string;
  foodName: string;                   // refreshed when the catalog food is updated
  servings: number;                   // > 0, <= 100, at most 5 decimals
  totals: Partial<Record<NutrientKey, number>>;  // perServing x servings, registry keys only; recomputed on food updates
  loggedAt: string;                   // ISO
  updatedAt: string;
  deletedAt?: string;                 // tombstone
}
```

Rules:

- `totals` is computed from the food's `perServing` x `servings`, rounded to 3 decimals, with unknown nutrients omitted. When a catalog food's nutrition or name changes, every non-deleted log entry for that food is recomputed (direct entries from the food, recipe entries through affected recipes) and synced.
- **Editing** an entry changes `servings` only; recompute `totals` by scaling the stored totals (`totals x newServings / oldServings`). The date and food cannot be edited (delete and re-log instead).
- **Delete** writes a tombstone (`deletedAt`).
- Maximum 100 non-deleted entries per profile per day is enforced in the UI.

### 8.2 Derived values (pure functions in `packages/core/src/tracking.ts`)

- `dayTotals(entries)`: per-nutrient sum of `totals` over non-deleted entries for one profile and day. A nutrient is **unknown** for the day if no entry reports it.
- `dataCoverage(entries, key)`: `{ reported, total }`, the entries that report the key versus all entries that day. Used for the "partial data" indicator.
- `status(profile, key, consumed)` uses the nutrient's **effective class** (`effectiveClass(profile, key)`):
  - **Target**: `consumed / target`. Under 100% is `in_progress`; 100% or more is `met`. **Calories only:** 100% to 110% is `met`; over 110% is `over`.
  - **Limit**: up to 80% `ok` (green); over 80% to 100% `near` (amber); over 100% `over` (red).
  - **Monitor**: always `neutral` (grey).
- `averages(days)`: the mean of daily totals over days that have at least one entry, plus the count of days included ("n of N days logged"). Days with no entries are excluded, never counted as zero.
- Display rounding follows the existing rule (calories integer; g/mg/ug one decimal, two when under 1).

## 9. Client changes

### 9.1 IndexedDB v3 to v4 (`repository.ts`)

New object stores (each with `syncPending` where records sync):

- `profiles` (keyPath `id`)
- `foods` (keyPath `id`; index on `name` lower-cased for search)
- `logEntries` (keyPath `id`; compound index `[profileId, date]`)

`localStorage`: `currentProfileId`, a nutrition-sync cursor per scope (catalog, profiles, and one per profile for logs), and last successful nutrition sync time.

The upgrade must be idempotent and runs a one-time backfill: for every local item (including tombstoned ones still present) that qualifies under 6.3, upsert its catalog food (deterministic IDs prevent duplicates across devices; on duplicate IDs keep the record with the latest `updatedAt`).

### 9.2 Navigation

Add a **Nutrition** tab alongside the existing Overview and My food views (follow the existing navigation pattern). The profile-gate screen (7.2) takes precedence over everything on a device without a current profile.

### 9.3 Nutrition tab

- Header: current profile name, **date navigator** (previous, next, Today, date picker; no future dates), and a **Log food** button.
- Body, grouped as in section 5, showing only nutrients the profile tracks:
  - Target and Limit rows: name, `consumed / target unit`, percent, and a progress bar colored by `status` (in progress = accent, met = green, over = amber for calories; limit green/amber/red). Bars cap visually at 100% with an overflow marker.
  - Monitor rows: name and the consumed amount over a solid grey bar, no percent or color semantics.
  - **Partial data indicator:** when `reported < total` for a nutrient, show a small info marker ("N of M entries reported this"); on Limit rows show it more prominently, because missing data can understate intake.
- Unknown (no entry reports it) shows a dash, not 0.
- **Entries list** for the selected day: food name, servings, time, calories; tap to edit servings or delete.
- **History** control (sub-view or toggle): see 9.5.
- Empty states: no goals set (button to Settings); no entries yet; empty catalog ("Foods appear here after you add nutrition to items in My food").

### 9.4 Log flow

1. **Log food** opens a modal with a search box over the catalog (case-insensitive name substring) and a **Recent** list (this profile's last 20 distinct foods).
2. Selecting a food shows its serving text (for example "1 cup (240 ml)"), a servings input (decimal, stepper, chips 1/2, 1, 1 1/2, 2), a date (default: the day being viewed), and a live preview of calories and key macros.
3. **Log** creates the entry (8.1) and returns to the tab, which updates immediately.

No barcode scanning, no food creation, and no quantity change on pantry items anywhere in this flow.

### 9.5 History

- Range selector: 7 or 30 days (ending on the viewed date).
- Averages table: for each tracked nutrient, average per logged day, percent of target (Target/Limit nutrients), and "n of N days logged".
- Per-nutrient trend: inline SVG (no charting dependency) of daily totals with a target/limit line where applicable; tapping a day navigates to that day.
- All computed locally from IndexedDB through the `[profileId, date]` index.

### 9.6 Settings additions

- Current profile section: name, **Switch user**, **Edit goals** (7.3), **Archive**, **Delete permanently**, **Show archived**.
- **Backup:** *Export nutrition data* downloads JSON `{ version: 1, exportedAt, profiles, foods, logEntries }` (excluding tombstones); *Import* validates the file and merges by `id` with last-write-wins on `updatedAt`, marking changed records `syncPending`. Reject the whole file on any validation error.
- Update the privacy footer text if needed so it remains accurate.

## 10. Sync

Offline-first like the pantry: all writes go to IndexedDB first and are flagged `syncPending`; the existing triggers (after local change, online, focus, visibility) also trigger nutrition sync, with independent failure handling so a failure never blocks pantry sync. Batches are at most 100 changes per record type per request.

### 10.1 Protocol

New route **`POST <sync base URL>/nutrition-sync`** handled by the existing `SyncFunction` (the Function URL routes all paths to the same function; dispatch on `rawPath`). Same `x-api-key` check, same CORS, no new endpoint setting. Raise the function timeout modestly if needed.

Request:

```jsonc
{
  "cursors": { "profiles": "<iso?>", "foods": "<iso?>", "logs": { "<profileId>": "<iso?>" } },
  "changes": { "profiles": [...], "foods": [...], "logs": [...] },
  "pullLogsFor": ["<profileId>"]      // profiles whose logs this device wants
}
```

Response: accepted/changed records per type, new cursors, `hasMore` flags (the client loops until false; page size at most 200 records).

Behavior: last-write-wins on `updatedAt` per record (conditional writes); tombstones for deleted logs and profiles; `serverUpdatedAt` assigned by the server; each pull applies a two-minute overlap on the cursor like the existing sync. A device pulls logs only for its current profile and any profile it has switched to (cursor per profile); switching to a new profile triggers a full pull of that profile's logs. Profiles and the catalog are always pulled.

### 10.2 Validation

Extend core validation: ID formats, name lengths, `date` is a real ISO date not in the future, `servings` in range, nutrient keys in the registry, numbers finite and non-negative, `targets` and `monitored` containing only registry keys, `tracking` containing only registry keys mapped to `target`/`limit`/`monitor`, serialized record size <= 4 KB. Reject malformed requests with `400` as today.

## 11. AWS backend

### 11.1 New table `NutritionDataV1` (add to `template.yaml`)

Single table, provisioned billing (never on-demand; it is not free).

| Record | `pk` | `sk` |
|---|---|---|
| Profile | `PROFILE` | `<profileId>` |
| Catalog food | `FOOD` | `<foodId>` |
| Log entry | `LOG#<profileId>` | `<date>#<entryId>` |

Common attributes: the record body, `serverUpdatedAt`, and `expiresAt` for TTL (tombstones: 90 days after deletion, as for pantry items; permanently deleted profile logs: see 11.3).

GSI `ByUpdated`: partition key `pk`, sort key `serverUpdatedAt`, projection ALL. Incremental pulls are `Query pk = X AND serverUpdatedAt > cursor`; never scan this table.

Retain the table on stack deletion like `FoodItemsV2`, enable TTL on `expiresAt`, and grant the SyncFunction least-privilege access to the table and index.

### 11.2 Retention

Storage is not the binding limit: an entry is about 0.6 KB, so even 4 profiles logging 10 entries a day is roughly 9 MB a year against a 25 GB free allowance, and IndexedDB usage is similarly trivial. History is therefore kept indefinitely by default. Provide a single environment/config constant `LOG_RETENTION_MONTHS` (default `0` = disabled); when greater than zero, the server sets `expiresAt` on log writes so DynamoDB TTL (free) removes old entries, and the client drops local entries older than the window. Document this and the math in the README.

### 11.3 Permanent profile delete

Mark the profile tombstone, then purge `LOG#<profileId>` in chunks: Lambda queries and batch-deletes in pages, idempotently, returning progress; the client repeats until complete. Deletes consume write capacity, so chunk sizes must respect the provisioned WCU and retry with backoff. Also remove that profile's local entries.

### 11.4 Free-tier capacity plan (required)

The free allowance is 25 provisioned RCU and 25 provisioned WCU across all tables and indexes. Today `FoodItemsV2` plus `ExpirationIndex` use 24 RCU and 10 WCU, so room must be made. Rebalance to:

| Resource | RCU | WCU |
|---|---|---|
| `FoodItemsV2` | 6 | 4 |
| `ExpirationIndex` (read once daily by Slack; WCU must not be below the table's) | 2 | 4 |
| `NutritionDataV1` | 8 | 6 |
| `ByUpdated` | 6 | 6 |
| **Total** | **22** | **20** |

Verify with real numbers before finalizing: pantry sync scans `FoodItemsV2` (items now carry nutrition, about 1-2 KB each), so measure consumed capacity for a sync of about 50 items and for a first-device pull of a year of logs for one profile. A GSI with too little write capacity throttles base-table writes; check this. If measurements show the plan does not fit, report the numbers and propose a change instead of silently exceeding the free allowance. CloudFormation capacity decreases are subject to DynamoDB's daily decrease limits; plan the deploy accordingly.

## 12. Edge cases

| Case | Behavior |
|---|---|
| Same barcode, different pantry names | Same catalog food; name follows the latest upsert; log entries refresh their stored name on the next food update |
| Food nutrition corrected later | All non-deleted log entries for that food recompute totals (and name); recipe entries recompute when an ingredient food changes |
| Pantry item used up or tombstoned | Catalog food unaffected and still loggable |
| Item with only calories (no nutrition) | Not in the catalog until nutrition is added |
| Food missing a nutrient | Entry omits it; the day shows partial-data indicator, never a fake zero |
| Two devices log the same day | Entries are independent records; merge is a union; no lost entries |
| Backdated entry | Allowed for any past date, never future; day view and history update immediately |
| Profile renamed to a duplicate | Rejected |
| Archived or deleted current profile on a device | Falls back to the picker |
| No sync configured on first launch | Local profile creation works; picker offers a path to sync settings |
| Same person created on two devices before sync | Two profiles appear; the user archives or deletes the extra (no automatic merge) |
| Servings edit to 0 or invalid | Rejected in the UI and by validation |
| Medicine items | Never create catalog foods |
| Pending nutrition lookup resolves | Triggers the catalog upsert |
| Clock/timezone | Dates come from the existing America/New_York helpers, never raw device-local time |
| Large history on a new device | Paged pulls with backoff; UI shows progress and works with whatever has loaded |

## 13. Testing

Vitest, pure logic in `packages/core` (no browser or AWS emulator):

- Nutrient registry additions and the default classification map (every classed key exists in the registry; every class in section 5 matches exactly), plus `effectiveClass` override resolution.
- Deterministic food IDs (barcode vs name+category, normalization, stability).
- Catalog upsert eligibility and no-op detection.
- `dayTotals`, coverage, `status` thresholds for each class and the calories-only exception (boundaries at 80%, 100%, 110%), averages that skip empty days, edit-servings scaling, per-profile class overrides.
- Profile and goals validation (values vs 0, registry-key restrictions, `tracking` shape, uniqueness).
- Sync validation for new record types and size limits.
- Handler tests with mocked DynamoDB for `/nutrition-sync`: auth, LWW conflicts, tombstones, cursor and overlap behavior, pagination, profile purge idempotency.
- IndexedDB v4 migration and backfill (isolate the logic for testability).
- JSON export/import round-trip and rejection of invalid files.

Manual QA (record in the PR): first launch picker, create/switch/rename/archive/delete profile, goals editing, logging and editing entries, backdating, history views, offline logging then sync, two-device sync of the same profile, and capacity measurements from 11.4.

## 14. Implementation order

1. Core: registry changes, classification map, types, tracking math, validation, deterministic IDs (with tests).
2. IndexedDB v4, catalog upsert and backfill.
3. Profiles: gate screen, goals editor, Settings management.
4. Logging flow and Nutrition tab (day view).
5. History views and JSON backup.
6. AWS: `NutritionDataV1`, `/nutrition-sync`, capacity rebalance and measurement, profile purge.
7. Client nutrition sync wiring, README updates (new table, route, capacity plan, retention knob).

## 15. Acceptance criteria

- On a fresh device the user must pick or create a profile; later launches go straight in with the same profile; Switch user works from Settings.
- Goals are editable for every registry nutrient via the mode dropdown; only nutrients with a value (Target/Limit) or Monitor mode show on the Nutrition tab; default classes match section 5 and overrides are honored everywhere status is computed.
- Logging a food with fractional servings immediately updates the day's totals and statuses; history views reflect past days using current targets.
- Past entries are unaffected by later edits to a food; unknown nutrients are never counted as zero and show a partial-data indicator.
- Pantry quantities are never changed by logging, and logging is impossible for foods not in the catalog.
- Catalog foods persist after their pantry items are deleted and are shared by all profiles.
- Offline logging works and syncs; two devices converge without losing entries.
- JSON export/import works as a backup and restore.
- All AWS pieces fit within the free-tier capacity plan, with the measurements documented; `npm test` and `npm run build` pass.
