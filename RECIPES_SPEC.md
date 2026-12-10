# Recipes: Implementation Spec

Status: approved design, ready for implementation.
Audience: the implementing agent.

## 0. Read this first

This feature builds on the nutrition tracking feature (profiles, goals, food catalog, daily logging, nutrition sync) described in `NUTRITION_TRACKING_SPEC.md`, which is implemented. **That spec is partly out of date:** the food catalog now has its own separate storage and foods no longer need to come from pantry items. Before writing code, read the current implementation and map the names used below (`CatalogFood`, `NutritionData`, `LogEntry`, `/nutrition-sync`, `NutritionDataV1`, the nutrient registry, the Log modal) onto what actually exists. Where this spec and the code disagree on the shape of an existing type, follow the code and adapt the additions below to it.

## 1. Goal

A **recipe** is a named combination of catalog foods, each with a number of servings, plus how many servings the whole recipe makes. The user can log a recipe from the Nutrition tab by choosing it and entering how many servings they ate; the app computes the nutrients from the ingredients. This removes the toil of logging many individual foods repeatedly.

Recipes never touch the pantry or its quantities.

## 2. Non-goals (do not build)

- Recipes inside recipes deeper than the implementation supports: nesting is allowed (see section 4.1), but cycles are rejected.
- Skipping or swapping ingredients at log time (edit the recipe, or make a variant).
- Per-profile recipes: recipes are household-wide, like the catalog.
- Instructions, steps, photos, tags, or ingredient units other than servings of a catalog food or recipe.
- Any link between recipes and pantry items.
- Creating catalog foods inside the recipe editor beyond whatever the existing catalog flow already provides.

## 3. Decisions already made

| Topic | Decision |
|---|---|
| Ingredients | Catalog foods or other recipes, each with a number of servings of that food/recipe |
| Recipe yield | The recipe declares how many servings it makes; logging takes a number of servings of the recipe |
| Calculation | Per recipe serving = sum over ingredients of (food per-serving nutrition x ingredient servings) divided by recipe servings |
| History | Log entries snapshot totals at logging time; later recipe or food edits never change past entries |
| Ownership | Household-wide |
| Where it lives | Foods / Recipes toggle in the existing Log modal |
| Deleting | Tombstone; history unaffected |
| Missing nutrient data | Recorded as `partial` metadata on the entry; never silently counted as zero; no UI indicator or notice |
| Sync | One more record type in the existing nutrition sync, no capacity changes |
| Copy | Past recipe entries get Copy like food entries: same servings, logged to today, nutrients recalculated from the current recipe; the original entry is unchanged |
| Entry details | Tapping a recipe entry opens its ingredients and servings with an option to view/edit the recipe; Edit servings and Delete remain separate entry actions |
| Logging preview | No nutrient preview when logging a recipe; a View recipe link instead, as in the food logging flow |

## 4. Data model

### 4.1 Recipe

```ts
interface Recipe {
  id: string;                       // UUID
  name: string;                     // 1-80 chars, unique case-insensitively among non-deleted recipes
  servings: number;                 // what the recipe makes: > 0, <= 100, at most 5 decimals
  ingredients: RecipeIngredient[];  // 1 to 30 entries, no repeated ingredient id
  createdAt: string;                // ISO
  updatedAt: string;                // ISO, last-write-wins
  deletedAt?: string;               // tombstone
}

interface RecipeIngredient {
  foodId?: string;                  // catalog food id
  recipeId?: string;                // recipe id; exactly one of foodId/recipeId is present
  servings: number;                 // > 0, <= 1000, at most 5 decimals; for recipeId, servings of that recipe
}
```

Catalog foods and recipes can be soft-deleted, but the records (including nutrition and ingredients) are retained, so ingredient references never dangle. A reference may be temporarily unresolvable on a device that has not yet synced that food or recipe (see section 7). Recipe cycles are rejected on save and treated as unresolved during calculation.

### 4.2 Log entry additions

Existing log entries reference a food. Extend the entry type, keeping existing entries valid without migration:

```ts
interface LogEntry {
  // existing fields unchanged
  recipeId?: string;               // present for recipe entries; foodId is omitted then
  partial?: NutrientKey[];         // metadata only, not displayed: nutrients whose total understates because some ingredient lacked data
}
```

- Exactly one of `foodId` or `recipeId` must be present (validation rule). Recipe entries omit `foodId` entirely; no synthetic food id is invented for recipes, and existing food entries are untouched.
- For recipe entries, `foodName` holds the **recipe name snapshot**; `totals` holds the snapshot of nutrients consumed (per-serving x servings logged); no ingredient list is stored on the entry.
- Editing a recipe entry changes `servings` only: scale `totals` by `newServings / oldServings`, as for food entries. `partial` is unchanged.

## 5. Calculation (`packages/core`, pure and unit-tested)

```ts
recipePerServing(recipe, foodsById, recipesById?): {
  perServing: Partial<Record<NutrientKey, number>>;
  partial: NutrientKey[];
  unresolved: string[];            // food/recipe ids not present locally, or cycle members
}
```

For each nutrient key in the registry:

1. Over the ingredients that report that key, sum `per-serving value x ingredient servings`. A food ingredient's per-serving value is `food.nutrition.perServing[key]`; a recipe ingredient's is the sub-recipe's computed `perServing[key]` (computed recursively).
2. If **no** ingredient reports the key, the key is unknown for the recipe and is omitted (never 0).
3. If **some but not all** ingredients report it, or a reporting sub-recipe marks the key `partial`, the sum is still used but the key is added to `partial`.
4. Divide each sum by `recipe.servings` and round to 3 decimals.

If any ingredient is unresolved (missing food/recipe, or a cycle), the result is not usable: return it with `unresolved` filled and the UI blocks logging (section 6.3). A recipe whose `perServing` is empty cannot be logged.

When a recipe entry is logged, `totals = recipePerServing.perServing x servingsLogged` (rounded to 3 decimals) and `partial = recipePerServing.partial`.


## 6. Client behavior

### 6.1 Log modal: Foods | Recipes

- Add a **Foods | Recipes** toggle at the top of the existing Log modal. Foods behaves exactly as today.
- **Recipes tab:** search box (case-insensitive name substring), a **Add recipe** button, and a list of non-deleted recipes. Each row shows the name, ingredient count, and calories per serving, with **Edit** and **Delete** row actions. Delete asks for confirmation and writes a tombstone.
- The **Recent** list (this profile's last 20 distinct items) may include recipes, shown with a small "Recipe" badge.
- Empty state: "No recipes yet. Add one to log meals in one step."

### 6.2 Recipe editor

Opened from **+ Add recipe** or **Edit**:

- Fields: name, **Makes (servings)**, and an ingredient list.
- **Add ingredient** opens a search listing both catalog foods and other recipes (the recipe being edited is excluded); choosing one adds a row with a servings input (decimal, default 1). For a recipe ingredient, servings means servings of that recipe. Adding an item already in the recipe is blocked with a message ("Already in this recipe; edit its servings").
- Rows can be edited or removed. Ingredient rows show a "Recipe" badge for recipe ingredients.
- A live preview shows per-serving calories, protein, carbs and fat.
- Save validates: name present and unique, servings valid, 1 to 30 ingredients with valid amounts, each ingredient referencing exactly one food or recipe, and no recipe cycles (direct or transitive). Saving bumps `updatedAt` and sets `syncPending`.
- Editing a recipe affects future logs only.

### 6.3 Logging a recipe

1. Selecting a recipe shows the servings step already used for foods: servings input (decimal, stepper, chips 1/2, 1, 1 1/2, 2), date (default: the day being viewed), and a **View recipe** link, consistent with the food logging flow. There is no nutrient preview on this step. **View recipe** opens the recipe details view (6.5).
2. If `unresolved` is not empty, disable **Log** and show "Waiting for ingredients to sync" with a retry that triggers nutrition sync.
3. If the recipe has no nutrition data at all, disable **Log** with an explanation.
4. **Log** creates the entry per section 4.2.

The Nutrition tab's day entries list shows recipe entries by name with servings and a "Recipe" badge. Tapping a recipe entry opens the recipe details view for that entry (6.5). **Copy** (6.6), **Edit servings** and **Delete** are separate entry actions, available wherever the equivalent actions exist for food entries; tapping a food entry behaves as it does today. Nothing in this flow changes pantry quantities.

### 6.4 Local storage

Add a `recipes` object store (keyPath `id`, index on lower-cased `name`) by bumping the IndexedDB version after the current one; the upgrade must be idempotent and leave all existing stores unchanged. Recipes carry `syncPending` like other synced records. Include recipes in the JSON backup export, and in import (validate, merge by `id` with last-write-wins on `updatedAt`, reject the whole file on any validation error).

### 6.5 Recipe details view

One shared view, opened by tapping a recipe entry and by the **View recipe** link in the logging flow.

- Shows the recipe name, "Makes N servings", and the ingredient list with each ingredient's name and servings (foods resolved from the catalog by `foodId`, recipes by `recipeId`, badged "Recipe"). When opened from an entry it also shows the entry's logged servings.
- Offers an **Edit recipe** action that opens the recipe editor (6.2).
- Entries do not store ingredients, so the list shows the recipe **as it is now**; if the recipe was edited after the entry was logged, the ingredients may differ from what was eaten. The entry's nutrient totals are unaffected.
- An ingredient whose food or recipe is not yet synced shows a placeholder ("Ingredient not synced yet") instead of a name.
- If the recipe has been deleted, an entry's details show the saved name, servings and nutrient snapshot with a note that the recipe no longer exists, and no **Edit recipe** action.
- This view contains no servings editing or delete; those are separate entry actions (6.3).

### 6.6 Copy

- Past recipe entries get **Copy**, with the same availability and placement as the existing food-entry Copy action.
- Copy creates a **new** entry (new id, `loggedAt` now, `date` = today in America/New_York) with the same servings as the source entry. The original entry is never changed. The new entry is marked `syncPending` and obeys the exactly-one-of `foodId` / `recipeId` rule.
- For a recipe that still exists, nutrients are calculated fresh from the **current** recipe (`recipePerServing x servings`, with `partial` recomputed), consistent with how food Copy uses current values. Confirm against the existing food Copy implementation and keep the two behaviors consistent.
- If the recipe has been **deleted**, Copy duplicates the source entry's saved snapshot (`recipeId`, `foodName`, `servings`, `totals`, `partial`) dated today. Details for such an entry follow the deleted-recipe case in 6.5.
- If the recipe exists but has unresolved ingredients, Copy is disabled with "Waiting for ingredients to sync" and a retry. If it has no usable nutrition, Copy is disabled with an explanation. Both match the logging rules in 6.3.

## 7. Sync and backend

- Add a `recipes` record type to the existing `/nutrition-sync` route with its own cursor, always pulled by every device (like the catalog), at most 100 changes per request and paged pulls like the other types.
- Storage: items in `NutritionDataV1` with `pk = RECIPE`, `sk = <recipeId>`; the existing `ByUpdated` index covers incremental pulls. Tombstones use the same 90-day `expiresAt` TTL as other tombstoned records.
- Conflict policy: last-write-wins per recipe on `updatedAt` (the whole recipe record). Document in the README that concurrent edits to one recipe on two devices keep the later edit.
- Validation (extend the existing nutrition validation): recipe id format, name length, servings ranges, 1 to 30 ingredients, each ingredient with exactly one of `foodId`/`recipeId` and no repeated ingredient id, amounts and decimals within limits, serialized record <= 4 KB; log entries must have exactly one of `foodId` or `recipeId`, and `partial` (if present) must contain only registry keys.
- Capacity: a few dozen small records. No change to the capacity plan; do re-check that nothing in the plan is exceeded.
- Ingredient references are resolved on the client. When a recipe arrives before a food or sub-recipe it references, the recipe is stored and `unresolved` is reported until the reference syncs; nothing is dropped.

## 8. Edge cases

| Case | Behavior |
|---|---|
| Ingredient food not yet synced locally | Recipe listed with a warning; logging disabled until it resolves |
| Ingredient lacks a nutrient another reports | Total uses reported values; the nutrient is recorded in the entry's `partial` metadata (no UI indicator) |
| No ingredient reports a nutrient | Omitted from the entry; shows as unknown, not zero |
| Catalog food corrected later | Direct food entries and entries for recipes containing the food (directly or nested) recompute from current values; entries whose recipe has unresolved ingredients keep their stored totals |
| Recipe edited or yield changed later | Non-deleted log entries for the recipe and any recipes containing it recompute from current ingredients; deleted recipes keep their snapshot |
| Recipe deleted | Tombstone; past entries keep their name snapshot and totals |
| Duplicate recipe name | Rejected on save |
| Same food added twice | Blocked; user edits the existing row |
| Recipe used as an ingredient | Allowed; its `servings` count servings of that recipe; deleting it warns that dependent recipes keep working |
| Recipe cycle (direct or through other recipes) | Rejected on save; if one arises anyway (e.g. sync conflict), it counts as unresolved and blocks logging |
| Recipe yield or ingredient amount zero or negative | Rejected in the UI and by validation |
| Recipe with no usable nutrition | Savable, not loggable |
| Two devices edit one recipe | Last write wins for the whole recipe |
| Backdated recipe entry | Same rules as foods: any past date, never future |
| Existing food entries | Untouched; no migration |
| Copy a recipe entry | New entry dated today with the same servings; nutrients recalculated from the current recipe; original unchanged |
| Copy a recipe entry whose recipe was deleted | Copies the saved snapshot (name, servings, totals, partial); original unchanged |
| Copy when ingredients are unresolved or the recipe has no usable nutrition | Copy disabled with an explanation, as for logging |
| Open details of an entry whose recipe was deleted | Saved name, servings and nutrient snapshot with a note; no Edit recipe action |
| Recipe edited after an entry was logged | Details show the recipe as it is now; the entry's nutrient totals stay as logged |

## 9. Testing

Vitest, core logic without a browser or AWS emulator:

- `recipePerServing`: sums and division by yield, fractional servings, partial detection, unknown vs zero, unresolved ingredients, rounding, nested recipe ingredients, unresolved propagation from sub-recipes, and cycle handling.
- Recipe validation: names, uniqueness, ingredient limits, exactly-one-of `foodId`/`recipeId`, duplicate ingredient ids, amount and decimal ranges, size limit.
- Log entry validation for the new shape (exactly one of `foodId` and `recipeId`, `partial` keys) and that existing entries still validate.
- Recipe entry creation and servings-edit scaling.
- Copy: food entry copy unchanged; recipe entry copy uses the current recipe, keeps servings, dates to today, gets a new id and leaves the original untouched; deleted-recipe fallback copies the snapshot; exactly-one-of rule holds on copies; copy is blocked for unresolved ingredients.
- Handler tests for the `recipes` record type in `/nutrition-sync`: auth, last-write-wins, tombstones, cursors and paging.
- IndexedDB upgrade for the `recipes` store; backup export/import round-trip including recipes.

Manual QA (record in the PR): create, edit and delete a recipe; log it with fractional servings; verify a past entry is unchanged after editing the recipe and after correcting an ingredient food; a recipe containing an ingredient that lacks a nutrient records `partial` on the entry with no UI indicator; Copy of a past recipe entry (recipe unchanged, recipe edited, recipe deleted); recipe entry details and the View recipe link; two-device sync of a new recipe, including the case where the food arrives later.

## 10. Implementation order

1. Core types, `recipePerServing`, validation, updated coverage (with tests).
2. IndexedDB `recipes` store and backup support.
3. Recipe editor and the Recipes tab in the Log modal.
4. Logging flow (with the View recipe link), recipe details view, entry display, Copy, and servings edit/delete for recipe entries.
5. Backend `recipes` record type in `/nutrition-sync`, validation, README notes.
6. Client sync wiring and QA.

## 11. Acceptance criteria

- A user can create a recipe from catalog foods with per-ingredient servings and a yield, edit it, and delete it.
- Logging a recipe with N servings records one entry whose nutrients equal the ingredient sums divided by the yield, multiplied by N, and updates the day's totals and statuses immediately.
- Past entries never change when recipes or foods are later edited or deleted.
- Tapping a recipe entry shows its ingredients and their servings with an option to view/edit the recipe; Edit servings and Delete remain separate entry actions; the logging step offers a View recipe link and no nutrient preview.
- Copy works on past recipe entries as it does for food entries: same servings, logged to today, recalculated from the current recipe (or the saved snapshot if the recipe was deleted), original unchanged.
- Missing ingredient data is never counted as zero and is recorded in the entry's `partial` metadata; no new UI indicator or notice is shown.
- Recipes sync between devices, are shared by all profiles, and are included in the JSON backup.
- Pantry data is never read or changed by any recipe action.
- `npm test` and `npm run build` pass, and AWS usage stays within the documented free-tier plan.
