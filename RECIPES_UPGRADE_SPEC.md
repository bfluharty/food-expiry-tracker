# Recipes Upgrade and Recipes Page: Implementation Spec

Status: approved design, ready for implementation. This is **spec 1 of 2**; the meal planner (`MEAL_PLAN_SPEC.md`) builds on it and is implemented afterwards.
Audience: the implementing agent.

## 0. Read this first

This builds on the implemented nutrition features: recipes (`RECIPES_SPEC.md`, including its Copy, entry-details and View recipe behavior), the nutrition tracking spec, and the barcode spec. Several of those specs are partly out of date (for example the catalog has its own storage now). **Before writing code, read the current implementation** and map the names used here (`Recipe`, `recipePerServing`, the recipe editor, the Log modal, `/nutrition-sync`, `NutritionDataV1`, the bottom navigation, the header settings gear) onto what exists. Where this spec and the code disagree on the shape of an existing type, follow the code and adapt.

## 1. Goal

1. Let recipes carry **free-form instructions** with bold, italic, bulleted lists and numbered lists.
2. Add a **Cuisine** field and a **Type** field to recipes.
3. Add a **Recipes** page (new bottom-navigation tab) to browse recipes as cards, filter by cuisine and type, search by name, sort, and open a recipe detail page.

## 2. Non-goals (do not build)

- Headings, links, images, tables, code or any raw HTML in instructions.
- Rich-text (contenteditable) editing; instructions are plain text with markdown markers.
- Recipe photos, tags, ratings, favorites, print or share views, cooking mode.
- Multi-select filters or multiple types/cuisines per recipe.
- Any change to the meal planner, shopping lists or pantry behavior (the planner is a separate spec).
- Changes to how recipe nutrition is calculated or logged.

## 3. Decisions already made

| Topic | Decision |
|---|---|
| Instructions format | Limited markdown subset (bold, italic, bulleted and numbered lists, paragraphs), edited in a textarea with toolbar buttons and a preview, rendered safely, never as raw HTML |
| Cuisine | Required single-select: American, Italian, Asian, Mexican, Mediterranean, Misc (default Misc) |
| Type | Optional single-select: Breakfast, Entree, Side, Snack, Dessert, Drink |
| Existing recipes | No data migration; missing cuisine is treated as Misc and missing type as not set |
| Recipes page | New bottom-nav tab with cards, single-select Cuisine and Type filters (combined with AND), name search, sort A-Z / Z-A / Newest / Oldest |
| Recipe detail | Instructions, ingredients shown as servings x the food's serving text, per-serving nutrition summary, Edit / Delete / Log |
| Navigation | Bottom nav gets a Recipes button; the Settings button is removed from the bottom nav (Settings stays reachable from the top-right gear) |
| Size limits | Instructions up to 8,000 characters and 12,000 UTF-8 bytes; recipe record limit raised from 4 KB to 16 KB |

## 4. Data model

Extend the existing `Recipe` (all existing fields unchanged):

```ts
type Cuisine = 'American' | 'Italian' | 'Asian' | 'Mexican' | 'Mediterranean' | 'Misc';
type RecipeType = 'Breakfast' | 'Entree' | 'Side' | 'Snack' | 'Dessert' | 'Drink';

interface Recipe {
  // existing: id, name, servings, ingredients, createdAt, updatedAt, deletedAt
  instructions?: string;     // markdown subset, see section 5
  cuisine?: Cuisine;         // treat undefined as 'Misc' when reading
  type?: RecipeType;         // undefined = "Not set"
}
```

Rules:

- The editor always writes `cuisine` (default `Misc`) when saving; `type` is written only when chosen. Legacy recipes without these fields stay valid and are not rewritten until edited.
- **Sync validation** (client and backend): `cuisine` must be one of the six values if present; `type` one of the six if present; `instructions` at most 8,000 characters and 12,000 UTF-8 bytes, with CRLF normalized to LF and control characters other than newline and tab rejected; the serialized recipe record limit is raised from 4 KB to 16 KB. Unknown values are rejected with `400` as today.
- **Deploy order:** backend validation first, then the client. An older client that saves a recipe without the new fields will overwrite them (last-write-wins on the whole record); keep the window short and note it in the README.
- The recipes record type, its cursor and its storage (`pk = RECIPE`) are unchanged. Re-check the capacity plan: a 16 KB record costs up to 16 write units on the table and the same on the `ByUpdated` index. Recipe edits are rare, so this is fine, but confirm the sync handler retries throttled writes with backoff.
- The JSON backup export and import include the new fields and validate them.

## 5. Instructions format and rendering

### 5.1 Grammar (the whole supported subset)

- **Paragraphs:** separated by one or more blank lines. A single newline inside a paragraph renders as a line break.
- **Bold:** `**text**`. **Italic:** `*text*`. `***text***` is bold and italic.
- **Bulleted list:** consecutive lines starting with `- ` (also accept `* ` at line start when followed by a space).
- **Numbered list:** consecutive lines starting with `1. `, `2. ` and so on. Display numbers are renumbered from 1; the digits typed are ignored.
- **Escape:** a backslash before `*`, `-` or a digit-dot sequence at line start renders it literally.
- Inline markers may appear inside list items. Unclosed or unmatched markers render literally. Nothing else is interpreted: no headings, links, images, code or HTML.

### 5.2 Renderer

- A small pure parser in `packages/core` converts the string to a typed node tree (paragraph, line break, bullet list, numbered list, list item, text, bold, italic), and the web app renders that tree by creating DOM nodes (`createElement` / `textContent`). **Never use `innerHTML`** with user text and add no HTML-sanitizer dependency.
- All text is treated as text: `<script>`, `<img onerror=...>`, `javascript:` strings and HTML entities appear exactly as typed.

### 5.3 Editor

- A textarea with a toolbar: **B**, *I*, bulleted list, numbered list. Keyboard shortcuts Ctrl/Cmd+B and Ctrl/Cmd+I.
- Toolbar behavior is implemented as pure functions over `(text, selectionStart, selectionEnd)` returning the new text and selection, and unit-tested:
  - **B / I:** wrap the selection with the marker; if the selection is already wrapped, unwrap it; with no selection insert the marker pair and place the cursor between them.
  - **Lists:** apply to every line touched by the selection: add the marker (`- ` or the next number) or remove it if every line already has it; switching between bullet and number replaces the marker.
- Pressing Enter on a list line continues the list (inserts the next marker); pressing Enter on an empty list item removes the marker and ends the list.
- A **Write | Preview** toggle shows the rendered result using the same renderer as the recipe page.
- A character counter near the limit (for example from 7,000 characters) and clear validation messages for the character and byte limits. Saving with invalid instructions is blocked.

## 6. Recipe editor changes

In the existing recipe editor (used from the Log modal Recipes tab and the Recipes page), add:

- **Cuisine** select (required, default Misc).
- **Type** select (optional, first option "Not set").
- **Instructions** editor (5.3), placed after the ingredient list.
- All other editor behavior (name uniqueness, yield, ingredients, live per-serving preview, sync flags) is unchanged.

The Log modal's Recipes tab stays as it is; it may optionally show the cuisine and type next to each row but must not need the new page.

## 7. Recipes page

### 7.1 Navigation

- Add a **Recipes** button to the bottom navigation.
- **Remove the Settings button from the bottom navigation.** Verify the top-right gear opens Settings and that every Settings section (profile, goals, switch user, backup, sync and lookup endpoints) remains reachable from it.
- Make sure the bottom nav fits a narrow phone width with the buttons it now has (Overview, My food, Nutrition, Recipes), leaving room for one more (Plan, added by the next spec).

### 7.2 List view

- Header "Recipes" with a **New recipe** button that opens the recipe editor.
- Controls:
  - **Search:** case-insensitive name substring.
  - **Cuisine:** single-select with "All" plus the six cuisines (a recipe with no stored cuisine counts as Misc).
  - **Type:** single-select with "All", the six types, and "Not set".
  - **Sort:** A-Z (default), Z-A, Newest, Oldest. A-Z and Z-A use a locale-aware, case-insensitive, numeric-aware collator. Newest/Oldest sort by `createdAt`; ties break by name A-Z.
  - Filters and search combine with AND. A **Clear filters** action appears when any are active. State is kept for the session (memory only) and resets on reload.
- A result count ("12 recipes") and a card per non-deleted recipe showing: name, cuisine badge, type badge (if set), calories per serving (omitted if not computable), ingredient count, and "Makes N servings". A recipe with unresolved ingredients shows a small warning marker instead of calories.
- Tapping a card opens the recipe detail page (7.3).
- Empty states: no recipes yet ("No recipes yet. Add one to get started."); no matches ("No recipes match these filters." with Clear filters).

### 7.3 Recipe detail page

Reached from a card, and reusable by the other specs ("View recipe" links). Shows:

- Back navigation to the list, the name, cuisine and type badges, and "Makes N servings".
- **Per-serving nutrition summary:** calories, protein, carbs and fat from `recipePerServing`. If ingredients are unresolved, show "Waiting for ingredients to sync" instead.
- **Ingredients:** one line per ingredient: the food name and `<ingredient servings> x <the food's serving text>`, for example "Whole milk: 2.5 x 1 cup (240 ml)". Use `serving.text` when present, otherwise `<amount> <unit>` (omit the unit when it is `other`). Show a placeholder ("Food not synced yet") for an unresolved food. Deleted catalog foods still display.
- **Instructions:** rendered with the renderer in 5.2; if empty, show nothing (no placeholder required).
- Actions: **Edit** (opens the editor), **Delete** (existing confirmation and tombstone behavior, then return to the list), and **Log** (opens the existing Log flow's servings step with this recipe preselected, date defaulting to today, using the existing rules for unresolved or non-loggable recipes).
- If the recipe is deleted on another device while open, show "This recipe was deleted" and return to the list.

## 8. Edge cases

| Case | Behavior |
|---|---|
| Legacy recipe without cuisine/type | Cuisine treated as Misc; type "Not set"; no data rewrite |
| Instructions with unclosed `**` or `*` | Markers render literally |
| Pasted HTML or script text | Shown literally, never executed |
| Instructions over 8,000 characters or 12,000 bytes | Save blocked with a message |
| Emoji-heavy instructions | Byte limit catches it |
| Blank line vs single newline | New paragraph vs line break |
| List typed with arbitrary numbers | Renumbered 1, 2, 3 in display |
| Type filter "Not set" | Shows recipes with no type |
| Equal `createdAt` values | Ties broken by name A-Z |
| Recipe with unresolved ingredients | Card warning, detail notice, Log disabled per existing rules |
| Deleting the recipe from the detail page | Existing confirmation and tombstone, then back to list |
| Older client overwrites a recipe | New fields lost for that recipe; README note and short rollout window |
| Settings access after nav change | Reachable from the header gear only |

## 9. Testing

Vitest, pure logic without a browser or AWS emulator:

- Markdown parser/renderer: every grammar rule, nesting of bold/italic, lists with inline markers, renumbering, escapes, unmatched markers, blank-line handling, and **XSS payloads** (script tags, event-handler attributes, `javascript:` text, entities) producing only text nodes.
- Toolbar functions: wrap, unwrap, no-selection insert, multi-line list add/remove/switch, Enter-continues-list and Enter-ends-list.
- Instruction limits (characters and bytes, CRLF normalization, control characters).
- Recipe validation with the new fields, enum rejection, the 16 KB record limit, and unchanged validity of legacy recipes.
- Filter and sort functions: each cuisine and type, "Not set", combination with search, all four sorts, tie-breaking.
- Ingredient line formatting (serving text present, absent, unit `other`).
- Backend handler tests for the new validation; JSON backup export/import round-trip with the new fields.

Manual QA (record in the PR): write instructions with every format and compare the preview to the saved page; create recipes across cuisines and types and verify filters, search and sorts on a phone; Log from the detail page; delete from the detail page; confirm Settings is reachable only via the gear and everything in it still works; edit a legacy recipe and confirm cuisine/type defaults.

## 10. Implementation order

1. Core: types, validation, markdown parser and renderer tree, toolbar functions, filter/sort and ingredient-line helpers (with tests).
2. Backend validation (deploy first) and README notes.
3. Recipe editor: cuisine, type and instructions.
4. Recipes page, recipe detail page, bottom-nav change.
5. Backup updates and QA.

## 11. Acceptance criteria

- Instructions support bold, italic, bulleted and numbered lists with toolbar buttons, a preview and safe rendering that never executes user text.
- Recipes have a required Cuisine (default Misc) and an optional Type; legacy recipes keep working unchanged.
- The Recipes tab lists recipes as cards that can be searched, filtered by cuisine and type, and sorted A-Z, Z-A, Newest and Oldest; tapping a card shows instructions, ingredients as servings x serving text, per-serving nutrition, and Edit / Delete / Log actions.
- The bottom nav shows a Recipes button and no Settings button, and Settings remains fully reachable from the header gear.
- New fields sync between devices and are included in the JSON backup.
- All AWS changes stay within the documented free-tier plan; `npm test` and `npm run build` pass.
