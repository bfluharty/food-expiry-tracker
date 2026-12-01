# Barcode Scanning and Nutrition Tracking: Implementation Spec

Status: approved design, ready for implementation.
Audience: the implementing agent. Read `README.md` first; it is the authoritative description of the current system (`SPEC.md` and `TRANSITION.md` are historical).

## 1. Goal

Let the user scan a food barcode in the PWA and have the app automatically fill in the item's name, category and full nutrition (all macros and every micronutrient that can be found), then save it as a normal pantry item. The pantry then reports macro and micronutrient **inventory totals** alongside the existing calorie totals.

Nutrition for a pantry item is always expressed as a **total for the whole item** (per-serving values x servings per container), consistent with how `calories` works today. Dashboard totals multiply that by `quantity`.

## 2. Non-goals (do not build)

- Anything involving CSV import/export or the upload Lambda. CSV is deprecated; leave that code untouched (new optional fields simply won't round-trip through it).
- Changes to the Slack digest or `NotifyFunction`.
- Nutrition for items without barcodes (produce, homemade, bulk), including search-by-name lookup. Manual entry through the nutrition editor (section 9.5) is the only path for those.
- OCR of labels or expiration dates, native push, accounts or auth changes.
- Paid APIs of any kind. Everything must stay within free tiers.

## 3. Decisions already made

| Topic | Decision |
|---|---|
| Meaning of "macros" | Inventory totals only; per-item total = per-serving x servings per container; dashboard = sum(total x quantity) |
| Integration | Scanning is an input method inside the existing Add/Edit food flow, not a separate app or screen |
| Storage | Nutrition is embedded on the item and syncs through the existing `/sync` pipeline; no new DynamoDB table |
| Source of truth | **Per-serving values**; totals are computed on read, never stored |
| `calories` field | Kept as a stored field, now a denormalized cache of the computed total calories (see 6.3) |
| Data sources | USDA FoodData Central and Open Food Facts, both free; take the **more complete single record, no field mixing** |
| Lookup order | (1) existing non-deleted item with the same barcode, (2) local products cache, (3) Lookup Lambda |
| Micronutrients | Store every nutrient in the registry (section 5) that the source provides; missing ones are acceptable |
| Missing servings | Computed fallback, then inline prompt; item may save as "incomplete" |
| Medicine category | No nutrition; unaffected by this feature |
| Batch scanning | Supported (section 9.3) |
| Existing items | Attaching a barcode to an existing item overwrites its `calories` after confirmation |

## 4. Architecture overview

```text
PWA
  scanner module (lazy-loaded chunk)  -> canonical barcode
  resolver: existing item -> products cache -> POST {lookupEndpoint}/ (x-api-key)
  item.nutrition (per-serving) synced via existing /sync
        |
        v
LookupFunction (new Lambda + Function URL, same shared secret)
  - queries USDA FDC and Open Food Facts in parallel
  - normalizes both to NutritionData, returns the more complete record
  - no database, no server-side cache
```

New code locations (follow existing repo conventions):

```text
packages/core/src/
  nutrients.ts        nutrient registry, units, daily values, source ID maps
  nutrition.ts        types, totals, coverage, derived state
  barcode.ts          canonicalization, check digit, variants
  category-map.ts     source category text -> one of the 9 app categories
  nutrition-normalize.ts   USDA and OFF response normalizers (pure functions)
  nutrition-validation.ts  validation used by sync-validation.ts

services/aws/src/lookup/handler.ts   Lookup Lambda
services/aws/src/shared/lookup-config.ts   USDA key SSM lookup (mirror sync-auth.ts)

apps/web/src/
  scanner.ts          camera/decode module (lazy)
  nutrition-ui.ts     nutrition editor, detail view, dashboard widgets
  (main.ts / repository.ts / styles.css modified)
```

Pure logic (barcode, registry, normalizers, totals, category map, validation) belongs in `packages/core` so it is unit-testable without a browser or AWS.

## 5. Nutrient registry

`packages/core/src/nutrients.ts` exports an ordered registry. Each entry: `key`, `label`, `group` (`macro` | `vitamin` | `mineral` | `other`), `unit` (canonical: `kcal`, `g`, `mg`, `ug`), `dailyValue` (FDA, may be absent), `usda` (nutrient numbers), `off` (field names). Adding a nutrient later must be one registry entry plus a fixture, nothing else.

Initial registry (canonical units; daily values are the FDA values and should be double-checked against current FDA guidance):

| Group | Key (unit, DV) |
|---|---|
| macro | `calories` (kcal), `protein` (g, 50), `totalFat` (g, 78), `saturatedFat` (g, 20), `transFat` (g), `polyunsaturatedFat` (g), `monounsaturatedFat` (g), `cholesterol` (mg, 300), `totalCarbs` (g, 275), `fiber` (g, 28), `totalSugars` (g), `addedSugars` (g, 50), `sugarAlcohol` (g), `sodium` (mg, 2300) |
| vitamin | `vitaminA` (ug RAE, 900), `vitaminC` (mg, 90), `vitaminD` (ug, 20), `vitaminE` (mg, 13), `vitaminK` (ug, 120), `thiamin` (mg, 1.2), `riboflavin` (mg, 1.3), `niacin` (mg, 16), `pantothenicAcid` (mg, 5), `vitaminB6` (mg, 1.7), `biotin` (ug, 30), `folate` (ug DFE, 400), `vitaminB12` (ug, 2.4), `choline` (mg, 550) |
| mineral | `calcium` (mg, 1300), `iron` (mg, 18), `phosphorus` (mg, 1250), `iodine` (ug, 150), `magnesium` (mg, 420), `zinc` (mg, 11), `selenium` (ug, 55), `copper` (mg, 0.9), `manganese` (mg, 2.3), `chromium` (ug, 35), `molybdenum` (ug, 45), `potassium` (mg, 4700), `chloride` (mg, 2300) |
| other | `caffeine` (mg), `alcohol` (g), `omega3` (g) |

Unit conversion rules (in `nutrition-normalize.ts`):

- Convert between g/mg/ug as needed (Open Food Facts stores vitamins and minerals in **grams** per 100 g; convert to the registry's canonical unit).
- IU conversions only where unambiguous: vitamin D IU / 40 = ug. Do **not** convert vitamin A or E IU (ambiguous); drop the value and note it in the lookup response `warnings`.
- Open Food Facts: if only `salt` is present, `sodium = salt x 0.393`. Energy: prefer `energy-kcal`; else `energy-kj / 4.184`.
- Values must be finite and >= 0; discard anything else with a warning.

## 6. Data model

### 6.1 Item additions

All new fields are optional. Existing items remain valid unchanged.

```ts
interface FoodItem {
  // existing fields unchanged
  barcode?: string;            // canonical form (see 7)
  nutrition?: NutritionData;
  nutritionPending?: boolean;  // lookup deferred (offline/failed), resolve later
}

interface NutritionData {
  v: 1;
  source: 'usda' | 'off' | 'manual';
  sourceId?: string;           // FDC id, or the barcode for OFF
  fetchedAt: string;           // ISO timestamp
  serving: { amount: number; unit: 'g' | 'ml' | 'other'; gramWeight?: number; text?: string };
  servingsPerContainer?: number;                 // fractional allowed; absent = unknown
  servingsBasis?: 'label' | 'computed' | 'user';
  netWeight?: { amount: number; unit: 'g' | 'ml' };
  perServing: Partial<Record<NutrientKey, number>>;  // canonical units
  edited?: NutrientKey[];      // keys the user overrode
}
```

Rules:

- A **missing key in `perServing` means unknown**; an explicit `0` means declared zero. Never write `0` for unknown.
- Keep the object compact (short keys already; omit absent fields). Target under 1.5 KB serialized; the hard validation limit is 4 KB.

### 6.2 Derived values (computed on read, never stored)

In `packages/core/src/nutrition.ts`:

- `totalsFor(item): Partial<Record<NutrientKey, number>> | null` returns `perServing[k] x servingsPerContainer` for each key, or `null` if `servingsPerContainer` is missing or <= 0.
- `nutritionState(item): 'ineligible' | 'none' | 'pending' | 'incomplete' | 'complete'`
  - `ineligible`: category is Medicine
  - `pending`: `nutritionPending` is true
  - `complete`: totals computable
  - `incomplete`: `nutrition` exists but totals are not computable
  - `none`: otherwise
- `pantryTotals(items)` sums `total x quantity` over active, complete items, optionally grouped by category. Unknown values are skipped, not treated as zero. Returns per-nutrient sums plus coverage.
- `coverage(items)`: `{ covered, eligible }` where eligible = active non-Medicine items and covered = `complete` items. The UI shows "based on X of Y items".

Display rounding only (never round stored values): calories as integers; g/mg/ug to 1 decimal, 2 decimals when the value is under 1; servings per container to 1 decimal.

### 6.3 The `calories` cache

`item.calories` stays a stored non-negative integer (sync validation and existing UI depend on it). Whenever nutrition or servings change and totals are computable, set `item.calories = Math.round(totals.calories)`. If totals are not computable, leave `calories` untouched. Existing dashboard calorie logic is unchanged.

## 7. Barcodes

`packages/core/src/barcode.ts`:

- Accept digit strings of length 8, 12, 13 or 14 (reject others and non-digits).
- Validate the GS1 check digit; reject on failure.
- UPC-E (8 digits starting with 0 or 1) is expanded to UPC-A first.
- **Canonical form:** EAN-13 where possible (UPC-A 12 digits is left-padded with `0`; a 14-digit value with a leading `0` drops it). EAN-8 stays 8 digits. A 14-digit value with a non-zero indicator stays 14.
- `barcodeVariants(canonical)` returns all forms to try against external sources (13-digit, 12-digit UPC-A, 14-digit zero-padded).
- Matching between a barcode and a source GTIN compares the values with leading zeros stripped.
- Persist the canonical form in `item.barcode`. Validation regex: `^\d{8}$|^\d{12,14}$`.

## 8. Lookup service

### 8.1 Resources (add to `template.yaml`)

- `LookupFunction`: Node 22, 256 MB, 15 s timeout, Function URL (`AuthType NONE`, protected by the shared-secret header like `SyncFunction`), 14-day CloudWatch log group, **reserved concurrency of 3** to protect free-tier quota and the USDA rate limit.
- CORS identical to the sync URL: origins `https://bfluharty.github.io`, `http://localhost:5173`, `http://127.0.0.1:5173`; method `POST`; headers `content-type`, `x-api-key`.
- IAM: `ssm:GetParameter` (with decrypt) for `/food-expiry/sync-api-key` and `/food-expiry/usda-api-key`.
- New output `LookupEndpoint`.
- No DynamoDB access and no new tables. Do not add capacity.

New SSM parameter (document the command in the README, mirroring the existing examples):

```sh
aws ssm put-parameter --name /food-expiry/usda-api-key --type SecureString --value "<key from api.data.gov>" --overwrite
```

The free key comes from the USDA FoodData Central signup (api.data.gov). Do not use `DEMO_KEY` in production. Cache both secrets in the Lambda execution environment like `sync-auth.ts` does. Reuse the constant-time comparison.

### 8.2 Contract

`POST` with `content-type: application/json`, header `x-api-key`:

```json
{ "barcode": "0021000658534" }
```

Responses:

```jsonc
// 200 found
{ "status": "found", "barcode": "...", "candidate": {
    "name": "Cheez-It Original", "categoryHint": "Snack",
    "nutrition": { /* NutritionData */ } },
  "sources": { "usda": "hit", "off": "miss" }, "warnings": [] }

// 200 not found (every source answered and missed)
{ "status": "not_found", "barcode": "...", "sources": { "usda": "miss", "off": "miss" } }

// 200 retryable (no hit, and at least one source errored or timed out)
{ "status": "error", "retryable": true, "sources": { "usda": "error", "off": "miss" } }
```

Other statuses: `400` malformed request or invalid barcode, `401` bad/missing key. Never report `not_found` when a source errored and the other missed. A hit from one source with an error from the other is still `found`.

### 8.3 Behavior

1. Validate and canonicalize the barcode; compute variants.
2. Query USDA and Open Food Facts **in parallel**, each with a 6 s abort timeout.
3. Normalize each response to a candidate via the pure functions in `nutrition-normalize.ts`.
4. Choose the winner by completeness score = number of registry nutrients present in `perServing`. Ties go to USDA. A candidate lacking `calories` or serving information is "weak": it is only returned if there is no better one.
5. Return the winner only. Do not merge fields across sources.

### 8.4 USDA FoodData Central

(Verify endpoints, field names and current rate limits against the live documentation before building; the notes below are from general knowledge.)

- Search the branded data type using the barcode (and variants) as the query, then keep only results whose `gtinUpc` matches by the leading-zero-stripped comparison. Fetch the matching food's full detail by `fdcId`.
- Free keys are limited to roughly 1,000 requests per hour; handle `429` as a source error.
- Per-serving basis: prefer `labelNutrients` where present (they match the pack exactly). Fill the remaining nutrients from `foodNutrients` (per 100 g/ml) scaled by `servingSize / 100`. Both derive from the same label data. Map nutrients by USDA nutrient number using the registry (the implementer must confirm numbers against a real response and keep fixtures; e.g. energy kcal 208, protein 203, total fat 204, carbs 205, fiber 291, calcium 301, iron 303, potassium 306, sodium 307, cholesterol 601, saturated fat 606, trans fat 605).
- Serving: `servingSize` + `servingSizeUnit` (`GRM` or `MLT`), plus `householdServingFullText` for `serving.text`.
- **USDA data generally has no "servings per container" field.** Compute it as `netWeight / servingSize` from `packageWeight` (parse strings such as "16 oz/454 g"; prefer the gram value), mark `servingsBasis: 'computed'`, round to 1 decimal. If no usable package weight exists, leave `servingsPerContainer` undefined.
- Name: use the description, title-cased when it is mostly upper-case; prefix the brand when the description does not already contain it; trim to 120 characters.

### 8.5 Open Food Facts

(Verify the current API and terms. Send a descriptive `User-Agent`, e.g. `FoodExpiryTracker/1.0`; use the product endpoint with a `fields=` filter to keep responses small.)

- Per-serving basis: use `*_serving` nutriments when present; otherwise `*_100g` x `serving_quantity / 100`; if no serving size at all, synthesize a 100 g serving.
- Net weight from `product_quantity` (g or ml, with `product_quantity_unit` when present), falling back to parsing `quantity`. Compute servings per container the same way as USDA when the label does not give it.
- Apply the unit conversions in section 5. OFF is crowd-sourced; set a warning when `calories` is absent.

## 9. Client behavior

### 9.1 Scanner (`apps/web/src/scanner.ts`)

- **Lazy-loaded chunk**; the main bundle must not grow by the decoder. The decoder and any WASM must be **bundled and precached by the service worker, never fetched from a CDN at runtime**, so scanning works offline (check how the chosen library locates its WASM and override it; Vite config and base path `/food-expiry-tracker/` must be respected).
- Use the native `BarcodeDetector` when available (Chrome on Android) and a ZXing-based fallback otherwise. iPhone Safari does not provide `BarcodeDetector`, so the fallback is the primary iPhone path. Evaluate `zxing-wasm` (reader-only build) first; `@zxing/browser` is the pure-JS alternative if WASM causes problems. Whichever is chosen must work offline in an installed iOS PWA.
- Restrict formats to EAN-13, EAN-8, UPC-A and UPC-E.
- Camera: `getUserMedia` with environment-facing video; the video element must be `playsinline` and muted for iOS. Stop all tracks when the scanner closes, when the page becomes hidden, and on error.
- Decode loop throttled to roughly 10 fps. Accept a result only after **two identical, check-digit-valid reads within about one second**.
- Torch toggle only when the track reports the capability (iOS generally will not).
- Fallbacks that must exist: (a) a manual digits field with the same validation, (b) a "scan from photo" file input (`accept="image/*"`, `capture="environment"`) decoded with the same decoder.
- Permission denied or no camera: show a clear message and fall back to the manual field. iOS standalone PWAs may re-prompt for camera permission; that is acceptable.

### 9.2 Add/Edit flow

- The Add food modal gets a **Scan barcode** button; the Edit modal gets **Scan / change barcode**. Hide both when the category is Medicine.
- On a successful scan, resolve via the lookup order (9.4), then prefill: name, category (see 10), servings per container, and calories.
- The user still enters **expiration date** and **quantity** (unchanged requirements).
- When nutrition is present, the calories field becomes read-only and shows the derived total, with an **Edit nutrition** link to the editor (9.5).
- **Servings per container is always shown as a prefilled, editable field** when nutrition exists. Show an "estimated" badge when `servingsBasis` is `computed`. Editing it sets `servingsBasis: 'user'` and live-updates the calories total. If it is empty, show an inline prompt ("How many servings are in this?"); the user may still save, producing an `incomplete` item.
- Attaching a barcode to an **existing** item: after lookup, confirm ("Replace calories with the scanned total?") before overwriting `calories`, name and nutrition. Do not change category on an existing item without asking.

### 9.3 Batch scan mode

- A "Keep scanning" toggle in the scanner. After each save the camera reopens for the next item.
- In batch mode the post-scan sheet is compact: name, expiration date, quantity, servings per container, Save.
- If the same barcode is scanned consecutively, prefill the previous expiration date and quantity 1. Otherwise do not prefill expiration dates.
- Existing duplicate detection and quantity merge apply as usual.

### 9.4 Resolution order and offline behavior

1. **Existing item:** find non-deleted items with the same canonical barcode that have `nutrition`; use the one with the latest `updatedAt` (its name, category and nutrition, including user edits). No network call.
2. **Products cache** (IndexedDB `products`, local only, never expires): use the cached nutrition and name/category hint.
3. **Lookup Lambda.** On `found`: write the result to the products cache and apply it. On `not_found`: open the form with the barcode attached and no nutrition (offer the manual editor). On `error`/network failure/offline: allow saving with `barcode` and `nutritionPending: true`.

Pending resolution: on the same triggers as sync (app online, window focus, visibility), look up items with `nutritionPending`. On success set `nutrition`, recompute `calories`, clear the flag, mark `syncPending`. On `not_found`, clear the flag. Multiple devices may resolve the same item; last-write-wins sync makes this harmless.

When the user corrects nutrition on an item, write the corrected `NutritionData` through to the products cache for that barcode. Other existing items with the same barcode are not changed.

### 9.5 Nutrition editor

A form for the item's nutrition, used for corrections, products not found, and manual entry. Fields: serving size (amount, unit, text), servings per container, and every registry nutrient grouped by macro / vitamin / mineral / other (per-serving values, blank = unknown). Saving marks edited keys in `edited`, sets `source: 'manual'` if there was no prior nutrition (otherwise keeps the source), recomputes `calories`, and writes through to the cache.

### 9.6 UI surfaces

- **Item list:** unchanged layout; add a small indicator for `incomplete` and `pending` states and a **Missing nutrition** filter (excludes Medicine). Tapping the item name or the indicator opens the detail view.
- **Item detail view:** a label-style panel with serving info, per-serving values with %DV (using registry daily values), the whole-item totals, and the data source with its attribution (see 12).
- **Dashboard:** keep "Total food" and its calorie total exactly as today. Add a nutrition card with protein, carbs, and fat totals (grams) and the coverage line ("based on X of Y items"), plus an expandable "All nutrients" list of every nutrient with a nonzero total. Add a metric selector (Calories / Protein / Carbs / Fat) to the existing "By category" breakdown; bars scale to the selected metric. The expiration timeline is unchanged.
- **Settings:** add a **Lookup endpoint** field (stored in `localStorage` alongside the sync endpoint; the shared secret is reused).

## 10. Category mapping

`category-map.ts`: an ordered list of keyword rules over the source category text (USDA `brandedFoodCategory`, OFF `categories_tags`); first match wins; default `Misc`. Never auto-select `Medicine`. Suggested rules (extend as needed, unit-test each):

- Nuts/Seeds: nut, seed, peanut butter
- Snack: chip, cracker, cookie, candy, bar, popcorn, pretzel
- Meal: soup, entree, frozen meal, pizza, prepared
- Meat/Beans: meat, poultry, fish, seafood, egg, bean, legume, tofu
- Grain: bread, cereal, rice, pasta, flour, tortilla, oat
- Fruit: fruit
- Veggie: vegetable, tomato, potato

The user can always change the prefilled category before saving.

## 11. Persistence, sync and validation

### 11.1 IndexedDB v2 to v3 (`repository.ts`)

- Create object store `products` (keyPath `barcode`): `{ barcode, nutrition, name, categoryHint?, cachedAt, lastUsedAt }`.
- Add a non-unique `barcode` index on `items`.
- No data rewrite of existing items. The migration must be idempotent and leave the natural-key index untouched.

### 11.2 Duplicates

The natural key (`name|category|expirationDate`) is unchanged. Additionally, treat an active item with the same `barcode` and `expirationDate` as a duplicate candidate and offer the existing quantity merge.

### 11.3 Sync protocol and server

- Extend `packages/core/src/types.ts` and `sync-validation.ts` (via `nutrition-validation.ts`): accept optional `barcode` (regex above), `nutrition` (structure per 6.1: `v` is 1, `source` is in the enum, keys in the registry, numbers finite and >= 0, `servingsPerContainer` in (0, 100000], strings length-capped, serialized size <= 4 KB) and `nutritionPending` (boolean). Reject malformed values with `400` as today; unknown nutrient keys are rejected.
- `services/aws/src/shared/db.ts`: persist and return the new attributes through the existing merge and last-write-wins logic, including tombstones. Verify that update expressions and item mappers carry them through.
- **Capacity constraint (important).** The table and GSI are provisioned at 12 RCU / 5 WCU each, and DynamoDB bills writes per 1 KB. Check the `ExpirationIndex` projection: it must **not** project `nutrition` (use `KEYS_ONLY` or an `INCLUDE` list of only what the digest needs). Keep the embedded object compact, and measure the sync write and scan cost with realistic data (around 50 items with about 1-2 KB of nutrition each) to confirm it stays within free-tier limits. If it does not, report the numbers rather than raising capacity silently.

## 12. Privacy and attribution

- Barcodes are sent to the Lookup Lambda, which forwards them to USDA and Open Food Facts. Update the footer text that currently says the pantry is stored privately on the device so it does not overstate privacy (e.g. mention that scanned barcodes are looked up online).
- Open Food Facts data is licensed under the ODbL and requires attribution: show "Data from Open Food Facts" with a link in the detail view when `source` is `off`, and in Settings/About. Credit USDA FoodData Central when `source` is `usda`.

## 13. Edge cases and expected behavior

| Case | Behavior |
|---|---|
| Invalid check digit / misread | Ignore; keep scanning |
| Not found in any source | Form opens with barcode attached; manual nutrition optional |
| One source down, other has hit | Return `found` |
| One source down, other missed | `error` (retryable); never claim not found |
| Offline scan | Save with `nutritionPending`; resolve later |
| Servings per container missing | Computed from weights; else inline prompt; else `incomplete` |
| Multi-packs and variety packs | Label serving info describes a single unit; user can correct servings |
| USDA all-caps names | Title-case; user can edit before saving |
| Same product, different expiration | Separate items; nutrition reused via lookup order 1 |
| User corrects nutrition | Item and products cache updated; future scans prefer the corrected item |
| Source returns IU for vitamin A/E | Drop the value with a warning |
| Unknown vs zero | Unknown keys omitted; zeros only when declared |
| Item category set to Medicine | Nutrition UI hidden; excluded from coverage |
| Camera denied / unavailable | Manual digits and photo fallbacks |
| Existing 49 items | Remain valid with no nutrition; shown as eligible-but-uncovered in coverage |
| Tombstoned items | Excluded from lookup-order step 1, totals and coverage |

## 14. Testing

Vitest (extend the existing suite; no AWS emulator or browser required):

- `barcode`: check digits, UPC-A/UPC-E/EAN-8/EAN-13/GTIN-14 canonicalization and variants, leading-zero matching, rejection cases.
- `nutrients` / unit conversion: g/mg/ug, vitamin D IU, dropped ambiguous IU, salt to sodium, kJ to kcal.
- `nutrition`: totals, null totals without servings, unknown-versus-zero handling, `nutritionState`, pantry totals across quantities and categories, coverage counts, display rounding.
- `nutrition-normalize`: USDA and OFF normalizers against **saved real response fixtures** for at least three products each (include one with a missing package weight and one with only per-100 g data), including servings computation and name cleanup.
- Winner selection: completeness scoring, USDA tie-break, weak-candidate handling, partial-failure status rules.
- `category-map`: each rule plus the `Misc` default and the never-`Medicine` rule.
- `nutrition-validation`: valid object, each rejection, size limit, and a sync request carrying the new fields.
- Lookup handler with mocked `fetch`: 401, 400, found, not found, retryable error, timeout.
- Repository migration v2 to v3 (using the existing test approach for IndexedDB if one exists; otherwise isolate the migration logic so it is testable).

Manual device QA (document results in the PR): iPhone installed PWA and Android Chrome PWA; online scan; offline scan with pending resolution; airplane-mode scanner startup (WASM loads from cache); permission denied; photo and manual-digit fallbacks; batch mode; attach barcode to an existing item; correct nutrition then rescan on a second device.

## 15. Implementation order

1. `core`: registry, types, barcode, nutrition math, category map, validation, normalizers (with fixtures and tests).
2. Lookup Lambda, SAM resources, SSM docs.
3. Sync validation and `db.ts` changes; check the GSI projection and capacity (section 11.3).
4. IndexedDB v3 migration, resolver, products cache, pending-resolution loop.
5. Scanner module and the Add/Edit flow (including batch mode and fallbacks).
6. Nutrition editor, detail view, dashboard widgets, list indicators and filter, Settings field, footer and attribution text.
7. README update (new function, SSM parameter, endpoint, setup steps); leave `SPEC.md` and `TRANSITION.md` as historical.

## 16. Acceptance criteria

- Scanning a barcode on iPhone and Android auto-fills name, category, servings and nutrition, and a saved item's calories equal the label's per-serving calories x servings per container.
- Dashboard shows protein/carbs/fat totals and every available micronutrient total, multiplying by quantity, with an accurate coverage line; existing calorie totals and all other dashboard behavior are unchanged.
- Items with unknown servings, no nutrition, or pending lookups never contribute fake zeros.
- Offline scanning works end to end, including decoder startup, and pending items resolve when back online.
- Corrections made on one device are reused by scans on another through the lookup order.
- Slack digest output is unchanged, and CSV behavior is untouched.
- Every added piece runs on free tiers; the DynamoDB capacity check in 11.3 is documented.
- All new unit tests pass and `npm run build` succeeds.
