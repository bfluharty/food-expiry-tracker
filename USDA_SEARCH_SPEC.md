# USDA Food Search: Implementation Spec

Status: approved design, ready for implementation.
Audience: the implementing agent.

## 0. Read this first

This feature builds on the nutrition features already implemented: the barcode lookup (`NUTRITION_SPEC.md`), the nutrition catalog, profiles and logging (`NUTRITION_TRACKING_SPEC.md`), and recipes (`RECIPES_SPEC.md`). Those specs are partly out of date (the catalog now has its own storage and foods no longer need pantry items). **Before writing code, read the current implementation** and map the names used below (`CatalogFood`, `NutritionData`, the nutrient registry, `category-map.ts`, the Lookup Lambda, the nutrition-side add/edit food forms, the lookup endpoint setting) onto what actually exists. Where this spec and the code disagree on the shape of an existing type, follow the code and adapt the additions.

Also read the known **duplicate `foodId` bug** write-up if it is available: this feature must never derive a food's identity from a computed key that can be empty (section 5.3).

## 1. Goal

Let the user add a catalog food that has no barcode (produce, bulk and other generic foods) by searching the USDA FoodData Central database in plain language, for example "gold potato" or "banana". The user picks a match, chooses a portion, and the form is populated with the name, category, serving and all nutrients that map to the app's nutrient registry. Nothing is saved until the user reviews and saves the form.

## 2. Non-goals (do not build)

- A Search USDA button anywhere in the **pantry** Add food or Edit food modals. Nutrition side only.
- A package weight or servings-per-container helper (that is a pantry concept).
- Text search of Branded foods (barcode lookup already covers packaged products) or FNDDS survey foods.
- Offline search, server-side caching, or persisted search history.
- Any change to the barcode lookup behavior, pantry code, the Slack digest or CSV code.
- Bulk import, searching by nutrient, or non-USDA sources.
- Paid services; everything must stay within free-tier limits.

## 3. Decisions already made

| Topic | Decision |
|---|---|
| Datasets | Foundation and SR Legacy together; Foundation ranked first; data-type badge on each result |
| Entry points | A **Search USDA** button on the nutrition-side Add food and Edit food forms only |
| Serving | After selecting a result, a portion picker with 100 g as the default plus USDA household portions; the chosen portion becomes the food's serving |
| Duplicates | If a non-deleted catalog food from the same USDA record exists, show "Already in your foods" and offer to open it |
| Identity | New USDA foods get a random UUID `id`; the USDA id is stored separately as `sourceId` |
| Name | USDA description as-is, editable |
| Category | Mapped from the USDA food category with the existing keyword rules (plus USDA-specific keywords), editable; never Medicine |
| Search behavior | Runs on Enter or tap, not per keystroke; 25 results per page; Load more |
| Backend | Extend the existing Lookup Lambda; same secret and USDA key; no new infrastructure |
| Review | Nothing saved until the form is saved; nutrition can be reviewed in the existing nutrition editor first |

## 4. User flow

### 4.1 Add food (nutrition side)

1. In the Add food form, the user taps **Search USDA** (placed next to or under the name field).
2. A **Search USDA** modal opens (4.3). The user searches, selects a result, and chooses a portion.
3. The modal closes and the Add food form is populated: name, category (if the form has one), serving, and nutrition (`source: usda`, `sourceId`, `dataType`).
4. The user can open the existing **add/edit nutrition** view to review and adjust values, then saves the form as usual. Cancelling the form discards everything.

### 4.2 Edit food (nutrition side)

- The Edit food form gets the same **Search USDA** button.
- If the food already has nutrition values, selecting a result first asks for confirmation: "Replace this food's serving and nutrition with the USDA values?" (Cancel keeps the form unchanged.)
- On confirm, replace **serving and nutrition only**. Leave the name and category unchanged (the user can edit them). Reset `edited` to empty and set `source`, `sourceId`, `dataType` and `fetchedAt` from the new selection.
- Nothing is saved until the form is saved. Past log entries are unaffected (they hold snapshots).

### 4.3 Search USDA modal

- Search box and a **Search** button; Enter also submits. Trim input; require 2 to 100 characters. Do **not** search per keystroke (protects the USDA rate limit).
- Results list, 25 per page, with **Load more** for further pages. Each row shows: description, a badge (**Foundation** or **SR Legacy**), the USDA food category, and a **View on USDA** link (`https://fdc.nal.usda.gov/food-details/<fdcId>/nutrients`, opens a new tab with `rel="noopener noreferrer"`).
- Foundation results are listed ahead of SR Legacy results within each page, preserving the relevance order otherwise.
- Starting a new search resets the list and page.
- States: initial hint text; loading; no results ("No matches. Try fewer or different words."); error with **Retry**; offline ("Search needs an internet connection."); rate limited ("USDA search is busy. Try again in a few minutes."); lookup endpoint not configured ("Set the lookup endpoint in Settings.").
- Tapping a result loads its details (spinner in the modal, other rows disabled), then shows the **portion step** (4.4). Closing the modal during a load aborts the request.

### 4.4 Portion step

- Shows the selected food's name and a list of selectable portions:
  - **100 g** (default, always present).
  - Each USDA household portion that has a positive gram weight and a usable label, for example "1 medium (118 g)".
- On **Use this food**, the chosen portion defines the food's serving (5.2), and per-serving nutrient values are the per-100 g values scaled by `gramWeight / 100`.
- Duplicate check (**Add food only**): before closing, if a non-deleted catalog food has `nutrition.source = usda` and `nutrition.sourceId` equal to this `fdcId`, show "Already in your foods: <name>" with **Open existing** (navigates to that food's edit form) and **Cancel**. Deleted foods are ignored by this check. Do not offer to create a second copy.

## 5. Data model

### 5.1 Additions to the existing types

- `NutritionData` already has `source` (`'usda' | 'off' | 'manual'`) and `sourceId`. Add an optional `dataType?: 'Foundation' | 'SR Legacy' | 'Branded'` (barcode-sourced foods may leave it unset). Extend validation to accept it; existing data stays valid.
- No `servingsPerContainer` or `netWeight` is set for these foods (they do not apply on the nutrition side).
- `sourceId` for USDA foods is the FoodData Central id as a string.
- Because validation also runs on the backend, **deploy the backend validation change before releasing the client change**.

### 5.2 Resulting food

```ts
{
  id: <random UUID>,                          // see 5.3
  name: <USDA description, trimmed to the existing name limit>,
  category: <mapped category, if the form has one>,
  barcode: undefined,
  nutrition: {
    v: 1,
    source: 'usda',
    sourceId: String(fdcId),
    dataType: 'Foundation' | 'SR Legacy',
    fetchedAt: <ISO now>,
    serving: {
      // 100 g default:
      amount: 100, unit: 'g', gramWeight: 100, text: '100 g'
      // household portion:
      //   amount: portion.amount, unit: 'other', gramWeight: portion.gramWeight,
      //   text: '<label> (<gramWeight> g)'
    },
    perServing: { [nutrientKey]: number },      // per-100 g value x gramWeight / 100, 3 decimals
    edited: []
  }
}
```

Portion labels: prefer `portionDescription` when present and meaningful; otherwise build from `amount`, the measure unit name/abbreviation and `modifier`. Ignore placeholder values ("Quantity not specified", an "undetermined" measure unit) and numeric-only modifier codes. Skip portions without a usable label or a positive `gramWeight`. The text always ends with the gram weight in parentheses. Verify real response shapes against fixtures (section 10); they differ between Foundation and SR Legacy.

### 5.3 Identity (important)

New USDA foods get `id = crypto.randomUUID()`. **Do not use the deterministic ID function** (the barcode or name-based one) for this path, and do not interpolate possibly-empty values into any ID key. If the existing add path always calls an ID helper, branch so foods without a barcode that originate here use a random UUID. Duplicate prevention is done by the `sourceId` check in 4.4, not by identity hashing.

## 6. Nutrient mapping

Build a pure, unit-tested function in `packages/core` (for example `normalizeUsdaGenericFood(json)`) that turns a USDA food-details response into per-100 g values keyed by the app's nutrient registry.

- Source data: the details response's `foodNutrients[]`, each with a nutrient (`id`, `number`, `name`, `unitName`) and an `amount` **per 100 g**.
- **Match by USDA nutrient number first, then by exact nutrient name** (case-insensitive) as a fallback, using lists stored on each registry entry (extend the existing `usda` mappings used by barcode lookup; they may need more candidates for Foundation and SR Legacy). A registry key may list several numbers/names in priority order; the first one present wins. Never sum alternatives.
- **Calories:** prefer plain Energy in kcal; if absent, fall back to the Atwater energy entries (general factors, then specific factors); if no kcal at all, convert kJ by dividing by 4.184; otherwise calories stay unknown. (As far as I know Foundation foods often carry energy only under the Atwater entries; confirm against fixtures.)
- Starting hints to verify (nutrient number, subject to confirmation against real responses): energy kcal 208 (fallbacks 957, 958), protein 203, total fat 204 ("Total lipid (fat)"), carbohydrate by difference 205 ("Carbohydrate, by difference"), total dietary fiber 291, total sugars 269 (or 269.3 depending on release), sodium 307, cholesterol 601, saturated fat 606, trans fat 605, monounsaturated 645, polyunsaturated 646, calcium 301, iron 303, potassium 306, vitamin D (D2 + D3) 328 in ug, and the fatty acids ALA, EPA, DHA and LA by their own numbers. Build the complete mapping for every registry nutrient from real Foundation and SR Legacy responses and keep those responses as fixtures.
- **Units:** convert to the registry's canonical units (g, mg, ug, kcal). Apply the existing unit rules (for example vitamin D IU / 40 = ug; drop ambiguous IU values such as vitamin A or E and report a warning).
- **Unknown vs zero:** a nutrient absent from the response, or with no amount, is unknown and is omitted. `0` is stored only when the source gives 0. Do not synthesize or estimate values. Added sugars, trans fat and some others are frequently missing from these datasets; that is expected.
- If the response yields no mappable nutrients, treat the food as unusable (section 9).
- **Category hint:** from the USDA food category via the existing `category-map.ts` rules plus USDA-specific keywords (for example fruits and fruit juices to Fruit; vegetables and vegetable products to Veggie; legumes to Meat/Beans; nut and seed products to Nuts/Seeds; cereal grains, pasta and baked products to Grain; snacks and sweets to Snack; soups, sauces and gravies to Meal). First match wins; default Misc; never Medicine. Skip category mapping entirely if the nutrition-side form has no category field.

## 7. Backend (extend the Lookup Lambda)

(Verify endpoints and fields against the live FoodData Central API documentation before building; the notes are from general knowledge.)

- Keep the existing barcode behavior on the root path unchanged. Add two routes on the same Function URL, dispatched on `rawPath`: `POST /usda/search` and `POST /usda/food`. Same `x-api-key` check (reuse the constant-time comparison), same CORS, same cached secrets, same USDA key.
- Upstream calls (the Lambda already makes USDA calls for barcodes; reuse that helper): the food search endpoint (POST) and the food details endpoint (GET by FDC id). 8 second abort timeout per upstream call. Handle `429` and 5xx as retryable errors.
- Do not log query text. Log only action, result counts, status and timing.
- No DynamoDB access, no new table, no capacity changes. Reserved concurrency stays as configured.

### 7.1 `POST /usda/search`

Request: `{ "query": string (2-100 chars after trim), "page": integer >= 1 (default 1, max 20) }`.

Upstream search: data types `Foundation` and `SR Legacy`, `pageSize` 25, `pageNumber` = `page`. Within the returned page, stably move Foundation results ahead of SR Legacy results. Check result quality with representative queries (banana, gold potato, chicken breast, olive oil) and, if ordering is poor, evaluate the API's data-type sort option and report what you chose.

Response:

```jsonc
{ "status": "ok", "page": 1, "total": 123, "hasMore": true,
  "results": [ { "fdcId": 2346403, "description": "Potatoes, gold, without skin, raw",
                 "dataType": "Foundation", "category": "Vegetables and Vegetable Products" } ] }
```

Errors: `400` malformed or invalid input, `401` bad key, and `{ "status": "error", "retryable": true, "reason": "rate_limited" | "upstream" | "timeout" }` for upstream problems. No results is `status: ok` with an empty `results` array.

### 7.2 `POST /usda/food`

Request: `{ "fdcId": positive integer }`. Fetch the details and reject (`400`/`not_found`) any food whose data type is not Foundation or SR Legacy.

Response:

```jsonc
{ "status": "found",
  "food": { "fdcId": 2346403, "name": "Potatoes, gold, without skin, raw",
            "dataType": "Foundation", "categoryHint": "Veggie",
            "per100g": { "calories": 76, "protein": 1.8 /* registry keys only */ },
            "portions": [ { "text": "1 medium (213 g)", "gramWeight": 213 } ],
            "warnings": [] } }
```

The Lambda returns per-100 g values and the cleaned portion list; the **client** scales to the chosen portion, so a single details request is enough.

## 8. Client behavior

- New module for the Search USDA modal; the API client reuses the existing lookup endpoint and secret settings.
- In-memory only caching: search results per query and page, and details per `fdcId`, for the session. Nothing persisted.
- Disable the Search button while a request is running; ignore stale responses from a previous query.
- Mobile: full-screen modal with a sticky search box; keyboard Enter submits; Esc or the close control dismisses; focus returns to the Search USDA button.
- Show attribution wherever nutrition is displayed for a USDA food: "Source: USDA FoodData Central (Foundation or SR Legacy)" with a link to `https://fdc.nal.usda.gov/food-details/<sourceId>/nutrients`. USDA data is public domain; no license text is required.
- Update the privacy footer text so it covers search terms being sent to the lookup service and on to USDA.

## 9. Edge cases

| Case | Behavior |
|---|---|
| Query under 2 or over 100 chars | Search disabled with a hint; server also rejects |
| No results | Empty-state message |
| USDA down or timeout | Retryable error with Retry |
| USDA rate limit | Specific "busy" message; no automatic retry loop |
| Offline | Offline message; no request |
| Lookup endpoint not configured | Message pointing to Settings |
| Food with no mappable nutrients | Do not populate the form; show "USDA has no nutrient data for this food" |
| Food with nutrients but no calories | Populate; calories remain unknown (not zero) |
| No usable household portions | Portion step shows only 100 g |
| Portion with missing or zero gram weight, or placeholder label | Skipped |
| Selecting while a details request is running | Rows disabled until it finishes or fails |
| Modal closed mid-request | Request aborted; form unchanged |
| Already in catalog (Add food) | "Already in your foods" with Open existing; no duplicate created |
| Matching catalog food is deleted | Ignored by the duplicate check |
| Edit food with existing nutrition | Confirmation before replacing serving and nutrition |
| Edit food | Name and category left unchanged |
| Name longer than the existing limit | Trimmed to the limit |
| Ambiguous IU units | Value dropped with a warning |
| New search while results are loading | Older response ignored |
| User cancels the form after populating | Nothing saved |
| Medicine category | Not set by this feature |

## 10. Testing

Vitest (no AWS emulator or browser required), with **saved real USDA responses as fixtures**: at least two Foundation foods (for example a raw fruit and a raw vegetable), two SR Legacy foods (one cooked), one food whose energy appears only under Atwater entries, one with no household portions, and one with numeric-coded or placeholder portion modifiers.

- Normalizer: number-then-name matching, priority order per nutrient, energy fallbacks including kJ conversion, unit conversion and dropped IU, unknown vs zero, no-nutrient result, 3-decimal scaling from per-100 g to a chosen portion.
- Portion label building and filtering; the 100 g default.
- Category mapping, including USDA category strings, the Misc default and the never-Medicine rule.
- Duplicate check by `sourceId` (including ignoring deleted foods).
- Validation of `dataType` and unchanged validity of existing foods.
- Lookup handler tests with mocked `fetch`: auth failure, bad input, search ok, empty results, `429`, timeout, details ok, wrong data type, not found; confirm query text is not logged and the existing barcode route still works.

Manual QA (record in the PR): banana, gold potato, olive oil, chicken breast (cooked); portion choice changes per-serving values correctly; Add food and Edit food flows including the overwrite confirmation; duplicate "Open existing"; offline and unconfigured-endpoint messages; a long query; mobile layout.

## 11. Implementation order

1. Core: registry mapping extensions, `normalizeUsdaGenericFood`, portion helpers, category rules, validation for `dataType` (with fixtures and tests).
2. Lookup Lambda routes `/usda/search` and `/usda/food`, with handler tests; deploy the backend validation change first.
3. Client API wrapper, Search USDA modal and portion step.
4. Wire into the nutrition-side Add food and Edit food forms (population, overwrite confirmation, duplicate check, random ID).
5. Attribution, privacy text, README updates (new routes, usage notes, rate-limit note).

## 12. Acceptance criteria

- On the nutrition-side Add food form, typing "banana" and searching returns USDA Foundation and SR Legacy matches with badges and View on USDA links; selecting one and a portion returns to the form with name, category, serving and mapped nutrients populated, and saving creates a catalog food with a random ID.
- Per-serving values equal the USDA per-100 g values scaled by the chosen portion's gram weight, in the registry's canonical units; unknown nutrients stay unknown.
- Selecting a food already in the catalog (same USDA id, not deleted) shows "Already in your foods" and opens the existing food instead of creating another.
- Edit food can refresh serving and nutrition from USDA after confirmation, leaving name and category untouched.
- The pantry modals, barcode lookup, Slack digest and existing data are unaffected.
- Search never fires per keystroke, and failures (offline, rate limit, upstream error, no results) show clear messages.
- No new AWS resources or capacity changes are required; usage stays within free-tier limits.
- `npm test` and `npm run build` pass.
