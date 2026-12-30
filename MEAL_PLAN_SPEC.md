# Meal Planner: Implementation Spec

Status: approved design, ready for implementation. This is **spec 2 of 2**; implement `RECIPES_UPGRADE_SPEC.md` first (it provides the Recipes page, recipe detail page, cuisine and type fields, and the bottom-nav change).
Audience: the implementing agent.

## 0. Read this first

This builds on the implemented nutrition features (catalog, profiles, logging, recipes) and on the recipes upgrade spec. Several earlier specs are partly out of date. **Before writing code, read the current implementation** and map the names used here (`Recipe`, `CatalogFood`, the Log modal and its servings step, `/nutrition-sync`, `NutritionDataV1`, the sync cursors, the IndexedDB stores, the bottom navigation, the recipe detail page) onto what exists. Where this spec and the code disagree on the shape of an existing type, follow the code and adapt.

## 1. Goal

A household-wide **meal plan**: the family decides what to eat on which day. The Plan tab shows a week at a time with four slots per day (Breakfast, Lunch, Dinner, Snack). Each slot holds any number of planned items: recipes, individual catalog foods, or free-text notes (for example "eating out"). From a planned item, the current profile can log what they actually ate in one step.

Planning never changes the pantry and never logs anything automatically.

## 2. Non-goals (do not build)

- Shopping lists, ingredient aggregation, or any comparison with the pantry or expiry dates.
- Per-profile plans, or a "planned nutrition vs my targets" projection.
- A "done/logged" state on planned items (logging creates a normal entry and leaves the plan unchanged).
- Copying a whole day or week, drag-and-drop, recurring meals, reminders or notifications, leftovers tracking.
- Changes to the Slack digest, CSV code, or pantry code.
- Paid services; everything must stay within AWS free-tier limits.

## 3. Decisions already made

| Topic | Decision |
|---|---|
| Scope | Household-wide plan shared by all profiles and devices |
| Slots | Fixed: Breakfast, Lunch, Dinner, Snack; each holds multiple items |
| Plannable items | Recipes, catalog foods, free-text notes |
| Recipe Type | Only a hint when picking a recipe for a slot, with a toggle to show all |
| Servings | Planned servings are informational (household total); default for a recipe is its yield, for a food 1 |
| Logging from the plan | A **Log** action per recipe/food item opens the existing Log servings step for the current profile (default 1 serving) and creates a normal log entry |
| Week | Starts Sunday; dates in America/New_York; any past or future week can be viewed |
| History | Past plans kept indefinitely (optional retention knob, disabled by default) |
| Navigation | A **Plan** button added to the bottom nav next to Recipes |
| Sync | One more record type in the existing nutrition sync; no capacity changes |

## 4. Data model

```ts
type PlanSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

interface PlanEntry {
  id: string;                 // UUID
  date: string;               // YYYY-MM-DD, America/New_York; past or future
  slot: PlanSlot;
  kind: 'recipe' | 'food' | 'note';
  recipeId?: string;          // kind = recipe
  foodId?: string;            // kind = food
  name?: string;              // snapshot of the recipe/food name (kind recipe or food)
  note?: string;              // kind = note: 1-120 chars
  servings?: number;          // kind recipe/food: > 0, <= 100, at most 2 decimals; absent for notes
  createdAt: string;          // ISO
  updatedAt: string;          // ISO, last-write-wins
  deletedAt?: string;         // tombstone
}
```

Rules:

- `kind: 'recipe'` requires `recipeId`, `name` and `servings`; `kind: 'food'` requires `foodId`, `name` and `servings`; `kind: 'note'` requires `note` and none of the others. Exactly the fields for the kind; anything else is rejected by validation.
- Display name is the **live** recipe/food name when it resolves and is not deleted; otherwise the stored `name` snapshot. A planned item whose recipe or food is deleted shows the snapshot name muted with "(deleted)".
- Within a slot, items are ordered by `createdAt` ascending. There is no manual reordering.
- Duplicates are allowed (the same recipe twice in a slot).
- No profile id: the plan is household-wide.

## 5. Storage, sync and backend

- **IndexedDB:** add a `planEntries` object store (keyPath `id`, index on `date`) by bumping the database version after the current one; idempotent upgrade; records carry `syncPending`.
- **Sync:** add a `planEntries` record type to the existing `/nutrition-sync` route with its own cursor, pulled by every device (like the catalog and recipes), at most 100 changes per request and paged pulls (200 per page) like the other types. Last-write-wins per entry on `updatedAt`.
- **Table:** items in `NutritionDataV1` with `pk = PLAN`, `sk = <date>#<id>`; incremental pulls use the existing `ByUpdated` index. Deletes are tombstones with the same 90-day `expiresAt` TTL as other tombstoned records.
- **Retention knob:** add `PLAN_RETENTION_MONTHS` (default `0` = disabled) following the same pattern as `LOG_RETENTION_MONTHS`: when greater than zero the server sets `expiresAt` on plan writes based on the entry date, and clients drop older local entries. Document it in the README.
- **Validation** (client and backend): id format, real ISO date, slot and kind enums, the per-kind field rules above, string lengths (`name` and `note` at most 120), servings range and decimals, serialized record at most 4 KB. Reject malformed requests with `400` as today. Deploy the backend change before the client.
- **Capacity:** roughly four small entries per day, under 1 KB each; no change to the capacity plan. Re-check that nothing in the plan is exceeded and document that the full-history first pull on a new device is paged.
- Include `planEntries` in the JSON backup export and import (validate; merge by `id`, last-write-wins; reject the whole file on any validation error).

## 6. Client behavior

### 6.1 Navigation

Add a **Plan** button to the bottom navigation beside **Recipes**. The bottom nav is then Overview, My food, Nutrition, Recipes, Plan (Settings is reached from the header gear). Verify the five buttons fit a narrow phone width.

### 6.2 Plan tab (week view)

- **Header:** week range label (for example "Dec 27 - Jan 2"), **previous week** and **next week** buttons, and a **This week** button. Weeks start on Sunday. Any week, past or future, can be shown.
- **Layout:** below about 900 px wide, stacked days (one section per day, today highlighted, scrolled into view on load for the current week); at 900 px and wider, a seven-column grid is acceptable. Either way each day shows its four slots in order.
- **Slot rows:** each slot lists its planned items (name, planned servings, and a "Recipe" or "Food" badge; notes show their text) and has an **Add** control.
- Empty states: an empty slot shows only the Add control; an entirely empty week may show a short hint.
- All reads come from IndexedDB; the view updates immediately after local changes and after sync.

### 6.3 Adding an item

Tapping **Add** on a slot opens a modal "Add to <Day> <Slot>" with three tabs:

- **Recipes:** search by name and a Cuisine filter (same semantics as the Recipes page). By default the list is limited to **suggested types** for the slot, with a visible **Show all recipes** toggle. Recipes with no Type are always included.

  | Slot | Suggested types |
  |---|---|
  | Breakfast | Breakfast, Drink |
  | Lunch | Entree, Side, Drink |
  | Dinner | Entree, Side, Dessert, Drink |
  | Snack | Snack, Dessert, Drink |

- **Foods:** search over non-deleted catalog foods (same picker rules as logging).
- **Note:** a text field (1 to 120 characters) and **Add**.

Choosing a recipe or food moves to a servings step (decimal input with stepper; default is the recipe's `servings`, or 1 for a food) and **Add to plan**. The new entry is created with the snapshot `name`, `createdAt`/`updatedAt` now, and `syncPending`.

### 6.4 Item actions

Tapping a planned item opens an action sheet:

- **Log** (recipe and food items only): opens the existing Log servings step for the **current profile** with the item preselected and servings defaulting to **1** (not the planned servings). The date defaults to the planned date when it is today or in the past, and to today when the planned date is in the future; the user can change it (never to a future date). Confirming creates a normal log entry using the existing recipe or food logging rules (snapshot totals, partial metadata, and so on). The plan entry is not changed. Log is disabled with an explanation when the recipe or food is deleted, or when a recipe's ingredients are unresolved or it has no usable nutrition.
- **View recipe** (recipe items): opens the recipe detail page. Disabled for deleted recipes.
- **Edit servings** (recipe and food items) or **Edit note** (notes).
- **Move:** pick a date and slot; updates the same entry.
- **Copy:** pick a date and slot; creates a new entry with a new id and the same content.
- **Remove:** confirmation, then a tombstone.

Every change sets `updatedAt` and `syncPending`.

### 6.5 Changes to the recipe detail page

Add an **Add to plan** action to the recipe detail page (from the recipes upgrade). It opens the same add flow with the recipe preselected and asks for a date (default today), a slot, and servings (default the recipe's yield). The Recipes list cards need no changes.

## 7. Edge cases

| Case | Behavior |
|---|---|
| Recipe or food deleted after being planned | Snapshot name shown muted with "(deleted)"; Log and View recipe disabled; item can still be edited, moved, copied or removed |
| Recipe renamed after being planned | Shows the live name |
| Recipe edited after being planned | Plan item unaffected (it references the recipe); Log uses the current recipe |
| Recipe or food not yet synced locally | Shows the snapshot name; Log disabled until it resolves |
| Same recipe added twice in a slot | Allowed |
| Planned date in the past | Allowed; Log defaults to that date |
| Planned date in the future | Log defaults to today; future dates cannot be chosen for logging |
| Two devices edit the same entry | Last write wins for that entry |
| Two devices add different entries to the same slot | Both kept (independent records) |
| Move to the same date and slot | No-op |
| Week boundary and DST | Weeks are computed from calendar dates in America/New_York, not timestamps |
| Very old or very distant weeks | Viewable; empty weeks show empty slots |
| Note text with markup | Shown literally as text |
| Large history on a new device | Paged pulls with backoff; UI works with what has loaded |
| Recipes with no Type in a type-filtered picker | Always shown |

## 8. Testing

Vitest, pure logic without a browser or AWS emulator:

- Week calculation: Sunday-start weeks, month and year boundaries, DST changes, navigation by week.
- Plan entry validation for every kind (required and forbidden fields), slots, dates, lengths, servings, size limit.
- Slot-to-suggested-types filtering, including recipes with no Type and the show-all toggle.
- Display-name resolution (live vs snapshot vs deleted), Log eligibility rules, and Log default date and servings.
- Move and Copy produce the right records (same entry updated vs new id).
- Backend handler tests for `planEntries` in `/nutrition-sync`: auth, last-write-wins, tombstones, cursors, paging, validation failures, and the retention knob.
- IndexedDB upgrade for the `planEntries` store; JSON backup round-trip including plan entries.

Manual QA (record in the PR): plan a full week across slots using a recipe, a food and a note; use the type hint and Show all; Log from a past, today and future item and confirm the entries and snapshots are normal; Move and Copy; delete a planned recipe's source recipe and check the muted state; two-device sync including simultaneous additions to the same slot; five-button bottom nav on a narrow phone; Add to plan from the recipe detail page.

## 9. Implementation order

1. Core: types, validation, week helpers, slot-type hints, display-name and Log-eligibility helpers (with tests).
2. Backend: `planEntries` record type, validation, retention knob; deploy first.
3. IndexedDB `planEntries` store and backup support.
4. Plan tab (week view, add flow, item actions, Log entry point) and the bottom-nav button.
5. Add to plan on the recipe detail page.
6. Client sync wiring, README notes, QA.

## 10. Acceptance criteria

- A Plan tab shows any week (Sunday start) with Breakfast, Lunch, Dinner and Snack slots, and the household shares one plan across devices and profiles.
- Items can be added as recipes (with a slot-based type hint and a Show all toggle), catalog foods or notes; servings, moves, copies and removals work and sync.
- Log on a planned recipe or food creates a normal entry for the current profile with the existing snapshot rules and leaves the plan and pantry unchanged.
- Deleted recipes or foods never break the plan; they show as deleted and disable Log.
- Add to plan works from the recipe detail page.
- The bottom nav shows Overview, My food, Nutrition, Recipes and Plan, with Settings reachable from the header gear.
- Plan data appears in the JSON backup; AWS usage stays within the documented free-tier plan; `npm test` and `npm run build` pass.
