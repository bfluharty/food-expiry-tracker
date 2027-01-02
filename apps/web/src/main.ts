import {
  FOOD_CATEGORIES,
  addDays,
  daysBetween,
  expirationBucket,
  canonicalBarcode,
  catalogFoodFromItem,
  catalogFoodIdKey,
  catalogIdKeyFor,
  exportCsv,
  foodIdForKey,
  isValidIsoDate,
  syncRequestError,
  nutritionSyncRequestError,
  validateCsv,
  totalsFor,
  nutritionState,
  NUTRIENT_REGISTRY,
  formatNutrientValue,
  pantryTotals,
  servingAmountLabel,
  dayTotals,
  logTotals,
  scaleEntryTotals,
  averages,
  nutrientClass,
  effectiveClass,
  nutrientGroups,
  status as trackingStatus,
  BASE_METRICS,
  baseAverages,
  baseDayTotals,
  baseMetricDefinition,
  baseStatus,
  baseTarget,
  effectiveBaseClass,
  formatBaseAmount,
  isBaseMetricKey,
  recipePerServing,
  recipeLogTotals,
  parseInstructions,
  instructionsError,
  normalizeInstructions,
  toggleInlineMarker,
  toggleListMarker,
  instructionsEnter,
  INSTRUCTIONS_COUNTER_AT,
  INSTRUCTIONS_MAX_BYTES,
  INSTRUCTIONS_MAX_CHARS,
  filterRecipes,
  recipeCuisine,
  recipeFiltersActive,
  recipeIngredientLine,
  CUISINES,
  RECIPE_TYPES,
  PLAN_SLOTS,
  PLAN_SLOT_LABELS,
  PLAN_SLOT_SUGGESTED_TYPES,
  planWeekStart,
  planWeekDates,
  shiftPlanWeek,
  formatPlanWeekLabel,
  planMonthStart,
  planMonthDates,
  shiftPlanMonth,
  formatPlanMonthLabel,
  planRecipeSuggestedForSlot,
  planEntriesForSlot,
  planEntryDisplay,
  planEntryLogState,
  planEntryMoved,
  planEntryCopied,
  planLogDate,
  planShoppingList,
  shoppingListQuantity,
  todayInTimezone,
  scaleUsdaPer100g,
  LOG_MEALS,
  LOG_MEAL_LABELS,
  findUsdaCatalogDuplicate,
  type UsdaPortion,
  type FoodItem,
  type FoodItemInput,
  type SyncResponse,
  type NutritionData,
  type FoodCategory,
  type NutrientKey,
  type Recipe,
  type RecipeIngredient,
  type RecipeSortKey,
  type RecipeCuisineFilter,
  type RecipeTypeFilter,
  type Cuisine,
  type RecipeType,
  type InstructionBlock,
  type InstructionInline,
  type PlanEntry,
  type PlanSlot,
  type BaseMetricKey,
  type BaseMetricClass
  , type Profile, type LogEntry, type LogMeal, type CatalogFood
} from '@food-expiry/core';
import { DuplicateNaturalKeyError, IndexedDbItemRepository } from './repository.js';
import { openBarcodeScanner } from './scanner.js';
import { resolveBarcode, resolvePendingNutrition } from './resolver.js';
import { foodEditorHtml, nutritionCardHtml, nutritionDetailHtml, nutritionEditorHtml, nutritionIndicator } from './nutrition-ui.js';
import { recognizeNutritionLabel } from './nutrition-ocr.js';
import { openUsdaSearchDialog, type UsdaFoodDetails } from './usda-search.js';
import './styles.css';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Pantry application root element was not found.');
const csvInput = document.querySelector<HTMLInputElement>('#csv-input');
if (!csvInput) throw new Error('Pantry CSV import control was not found.');
const nutritionImportInput = document.querySelector<HTMLInputElement>('#nutrition-import-input');
if (!nutritionImportInput) throw new Error('Nutrition import control was not found.');

const repository = new IndexedDbItemRepository();

function syncViewportMetrics(): void {
  const viewport = window.visualViewport;
  document.documentElement.style.setProperty('--viewport-height', `${viewport?.height ?? window.innerHeight}px`);
  document.documentElement.style.setProperty('--viewport-offset-top', `${viewport?.offsetTop ?? 0}px`);
}
window.visualViewport?.addEventListener('resize', syncViewportMetrics);
window.visualViewport?.addEventListener('scroll', syncViewportMetrics);
window.addEventListener('resize', syncViewportMetrics);
window.addEventListener('orientationchange', syncViewportMetrics);
syncViewportMetrics();

// Modal <dialog> elements do not reliably stop the page behind them from
// scrolling on touch devices, so scroll gestures are only allowed to begin
// inside the open dialog's bounds.
const pointInsideDialog = (dialog: HTMLDialogElement, x: number, y: number): boolean => {
  const rect = dialog.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
};
const dialogAtPoint = (target: EventTarget | null, x: number, y: number): HTMLDialogElement | null => {
  const dialog = target instanceof Element ? target.closest<HTMLDialogElement>('dialog[open]') : null;
  return dialog && pointInsideDialog(dialog, x, y) ? dialog : null;
};
// Positive deltaY means scrolling down. Returns true when some scrollable
// element inside the open dialog can still consume the gesture, which keeps
// scroll chaining from ever reaching the page behind the modal.
const scrollableInsideDialogCanConsume = (target: EventTarget | null, deltaY: number): boolean => {
  if (!deltaY) return true;
  const dialog = target instanceof Element ? target.closest<HTMLDialogElement>('dialog[open]') : null;
  let el = target instanceof Element ? target : null;
  while (el && dialog?.contains(el)) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1) {
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        const atTop = el.scrollTop <= 0;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
        if ((deltaY > 0 && !atBottom) || (deltaY < 0 && !atTop)) return true;
      }
    }
    el = el.parentElement;
  }
  return false;
};
let modalScrollGestureInside = false;
let modalTouchLastY = 0;
document.addEventListener('touchstart', (event) => {
  const touch = event.touches[0];
  modalTouchLastY = touch?.clientY ?? 0;
  modalScrollGestureInside = Boolean(touch && dialogAtPoint(event.target, touch.clientX, touch.clientY));
}, { passive: true });
document.addEventListener('touchmove', (event) => {
  if (!document.querySelector('dialog[open]')) {
    modalScrollGestureInside = false;
    return;
  }
  if (!modalScrollGestureInside) {
    event.preventDefault();
    return;
  }
  const touch = event.touches[0];
  if (!touch) return;
  const deltaY = modalTouchLastY - touch.clientY;
  modalTouchLastY = touch.clientY;
  if (!scrollableInsideDialogCanConsume(event.target, deltaY)) event.preventDefault();
}, { passive: false });
document.addEventListener('wheel', (event) => {
  if (!document.querySelector('dialog[open]')) return;
  if (!dialogAtPoint(event.target, event.clientX, event.clientY)
    || !scrollableInsideDialogCanConsume(event.target, event.deltaY)) {
    event.preventDefault();
  }
}, { passive: false });

// Tapping the backdrop dismisses the modal through its normal close control so
// nested views (nutrition editor, recipe detail, etc.) return correctly. Only
// clicks landing on the dialog element itself (its backdrop or chrome) can
// dismiss it; clicks on dialog content — or on the page element that opened
// the modal, whose click is still bubbling when showModal() runs — never can.
document.addEventListener('click', (event) => {
  if (event.detail === 0 || busyMessage) return;
  const openDialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  if (!openDialogs.length) return;
  const target = event.target;
  const containing = target instanceof Element ? target.closest<HTMLDialogElement>('dialog[open]') : null;
  if (containing && target !== containing) return;
  if (!containing && target !== document && target !== document.documentElement && target !== document.body) return;
  const dialog = containing ?? openDialogs[openDialogs.length - 1];
  if (pointInsideDialog(dialog, event.clientX, event.clientY)) return;
  const closer = dialog.querySelector<HTMLElement>('.close-button');
  if (closer) closer.click();
  else dialog.close();
});

document.addEventListener('cancel', (event) => {
  if (busyMessage) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

document.querySelector<HTMLDialogElement>('#item-dialog')?.addEventListener('close', () => {
  logDialogMeal = undefined;
});

document.addEventListener('click', (event) => {
  if (!logFoodSortOpen) return;
  const target = event.target;
  const wrap = target instanceof Element ? target.closest('.log-food-sort-wrap') : null;
  if (!wrap) {
    logFoodSortOpen = false;
    refreshLogFoods(document.querySelector<HTMLInputElement>('#log-food-search')?.value ?? '');
  }
});

function openDialog(dialog: HTMLDialogElement): void {
  const resetScroll = () => {
    dialog.scrollTop = 0;
    dialog.querySelector<HTMLElement>('#log-dialog-body')?.scrollTo({ top: 0 });
  };
  resetScroll();
  if (!dialog.open) dialog.showModal();
  resetScroll();
  requestAnimationFrame(resetScroll);
  syncNoticeDialogShift();
}

let scannedBarcode: string | undefined;
let scannedNutrition: NutritionData | undefined;
let scannedServingsBasis: NutritionData['servingsBasis'];
let scannedNutritionPending = false;
let pendingItemDraft: {
  name: string;
  category: string;
  addToPantry: boolean;
  expirationDate: string;
  quantity: string;
  notifyWindow: string;
  servingsPerContainer: string;
} | undefined;
const settingKeys = {
  window: 'food-expiry.window-days',
  endpoint: 'food-expiry.sync-endpoint',
  secret: 'food-expiry.sync-secret',
  lookupEndpoint: 'food-expiry.lookup-endpoint',
  lastSync: 'food-expiry.last-sync',
  planWeekStart: 'food-expiry.plan-week-start'
};
const defaults = { alertWindow: 30, tab: 'dashboard' as 'dashboard' | 'items' | 'nutrition' | 'settings' | 'recipes' | 'plan' };
const activeFormDraftKey = 'food-expiry.active-form-draft';
interface ActiveFormDraft {
  kind: 'item' | 'nutrition';
  editingId?: string;
  tab: typeof defaults.tab;
  values: Array<{ key: string; value: string; checked?: boolean }>;
  scannedBarcode?: string;
  scannedNutrition?: NutritionData;
  scannedServingsBasis?: NutritionData['servingsBasis'];
  editingCatalogFoodId?: string;
  scannedNutritionPending: boolean;
  pendingItemDraft?: typeof pendingItemDraft;
}
const state: {
  items: FoodItem[];
  tab: 'dashboard' | 'items' | 'nutrition' | 'settings' | 'recipes' | 'plan';
  recipeDetailId?: string;
  planEntries: PlanEntry[];
  profile?: Profile;
  profiles: Profile[];
  foods: CatalogFood[];
  recipes: Recipe[];
  entries: LogEntry[];
  nutritionDate: string;
  historyDays?: 7 | 30;
  trendKey?: NutrientKey;
  expandedNutrient?: NutrientKey;
  showArchived: boolean;
  category: string;
  sort: string;
  expiringOnly: boolean;
  expiredOnly: boolean;
  search: string;
  editingId?: string;
  error?: string;
  notice?: string;
  updateAvailable: boolean;
  syncStatus: string;
  syncing: boolean;
  persistStatus: string;
  missingNutrition: boolean;
  nutritionMetric: 'calories' | 'protein' | 'carbs' | 'fat';
} = {
  items: [],
  profiles: [], foods: [], recipes: [], entries: [], planEntries: [], nutritionDate: today(),
  tab: defaults.tab,
  category: 'all',
  sort: 'expiration',
  expiringOnly: false,
  expiredOnly: false,
  search: '',
  showArchived: false,
  updateAvailable: false,
  syncStatus: 'Not configured',
  syncing: false,
  persistStatus: 'Checking browser storage…',
  missingNutrition: false,
  nutritionMetric: 'calories'
};
let workerRegistration: ServiceWorkerRegistration | undefined;
let reloadAfterUpdate = false;
let editingCatalogFoodId: string | undefined;
let logDialogContext: { foodId?: string; recipeId?: string; servings: string; date: string; entryId?: string; meal?: LogMeal } | undefined;
let logDialogTab: 'foods' | 'recipes' = 'foods';
let logDialogMeal: LogMeal | undefined;
let logFoodSortKey: NutrientKey | undefined;
let logFoodSortOpen = false;
let recipeEditorState: {
  recipeId?: string;
  name: string;
  servings: string;
  ingredients: RecipeIngredient[];
  cuisine: Cuisine;
  type?: RecipeType;
  instructions: string;
  instructionsMode: 'write' | 'preview';
  returnTo?: 'log' | 'recipes' | { kind: 'detail'; recipeId: string; entryId?: string } | { kind: 'page'; recipeId: string } | { kind: 'copy'; recipeId: string };
} | undefined;
const recipeFilters = {
  search: '',
  cuisine: 'all' as RecipeCuisineFilter,
  type: 'all' as RecipeTypeFilter,
  sort: 'az' as RecipeSortKey
};
let recipeDetailEntryId: string | undefined;
let planAnchor: string | undefined;
let planViewMode: 'week' | 'month' = 'week';
let planScrollPending = false;
const PLAN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
interface PlanFlowState {
  stage: 'actions' | 'items' | 'servings' | 'move' | 'edit' | 'copy';
  date: string;
  slot: PlanSlot;
  tab: 'recipes' | 'foods' | 'note';
  search: string;
  cuisine: RecipeCuisineFilter;
  showAllTypes: boolean;
  entry?: PlanEntry;
  target?: { kind: 'recipe' | 'food'; id: string; name: string; defaultServings: number };
  servings: string;
  note: string;
}
let planFlow: PlanFlowState | undefined;
let foodEditorState: { foodId: string; returnTo?: 'log' } | undefined;
let usdaEditDraft: { sourceId: string; dataType: NutritionData['dataType']; gramWeight?: number } | undefined;
let recipeNutritionReturnTo: { recipeId: string; entryId?: string } | undefined;
let recipeEditorNutritionReturn = false;
let recipeNewFoodReturn = false;
let nutritionEditorOrigin: 'item' | 'detail' | undefined;
let busyMessage: string | undefined;
let noticeTimer: number | undefined;
let noticeTimerKey = '';

function alertWindow(): number {
  const parsed = Number(localStorage.getItem(settingKeys.window));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : defaults.alertWindow;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character] ?? character);
}

function today(): string {
  const parts = new Intl.DateTimeFormat('en', {
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((value) => value.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function parseLogMeal(value: string | undefined): LogMeal | undefined {
  return value && LOG_MEALS.includes(value as LogMeal) ? value as LogMeal : undefined;
}

function logMealSelectHtml(selected: LogMeal | '' = '', mode: 'required' | 'optional' | 'classified' = 'required'): string {
  const emptyLabel = mode === 'required' ? 'Select meal' : mode === 'optional' ? 'Uncategorized' : undefined;
  const emptyOption = emptyLabel ? `<option value="" ${selected === '' ? 'selected' : ''}>${emptyLabel}</option>` : '';
  const options = LOG_MEALS.map((meal) => `<option value="${meal}" ${selected === meal ? 'selected' : ''}>${LOG_MEAL_LABELS[meal]}</option>`).join('');
  return `<label class="field-label" for="log-meal">Meal</label><select id="log-meal" class="text-field"${mode === 'required' ? ' required' : ''}>${emptyOption}${options}</select>`;
}

function entryMeal(entry: LogEntry): LogMeal | 'uncategorized' {
  return entry.meal && LOG_MEALS.includes(entry.meal) ? entry.meal : 'uncategorized';
}

function entriesForMeal(date: string, meal: LogMeal | 'uncategorized'): LogEntry[] {
  return state.entries.filter((entry) => entry.date === date
    && !entry.deletedAt
    && !entry.baseMetric
    && entryMeal(entry) === meal);
}

function copiedLogEntry(entry: LogEntry, targetDate: string, now: string, targetMeal?: LogMeal): LogEntry {
  if (!Number.isFinite(entry.servings) || entry.servings <= 0 || entry.servings > 100
    || Number(entry.servings.toFixed(5)) !== entry.servings) {
    throw new Error('This entry has an invalid number of servings and cannot be copied.');
  }
  const meal = targetMeal ? { meal: targetMeal } : entry.meal ? { meal: entry.meal } : {};
  if (entry.recipeId) {
    const recipe = state.recipes.find((candidate) => candidate.id === entry.recipeId);
    if (recipe && !recipe.deletedAt) {
      const { foods, recipes } = recipeLookups();
      const calc = recipePerServing(recipe, foods, recipes);
      if (calc.unresolved.length > 0) throw new Error('Waiting for ingredients to sync.');
      if (Object.keys(calc.perServing).length === 0) throw new Error('This recipe has no usable nutrition data.');
      return {
        id: crypto.randomUUID(),
        profileId: state.profile!.id,
        date: targetDate,
        recipeId: recipe.id,
        foodName: recipe.name,
        servings: entry.servings,
        totals: recipeLogTotals(calc.perServing, entry.servings),
        ...(calc.partial.length ? { partial: calc.partial } : {}),
        ...meal,
        loggedAt: now,
        updatedAt: now
      };
    }
    return {
      id: crypto.randomUUID(),
      profileId: state.profile!.id,
      date: targetDate,
      recipeId: entry.recipeId,
      foodName: entry.foodName,
      servings: entry.servings,
      totals: { ...entry.totals },
      ...(entry.partial?.length ? { partial: [...entry.partial] } : {}),
      ...meal,
      loggedAt: now,
      updatedAt: now
    };
  }
  const food = state.foods.find((candidate) => candidate.id === entry.foodId);
  if (!food) throw new Error('The catalog food for this entry is no longer available.');
  return {
    id: crypto.randomUUID(),
    profileId: state.profile!.id,
    date: targetDate,
    foodId: food.id,
    foodName: food.name,
    servings: entry.servings,
    totals: logTotals(food, entry.servings),
    ...meal,
    loggedAt: now,
    updatedAt: now
  };
}

async function copyLogEntriesToToday(entries: LogEntry[], targetMeal: LogMeal): Promise<LogEntry[]> {
  if (!state.profile) throw new Error('Choose a profile before copying food log entries.');
  const targetDate = today();
  const now = new Date().toISOString();
  const copies = entries.map((entry) => copiedLogEntry(entry, targetDate, now, targetMeal));
  const targetEntries = await repository.listLogEntries(state.profile.id, targetDate);
  if (targetEntries.filter((entry) => !entry.deletedAt).length + copies.length > 100) {
    throw new Error('Today can contain at most 100 entries.');
  }
  for (const copy of copies) await repository.saveLogEntry(copy);
  await reload();
  scheduleSync();
  return copies;
}

function activeItems(): FoodItem[] {
  return state.items.filter((item) => !item.deletedAt);
}

function soonItems(): FoodItem[] {
  return activeItems().filter((item) =>
    item.expirationDate >= today()
    && item.expirationDate <= addDays(today(), item.notifyWindow ?? alertWindow()));
}

function formControlKey(control: Element): string | undefined {
  if (control.id) return `id:${control.id}`;
  if (control instanceof HTMLInputElement && control.dataset.nutrient) {
    return `nutrient:${control.dataset.nutrient}`;
  }
  if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
    return control.name ? `name:${control.name}` : undefined;
  }
  return undefined;
}

function persistActiveFormDraft(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog?.open) return;
  const form = dialog.querySelector<HTMLFormElement>('#item-form, #nutrition-form');
  if (!form) return;
  const kind = form.id === 'item-form' ? 'item' : 'nutrition';
  if (kind === 'item' && !state.editingId) pendingItemDraft = captureItemDraft(form);
  const values = Array.from(form.elements).flatMap((control) => {
    const key = formControlKey(control);
    if (!key || !(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) return [];
    return [{
      key,
      value: control.value,
      ...(control instanceof HTMLInputElement && (control.type === 'checkbox' || control.type === 'radio')
        ? { checked: control.checked }
        : {})
    }];
  });
  const draft: ActiveFormDraft = {
    kind,
    ...(state.editingId ? { editingId: state.editingId } : {}),
    tab: state.tab,
    values,
    ...(scannedBarcode ? { scannedBarcode } : {}),
    ...(scannedNutrition ? { scannedNutrition } : {}),
    ...(scannedServingsBasis ? { scannedServingsBasis } : {}),
    ...(editingCatalogFoodId ? { editingCatalogFoodId } : {}),
    scannedNutritionPending,
    ...(pendingItemDraft ? { pendingItemDraft } : {})
  };
  try {
    sessionStorage.setItem(activeFormDraftKey, JSON.stringify(draft));
  } catch (error) {
    console.warn('Could not preserve the active form draft', error);
  }
}

function clearActiveFormDraft(): void {
  try {
    sessionStorage.removeItem(activeFormDraftKey);
  } catch (error) {
    console.warn('Could not clear the active form draft', error);
  }
}

function resetScannedFoodData(): void {
  scannedBarcode = undefined;
  scannedNutrition = undefined;
  scannedServingsBasis = undefined;
  scannedNutritionPending = false;
}

function restoreActiveFormDraft(): boolean {
  let draft: ActiveFormDraft;
  try {
    const stored = sessionStorage.getItem(activeFormDraftKey);
    if (!stored) return false;
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null || !('kind' in parsed)
      || (parsed.kind !== 'item' && parsed.kind !== 'nutrition')
      || !('values' in parsed) || !Array.isArray(parsed.values)) {
      throw new Error('Stored form draft has an invalid shape.');
    }
    draft = parsed as ActiveFormDraft;
  } catch (error) {
    console.warn('Could not restore the active form draft', error);
    clearActiveFormDraft();
    return false;
  }
  if (document.querySelector<HTMLDialogElement>('#barcode-scanner-dialog')?.open) return false;
  if (document.querySelector<HTMLDialogElement>('#item-dialog')?.open) return false;
  const tabChanged = state.tab !== draft.tab;
  state.tab = draft.tab;
  state.editingId = draft.editingId;
  editingCatalogFoodId = draft.editingCatalogFoodId;
  pendingItemDraft = draft.pendingItemDraft;
  if (draft.kind === 'item') showItemDialog(draft.editingId);
  else showNutritionEditor(draft.editingId, draft.scannedNutrition, undefined, draft.editingCatalogFoodId);
  scannedBarcode = draft.scannedBarcode;
  scannedNutrition = draft.scannedNutrition;
  scannedServingsBasis = draft.scannedServingsBasis;
  scannedNutritionPending = draft.scannedNutritionPending;
  const form = document.querySelector<HTMLFormElement>('#item-dialog form');
  if (!form) return false;
  const savedValues = new Map(draft.values.map((entry) => [entry.key, entry]));
  for (const control of Array.from(form.elements)) {
    const key = formControlKey(control);
    const saved = key ? savedValues.get(key) : undefined;
    if (!saved) continue;
    if (control instanceof HTMLInputElement) {
      control.value = saved.value;
      if (saved.checked !== undefined) control.checked = saved.checked;
    } else if (control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
      control.value = saved.value;
    }
  }
  form.querySelector<HTMLSelectElement>('#item-category')?.dispatchEvent(new Event('change', { bubbles: true }));
  persistActiveFormDraft();
  return tabChanged;
}

function render(): void {
  persistActiveFormDraft();
  if (!state.profile) {
    const selectable = state.profiles.filter((profile) => !profile.archivedAt && !profile.deletedAt);
    app!.innerHTML = `<main class="page profile-picker"><section class="card"><p class="eyebrow">NUTRITION TRACKING</p><h1>Who's using Pantry?</h1><p class="settings-copy">Choose your profile to track food and daily goals on this device.</p>${selectable.length ? `<div class="profile-list">${selectable.map((profile) => `<button class="button secondary" data-action="select-profile" data-id="${escapeHtml(profile.id)}">${escapeHtml(profile.name)}</button>`).join('')}</div>` : '<p class="empty-note">Create the first profile to begin.</p>'}<button class="button primary" data-action="create-profile">Create new</button>${!localStorage.getItem(settingKeys.endpoint) ? '<button class="text-button" data-action="open-sync-settings">Connect sync to pull profiles</button>' : ''}</section></main>`;
    if (restoreActiveFormDraft()) render();
    syncAppNotice();
    return;
  }
  const active = activeItems();
  const expiring = soonItems();
  const expired = active.filter((item) => item.expirationDate < today());
  const lastSync = localStorage.getItem(settingKeys.lastSync);
  const stale = lastSync ? Date.now() - Date.parse(lastSync) > 24 * 60 * 60 * 1000 : false;
  app!.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#" data-tab="dashboard" aria-label="Pantry home"><img class="brand-mark" src="${import.meta.env.BASE_URL}icons/icon.svg" alt="" /><span>pantry<span class="brand-dot">.</span></span></a>
      <nav class="top-nav" aria-label="Main navigation">
        <button type="button" class="${state.tab === 'dashboard' ? 'selected' : ''}" data-tab="dashboard"${state.tab === 'dashboard' ? ' aria-current="page"' : ''}>Overview</button>
        <button type="button" class="${state.tab === 'items' ? 'selected' : ''}" data-tab="items"${state.tab === 'items' ? ' aria-current="page"' : ''}>My food</button>
        <button type="button" class="${state.tab === 'nutrition' ? 'selected' : ''}" data-tab="nutrition"${state.tab === 'nutrition' ? ' aria-current="page"' : ''}>Nutrition</button>
        <button type="button" class="${state.tab === 'recipes' ? 'selected' : ''}" data-tab="recipes"${state.tab === 'recipes' ? ' aria-current="page"' : ''}>Recipes</button>
        <button type="button" class="${state.tab === 'plan' ? 'selected' : ''}" data-tab="plan"${state.tab === 'plan' ? ' aria-current="page"' : ''}>Plan</button>
      </nav>
      <div class="top-actions">
        <span class="sync-pill ${navigator.onLine ? '' : 'offline'}"><i></i>${navigator.onLine ? escapeHtml(state.syncStatus) : 'Offline'}</span>
        <button class="icon-button ${state.tab === 'settings' ? 'selected' : ''}" data-action="settings" aria-label="Settings" title="Settings"${state.tab === 'settings' ? ' aria-current="page"' : ''}>⚙</button>
      </div>
    </header>
    <section class="page">
      ${state.updateAvailable ? '<div class="notice update-notice" role="status"><span>A Pantry update is ready. Restart to use the latest version.</span><button class="button primary" data-action="apply-update">Restart to update</button><button class="update-later" data-action="dismiss-update" aria-label="Dismiss update notice">Later</button></div>' : ''}
      ${expiring.length || expired.length ? `
        <button class="alert-banner" data-action="show-attention">
          <span class="alert-icon">!</span>
          <span><strong>${expired.length ? `${expired.length} expired` : ''}${expired.length && expiring.length ? ' · ' : ''}${expiring.length ? `${expiring.length} expiring soon` : ''}</strong><small>Tap to review your food that needs attention</small></span>
          <span class="banner-arrow">→</span>
        </button>` : ''}
      <div class="page-heading">
        <div><p class="eyebrow">${new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}</p><h1>${state.tab === 'settings' ? 'Settings' : state.tab === 'items' ? 'Your pantry' : state.tab === 'nutrition' ? 'Nutrition' : state.tab === 'recipes' ? 'Recipes' : state.tab === 'plan' ? 'Meal plan' : 'Good food, no waste.'}</h1><p class="subtitle">${state.tab === 'settings' ? 'Keep your data safe and your devices in sync.' : state.tab === 'items' ? `${active.length} ${active.length === 1 ? 'item' : 'items'} in your pantry` : state.tab === 'nutrition' ? escapeHtml(state.profile.name) : state.tab === 'recipes' ? `${state.recipes.filter((recipe) => !recipe.deletedAt).length} ${state.recipes.filter((recipe) => !recipe.deletedAt).length === 1 ? 'recipe' : 'recipes'}` : state.tab === 'plan' ? planPeriodLabel() : 'A little planning makes a lot of difference.'}</p></div>
        ${state.tab === 'nutrition'
          ? '<div class="page-heading-actions"><button class="button primary" data-action="log-food">Log food</button><button class="button primary add-button" data-action="add"><span>Add food</span></button></div>'
          : state.tab === 'recipes'
            ? '<div class="page-heading-actions"><button class="button primary" data-action="new-recipe"><span>New recipe</span></button></div>'
          : state.tab === 'dashboard' || state.tab === 'items'
            ? '<button class="button primary add-button" data-action="add"><span>Add food</span></button>'
            : ''}
      </div>
      ${state.tab === 'dashboard' ? renderDashboard(active, expiring, expired) : ''}
      ${state.tab === 'items' ? renderItems(active) : ''}
      ${state.tab === 'nutrition' ? renderNutrition() : ''}
      ${state.tab === 'recipes' ? renderRecipesPage() : ''}
      ${state.tab === 'plan' ? renderPlanPage() : ''}
      ${state.tab === 'settings' ? renderSettings(lastSync, stale) : ''}
      <nav class="bottom-nav" aria-label="Main navigation">
        <button type="button" class="${state.tab === 'dashboard' ? 'selected' : ''}" data-tab="dashboard"${state.tab === 'dashboard' ? ' aria-current="page"' : ''}><span>⌂</span>Overview</button>
        <button type="button" class="${state.tab === 'items' ? 'selected' : ''}" data-tab="items"${state.tab === 'items' ? ' aria-current="page"' : ''}><span>▤</span>My food</button>
        <button type="button" class="${state.tab === 'nutrition' ? 'selected' : ''}" data-tab="nutrition"${state.tab === 'nutrition' ? ' aria-current="page"' : ''}><span>♡</span>Nutrition</button>
        <button type="button" class="${state.tab === 'recipes' ? 'selected' : ''}" data-tab="recipes"${state.tab === 'recipes' ? ' aria-current="page"' : ''}><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z"/><path d="M4 5.5v14A2.5 2.5 0 0 1 6.5 17H20"/></svg>Recipes</button>
        <button type="button" class="${state.tab === 'plan' ? 'selected' : ''}" data-tab="plan"${state.tab === 'plan' ? ' aria-current="page"' : ''}><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17"/></svg>Plan</button>
      </nav>
    </section>
  `;
  if (state.tab === 'recipes' && state.recipeDetailId) mountRecipeDetailInstructions();
  if (state.tab === 'plan' && planScrollPending) {
    planScrollPending = false;
    document.querySelector('.plan-day.today')?.scrollIntoView({ block: 'start' });
  }
  if (restoreActiveFormDraft()) render();
  syncAppNotice();
}

function renderDashboard(active: FoodItem[], expiring: FoodItem[], expired: FoodItem[]): string {
  const totalCalories = active
    .filter((item) => item.category !== 'Misc')
    .reduce((total, item) => total + item.calories * item.quantity, 0);
  const buckets = {
    expired: active.filter((item) => expirationBucket(item, today()) === 'expired'),
    week: active.filter((item) => expirationBucket(item, today()) === 'week'),
    month: active.filter((item) => expirationBucket(item, today()) === 'month'),
    later: active.filter((item) => expirationBucket(item, today()) === 'later')
  };
  const byCategory = FOOD_CATEGORIES.map((category) => {
    const items = active.filter((item) => item.category === category);
    const categoryTotals = pantryTotals(items).totals;
    return {
      category,
      items,
      units: items.reduce((total, item) => total + item.quantity, 0),
      calories: items.reduce((total, item) => total + item.calories * item.quantity, 0),
      protein: categoryTotals.protein ?? 0,
      carbs: categoryTotals.totalCarbs ?? 0,
      fat: categoryTotals.totalFat ?? 0
    };
  }).filter((group) => group.items.length > 0)
    .sort((first, second) =>
      Number(first.category === 'Misc') - Number(second.category === 'Misc')
      || first.category.localeCompare(second.category));
  const metricValue = (group: (typeof byCategory)[number]): number => {
    if (state.nutritionMetric === 'protein') return group.protein;
    if (state.nutritionMetric === 'carbs') return group.carbs;
    if (state.nutritionMetric === 'fat') return group.fat;
    return group.calories;
  };
  const metricMax = Math.max(0, ...byCategory.map((group) => group.category === 'Misc' ? 0 : metricValue(group)));
  const metricLabel = state.nutritionMetric === 'calories' ? 'total cal'
    : state.nutritionMetric === 'protein' ? 'g protein'
      : state.nutritionMetric === 'carbs' ? 'g carbs'
        : 'g fat';
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const start = addDays(today(), index * 7);
    const end = addDays(start, 6);
    return {
      label: index === 0 ? 'This week' : `Week ${index + 1}`,
      count: active.filter((item) => item.expirationDate >= start && item.expirationDate <= end).length
    };
  });
  const maxWeek = Math.max(1, ...weeks.map((week) => week.count));
  return `
    ${expired.length || expiring.length ? `<div class="urgent-heading"><span class="live-dot"></span> NEEDS YOUR ATTENTION <span class="urgent-rule"></span></div>
      ${renderFoodList([...expired, ...expiring].slice(0, 4), true)}`
    : `<div class="welcome-card"><div class="welcome-sun">✳</div><div><strong>All clear. Nice work!</strong><p>Nothing needs your attention right now.</p></div></div>`}
    <section class="stat-grid" aria-label="Pantry summary">
      ${statCard('Total food', active.length, 'mint', 'show-total', `(${totalCalories.toLocaleString()} calories)`)}
      ${statCard('Expiring soon', expiring.length, 'amber', 'show-expiring')}
      ${statCard('Expired', expired.length, 'rose', 'show-expired')}
    </section>
    ${nutritionCardHtml(active)}
    <div class="dashboard-grid">
      <section class="card category-card">
        <div class="section-title"><div><p class="eyebrow">YOUR INVENTORY</p></div><select id="nutrition-metric" class="text-field" aria-label="Nutrition metric"><option value="calories" ${state.nutritionMetric === 'calories' ? 'selected' : ''}>Calories</option><option value="protein" ${state.nutritionMetric === 'protein' ? 'selected' : ''}>Protein</option><option value="carbs" ${state.nutritionMetric === 'carbs' ? 'selected' : ''}>Carbs</option><option value="fat" ${state.nutritionMetric === 'fat' ? 'selected' : ''}>Fat</option></select></div>
        ${byCategory.length ? `<div class="category-bars">${byCategory.map((group) => `
          <div class="category-row"><div class="category-label"><span>${escapeHtml(group.category)}</span><strong>${group.items.length} <small>${group.items.length === 1 ? 'item' : 'items'} · ${group.units} total units${group.category === 'Misc' ? '' : ` · ${metricValue(group).toLocaleString()} ${metricLabel}`}</small></strong></div>${group.category === 'Misc' ? '' : `<div class="bar-track"><span style="width:${metricMax ? metricValue(group) / metricMax * 100 : 0}%"></span></div>`}</div>
        `).join('')}</div>` : '<p class="empty-note">Add your first food item to see your inventory here.</p>'}
      </section>
      <section class="card expiry-card">
        <div class="section-title"><div><p class="eyebrow">EXPIRATION CHECK</p><h2>What’s coming up</h2></div><span class="section-icon">◷</span></div>
        <div class="bucket-list">
          ${bucketRow('Past date', buckets.expired.length, 'rose')}
          ${bucketRow('In 7 days', buckets.week.length, 'amber')}
          ${bucketRow('In 8–30 days', buckets.month.length, 'blue')}
          ${bucketRow('Later on', buckets.later.length, 'green')}
        </div>
        <div class="timeline"><p class="eyebrow">NEXT 8 WEEKS</p><div class="week-bars">${weeks.map((week) => `<div class="week-bar"><span class="week-count">${week.count || ''}</span><div class="week-track"><i style="height:${week.count ? Math.max(10, week.count / maxWeek * 100) : 0}%"></i></div><small>${escapeHtml(week.label.replace('Week ', 'W'))}</small></div>`).join('')}</div></div>
      </section>
    </div>
    <section class="card next-card"><div class="section-title"><div><p class="eyebrow">UP NEXT</p><h2>Coming up soon</h2></div><button class="text-button" data-tab="items">See all →</button></div>${expiring.length ? renderFoodList(expiring.slice(0, 5), false) : '<p class="empty-note">No food is approaching its expiration date.</p>'}</section>
    <p class="privacy-note"><span>◉</span> Pantry data is stored on this device and synced only when configured. Scanned barcodes and food searches are sent to the lookup service and on to nutrition providers. <button data-tab="settings">Learn about sync</button></p>`;
}

function renderItems(active: FoodItem[]): string {
  const matching = active.filter((item) => (state.category === 'all' || item.category === state.category)
    && item.name.toLowerCase().includes(state.search.toLowerCase())
    && (!state.missingNutrition || (item.category !== 'Medicine'
      && (!item.nutrition || nutritionState(item) !== 'complete')))
    && ((!state.expiringOnly && !state.expiredOnly)
      || (state.expiringOnly && item.expirationDate >= today()
        && item.expirationDate <= addDays(today(), item.notifyWindow ?? alertWindow()))
      || (state.expiredOnly && item.expirationDate < today())))
    .sort((first, second) => state.sort === 'name'
      ? first.name.localeCompare(second.name)
      : state.sort === 'category'
        ? first.category.localeCompare(second.category)
        : first.expirationDate.localeCompare(second.expirationDate));
  return `
    <section class="card filters">
      <label class="search-box"><span>⌕</span><input id="search" type="search" placeholder="Search your food…" value="${escapeHtml(state.search)}" /></label>
      <label class="select-box"><span class="sr-only">Filter by category</span><select id="category-filter"><option value="all">All categories</option>${FOOD_CATEGORIES.map((category) => `<option value="${escapeHtml(category)}" ${state.category === category ? 'selected' : ''}>${escapeHtml(category)}</option>`).join('')}</select></label>
      <label class="select-box"><span class="sr-only">Sort items</span><select id="sort-items"><option value="expiration" ${state.sort === 'expiration' ? 'selected' : ''}>Sort: Expiration</option><option value="name" ${state.sort === 'name' ? 'selected' : ''}>Sort: Name</option><option value="category" ${state.sort === 'category' ? 'selected' : ''}>Sort: Category</option></select></label>
      <div class="status-filters" role="group" aria-label="Filter by expiration status">
        <label class="status-filter"><input id="expiring-filter" type="checkbox" ${state.expiringOnly ? 'checked' : ''} /><span>Expiring soon</span></label>
        <label class="status-filter"><input id="expired-filter" type="checkbox" ${state.expiredOnly ? 'checked' : ''} /><span>Expired</span></label>
        <label class="status-filter"><input id="missing-nutrition-filter" type="checkbox" ${state.missingNutrition ? 'checked' : ''} /><span>Missing nutrition</span></label>
      </div>
      <div class="filter-actions"><button class="button secondary" data-action="export">↓ Export CSV</button><button class="button primary" data-action="import">↑ Import CSV</button></div>
    </section>
    <div id="csv-errors"></div>
    <section class="card pantry-list">
      <div class="list-heading"><span>FOOD ITEM</span><span>EXPIRES</span><span>QUANTITY</span><span></span></div>
      ${matching.length ? renderFoodList(matching, false, true) : `<div class="empty-state"><span>⌕</span><h2>${active.length ? 'No matching food' : 'Your pantry is ready'}</h2><p>${active.length ? 'Try another search, category, or expiration filter.' : 'Add food, or import a CSV to get started.'}</p>${active.length ? '' : '<button class="button primary" data-action="add">Add your first food</button>'}</div>`}
    </section>
    <p class="list-footnote">${matching.length} ${matching.length === 1 ? 'item' : 'items'} shown · Quantities update as you use things</p>`;
}

function renderNutrition(): string {
  const profile = state.profile!;
  const dayEntries = state.entries.filter((entry) => entry.date === state.nutritionDate && !entry.deletedAt);
  const entries = dayEntries.filter((entry) => !entry.baseMetric);
  const baseEntries = dayEntries.filter((entry) => entry.baseMetric !== undefined);
  const canCopyEntries = state.nutritionDate !== today();
  const totals = dayTotals(entries);
  const tracked = (key: NutrientKey) => {
    const kind = effectiveClass(profile, key);
    return kind === 'monitor' ? profile.monitored.includes(key)
      : kind !== undefined && profile.targets[key] !== undefined;
  };
  const nutrient = (key: NutrientKey): string => {
    const registry = NUTRIENT_REGISTRY.find((entry) => entry.key === key)!;
    const value = totals[key]; const goal = profile.targets[key]; const kind = effectiveClass(profile, key);
    const expanded = state.expandedNutrient === key;
    const caret = `<span class="nutrient-caret" aria-hidden="true">${expanded ? '▴' : '▾'}</span>`;
    let row: string;
    if (value === undefined) row = `<div class="nutrition-row nutrient-toggle"><strong>${registry.label}</strong><span>—</span>${caret}</div>`;
    else if (kind === 'monitor') row = `<div class="nutrition-row nutrient-toggle"><strong>${registry.label}</strong><span>${value.toFixed(value < 1 ? 2 : 1)} ${registry.unit}</span><div class="bar-track neutral"><i style="width:100%"></i></div>${caret}</div>`;
    else {
      const ratio = goal === 0 ? (value > 0 ? 1 : 0) : value / goal!;
      const stateName = trackingStatus(profile, key, value);
      row = `<div class="nutrition-row nutrient-toggle"><strong>${registry.label}</strong><span>${value.toFixed(registry.unit === 'kcal' ? 0 : value < 1 ? 2 : 1)} / ${goal} ${registry.unit} · ${(ratio * 100).toFixed(0)}%</span><div class="bar-track ${stateName}"><i style="width:${Math.min(100, ratio * 100)}%"></i></div>${caret}</div>`;
    }
    if (!expanded) return `<div class="nutrition-toggle-wrap" data-action="toggle-nutrient" data-id="${key}" role="button" tabindex="0">${row}</div>`;
    const ranked = entries
      .map((entry) => ({ entry, amount: entry.totals[key] }))
      .filter((item): item is { entry: LogEntry; amount: number } => item.amount !== undefined && item.amount > 0)
      .sort((first, second) => second.amount - first.amount)
      .slice(0, 5);
    const contributors = ranked.length
      ? ranked.map(({ entry, amount }) => `<div class="contributor-row"><span>${escapeHtml(entry.foodName)} · ${entry.servings} serving${entry.servings === 1 ? '' : 's'}</span><strong>${amount.toFixed(registry.unit === 'kcal' ? 0 : amount < 1 ? 2 : 1)} ${registry.unit}</strong></div>`).join('')
      : '<p class="empty-note">No logged food contributes to this nutrient.</p>';
    return `<div class="nutrition-toggle-wrap" data-action="toggle-nutrient" data-id="${key}" role="button" tabindex="0">${row}<div class="nutrient-dropdown" data-nutrient-dropdown><div class="contributor-row contributor-head"><span>Top contributors</span><button type="button" class="text-button" data-action="toggle-nutrient" data-id="${key}" aria-label="Collapse ${escapeHtml(registry.label)}">×</button></div>${contributors}</div></div>`;
  };
  const baseTotals = baseDayTotals(baseEntries);
  const baseRows = BASE_METRICS.map((metric) => {
    const kind = effectiveBaseClass(profile, metric.key);
    if (kind === 'off') return '';
    const consumed = baseTotals[metric.key] ?? 0;
    const addButton = `<button type="button" class="base-add-button" data-action="log-base" data-id="${metric.key}" aria-label="Log ${escapeHtml(metric.label)}">+</button>`;
    if (kind === 'monitor') {
      return `<div class="base-metric"><div class="base-metric-head"><strong>${escapeHtml(metric.label)}</strong><span>${formatBaseAmount(consumed)} ${metric.unit}</span>${addButton}</div><div class="bar-track neutral"><i style="width:100%"></i></div></div>`;
    }
    const goal = baseTarget(profile, metric.key) ?? 0;
    const ratio = goal === 0 ? (consumed > 0 ? 1 : 0) : consumed / goal;
    const stateName = baseStatus(profile, metric.key, consumed);
    return `<div class="base-metric"><div class="base-metric-head"><strong>${escapeHtml(metric.label)}</strong><span>${formatBaseAmount(consumed)} / ${formatBaseAmount(goal)} ${metric.unit} · ${(ratio * 100).toFixed(0)}%</span>${addButton}</div><div class="bar-track ${stateName}"><i style="width:${Math.min(100, ratio * 100)}%"></i></div></div>`;
  }).filter(Boolean).join('');
  const baseCard = baseRows ? `<section class="card nutrition-group"><h2>Base</h2>${baseRows}</section>` : '';
  const groups = nutrientGroups.map((group) => {
    const keys = group.keys.filter(tracked);
    return keys.length ? `<section class="card nutrition-group"><h2>${group.label}</h2>${keys.map(nutrient).join('')}</section>` : '';
  }).join('');
  const { foods: foodMap, recipes: recipeMap } = recipeLookups();
  const copyDisabledReasonFor = (entry: LogEntry): string => {
    if (!canCopyEntries || !entry.recipeId) return '';
    const recipe = state.recipes.find((candidate) => candidate.id === entry.recipeId);
    if (recipe && !recipe.deletedAt) {
      const calc = recipePerServing(recipe, foodMap, recipeMap);
      if (calc.unresolved.length > 0) return 'Waiting for ingredients to sync';
      if (Object.keys(calc.perServing).length === 0) return 'Recipe has no usable nutrition';
    }
    return '';
  };
  const renderEntryRow = (entry: LogEntry): string => {
    const isRecipe = Boolean(entry.recipeId);
    const copyDisabledReason = copyDisabledReasonFor(entry);
    const nameButton = isRecipe
      ? `<div class="entry-name-wrap"><button type="button" class="food-name-button" data-action="entry-recipe" data-id="${escapeHtml(entry.id)}">${escapeHtml(entry.foodName)}</button><span class="recipe-badge">Recipe</span></div>`
      : `<button type="button" class="food-name-button" data-action="entry-nutrition" data-id="${escapeHtml(entry.foodId ?? '')}" data-entry-id="${escapeHtml(entry.id)}">${escapeHtml(entry.foodName)}</button>`;
    const copyButton = canCopyEntries
      ? `<button class="text-button" data-action="copy-log" data-id="${escapeHtml(entry.id)}"${copyDisabledReason ? ` disabled title="${escapeHtml(copyDisabledReason)}"` : ''}>Copy</button>`
      : '';
    return `<div class="nutrition-row"><div class="nutrition-entry-info">${nameButton}<span>${entry.servings} serving${entry.servings === 1 ? '' : 's'}${copyDisabledReason ? ` · <small class="muted">${escapeHtml(copyDisabledReason)}</small>` : ''}</span></div><div class="row-actions">${copyButton}<button class="text-button" data-action="edit-log" data-id="${escapeHtml(entry.id)}">Edit</button><button class="button danger-outline compact-button" data-action="delete-log" data-id="${escapeHtml(entry.id)}">Delete</button></div></div>`;
  };
  const macroDefs = ([
    ['calories', 'Calories'],
    ['totalCarbs', 'Carbs'],
    ['totalFat', 'Fat'],
    ['protein', 'Protein']
  ] as const).map(([key, label]) => ({
    key,
    label,
    unit: NUTRIENT_REGISTRY.find((entry) => entry.key === key)!.unit
  }));
  const mealMacroText = (mealEntries: LogEntry[]): string => {
    const totals = dayTotals(mealEntries);
    return macroDefs.map(({ key, label, unit }) => {
      const value = totals[key];
      return `${label} ${value === undefined ? '—' : `${formatNutrientValue(key, value)} ${unit}`}`;
    }).join(' · ');
  };
  const renderMealGroup = (meal: LogMeal | 'uncategorized', label: string, showMacros = true): string => {
    const mealEntries = entriesForMeal(state.nutritionDate, meal);
    const copyReasons = [...new Set(mealEntries.map(copyDisabledReasonFor).filter(Boolean))];
    const copyReason = copyReasons.join('; ');
    const canCopyMeal = Boolean(canCopyEntries && meal !== 'uncategorized' && mealEntries.length);
    const addButton = meal !== 'uncategorized'
      ? `<button class="meal-add-button" data-action="log-meal" data-id="${meal}" aria-label="Log ${escapeHtml(label)}">+</button>`
      : '';
    const copyMealButton = canCopyMeal
      ? `<button class="text-button" data-action="copy-meal" data-id="${meal}" aria-label="Copy ${escapeHtml(label)} meal"${copyReason ? ` disabled title="${escapeHtml(copyReason)}"` : ''}>Copy</button>`
      : '';
    return `<section class="meal-group"><div class="meal-group-header"><div><h3>${escapeHtml(label)}</h3>${showMacros ? `<p class="meal-totals">${mealMacroText(mealEntries)}</p>` : ''}</div><div class="meal-group-actions">${addButton}${copyMealButton}</div></div>${mealEntries.length ? `<div class="meal-entry-list">${mealEntries.map(renderEntryRow).join('')}</div>` : '<p class="empty-note">No entries.</p>'}</section>`;
  };
  const hasUncategorized = entries.some((entry) => entryMeal(entry) === 'uncategorized');
  const mealGroups = [
    ...LOG_MEALS.filter((meal) => meal !== 'supplement').map((meal) => ({ meal: meal as LogMeal | 'uncategorized', label: LOG_MEAL_LABELS[meal as LogMeal], showMacros: true })),
    ...(hasUncategorized ? [{ meal: 'uncategorized' as const, label: 'Uncategorized', showMacros: true }] : []),
    { meal: 'supplement' as const, label: LOG_MEAL_LABELS.supplement, showMacros: false }
  ];
  return `
    <div class="date-nav"><button data-action="nutrition-prev" aria-label="Previous day">←</button><input id="nutrition-date" type="date" max="${today()}" value="${state.nutritionDate}" /><button data-action="nutrition-today">Today</button><button data-action="nutrition-next" aria-label="Next day" ${state.nutritionDate >= today() ? 'disabled' : ''}>→</button></div>
    ${baseCard}${groups}
    ${!groups && !baseCard ? '<section class="card empty-state"><h2>No goals set</h2><p>Set targets or choose nutrients to monitor in Settings.</p><button class="button secondary" data-action="settings">Open Settings</button></section>' : ''}
    <section class="card nutrition-entries"><h2>Entries</h2>${entries.length ? mealGroups.map((group) => renderMealGroup(group.meal, group.label, group.showMacros)).join('') : '<p class="empty-note">No food logged for this day.</p>'}</section>
    ${renderHistory(profile, tracked)}`;
}

function appendInstructionInlineNodes(parent: HTMLElement, nodes: InstructionInline[]): void {
  for (const node of nodes) {
    if (node.kind === 'text') {
      parent.appendChild(document.createTextNode(node.text));
    } else if (node.kind === 'lineBreak') {
      parent.appendChild(document.createElement('br'));
    } else if (node.kind === 'boldItalic') {
      const strong = document.createElement('strong');
      const emphasis = document.createElement('em');
      strong.appendChild(emphasis);
      appendInstructionInlineNodes(emphasis, node.children);
      parent.appendChild(strong);
    } else if (node.kind === 'link') {
      const anchor = document.createElement('a');
      anchor.href = node.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      appendInstructionInlineNodes(anchor, node.children);
      parent.appendChild(anchor);
    } else {
      const element = document.createElement(node.kind === 'bold' ? 'strong' : 'em');
      appendInstructionInlineNodes(element, node.children);
      parent.appendChild(element);
    }
  }
}

function appendInstructionBlocks(parent: HTMLElement, blocks: InstructionBlock[]): void {
  for (const block of blocks) {
    if (block.kind === 'paragraph') {
      const paragraph = document.createElement('p');
      appendInstructionInlineNodes(paragraph, block.children);
      parent.appendChild(paragraph);
    } else {
      const list = document.createElement(block.kind === 'bulletList' ? 'ul' : 'ol');
      for (const item of block.items) {
        const listItem = document.createElement('li');
        appendInstructionInlineNodes(listItem, item);
        list.appendChild(listItem);
      }
      parent.appendChild(list);
    }
  }
}

/** Render instructions into a host element using DOM nodes only — never HTML. */
function mountInstructions(host: HTMLElement | null, text: string): void {
  if (!host) return;
  host.replaceChildren();
  appendInstructionBlocks(host, parseInstructions(text));
}

function mountRecipeDetailInstructions(): void {
  const recipe = state.recipes.find((candidate) => candidate.id === state.recipeDetailId);
  mountInstructions(document.getElementById('recipe-instructions-body'), recipe?.instructions ?? '');
}

function recipeBadgeHtml(recipe: Recipe): string {
  const cuisine = recipeCuisine(recipe);
  return `<span class="recipe-badge">${escapeHtml(cuisine)}</span>${recipe.type ? `<span class="recipe-badge recipe-type-badge">${escapeHtml(recipe.type)}</span>` : ''}`;
}

function recipeCardHtml(recipe: Recipe): string {
  const { foods, recipes } = recipeLookups();
  const calc = recipePerServing(recipe, foods, recipes);
  const nutrition = calc.unresolved.length > 0
    ? '<span class="recipe-card-warning" title="Waiting for ingredients to sync">⚠</span>'
    : calc.perServing.calories !== undefined
      ? `${formatNutrientValue('calories', calc.perServing.calories)} cal/serving`
      : 'No nutrition data';
  return `<button type="button" class="recipe-card" data-action="open-recipe" data-id="${escapeHtml(recipe.id)}">
    <span class="recipe-card-top"><strong>${escapeHtml(recipe.name)}</strong><span class="recipe-card-badges">${recipeBadgeHtml(recipe)}</span></span>
    <span class="recipe-card-meta">${nutrition} · ${recipe.ingredients.length} ingredient${recipe.ingredients.length === 1 ? '' : 's'} · Makes ${recipe.servings} serving${recipe.servings === 1 ? '' : 's'}</span>
  </button>`;
}

function renderRecipesPage(): string {
  if (state.recipeDetailId) return renderRecipeDetailPage(state.recipeDetailId);
  const activeRecipes = state.recipes.filter((recipe) => !recipe.deletedAt);
  if (!activeRecipes.length) {
    return `<section class="card recipe-empty"><div class="empty-state"><span>▦</span><h2>No recipes yet</h2><p>Add a recipe to get started.</p><button class="button primary" data-action="new-recipe">New recipe</button></div></section>`;
  }
  const matching = filterRecipes(state.recipes, recipeFilters);
  const filtersActive = recipeFiltersActive(recipeFilters);
  const cuisineOptions = CUISINES.map((cuisine) =>
    `<option value="${escapeHtml(cuisine)}" ${recipeFilters.cuisine === cuisine ? 'selected' : ''}>${escapeHtml(cuisine)}</option>`).join('');
  const typeOptions = RECIPE_TYPES.map((type) =>
    `<option value="${escapeHtml(type)}" ${recipeFilters.type === type ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('');
  const sortOptions = ([
    ['az', 'A-Z'], ['za', 'Z-A'], ['newest', 'Newest'], ['oldest', 'Oldest']
  ] as const).map(([value, label]) =>
    `<option value="${value}" ${recipeFilters.sort === value ? 'selected' : ''}>${label}</option>`).join('');
  return `
    <section class="card recipe-filters">
      <label class="search-box"><span>⌕</span><input id="recipe-search" type="search" placeholder="Search recipes" value="${escapeHtml(recipeFilters.search)}" aria-label="Search recipes" /></label>
      <label class="select-box"><span class="sr-only">Filter by cuisine</span><select id="recipe-cuisine-filter" aria-label="Filter by cuisine"><option value="all" ${recipeFilters.cuisine === 'all' ? 'selected' : ''}>All cuisines</option>${cuisineOptions}</select></label>
      <label class="select-box"><span class="sr-only">Filter by type</span><select id="recipe-type-filter" aria-label="Filter by type"><option value="all" ${recipeFilters.type === 'all' ? 'selected' : ''}>All types</option><option value="not-set" ${recipeFilters.type === 'not-set' ? 'selected' : ''}>Not set</option>${typeOptions}</select></label>
      <label class="select-box"><span class="sr-only">Sort recipes</span><select id="recipe-sort" aria-label="Sort recipes">${sortOptions}</select></label>
      ${filtersActive ? '<button type="button" class="button secondary" data-action="clear-recipe-filters">Clear filters</button>' : ''}
    </section>
    ${matching.length
      ? `<section class="recipe-grid">${matching.map(recipeCardHtml).join('')}</section><p class="list-footnote">${matching.length} ${matching.length === 1 ? 'recipe' : 'recipes'}</p>`
      : '<section class="card recipe-empty"><div class="empty-state"><span>⌕</span><h2>No recipes match these filters.</h2><button class="button secondary" data-action="clear-recipe-filters">Clear filters</button></div></section>'}`;
}

function renderRecipeDetailPage(recipeId: string): string {
  const recipe = state.recipes.find((candidate) => candidate.id === recipeId);
  if (!recipe || recipe.deletedAt) {
    return `<section class="card recipe-detail"><button type="button" class="text-button recipe-back" data-action="recipe-back">← Back to recipes</button><div class="empty-state"><h2>This recipe was deleted</h2><button type="button" class="button secondary" data-action="recipe-back">Back to recipes</button></div></section>`;
  }
  const { foods: foodMap, recipes: recipeMap } = recipeLookups();
  const calc = recipePerServing(recipe, foodMap, recipeMap);
  const unresolved = calc.unresolved.length > 0;
  const macro = (key: NutrientKey, unit: string) => {
    const value = calc.perServing[key];
    return value !== undefined ? `${formatNutrientValue(key, value)} ${unit}` : '—';
  };
  const nutritionHtml = unresolved
    ? '<p class="notice warning">Waiting for ingredients to sync</p>'
    : `<div class="nutrition-macro-grid recipe-detail-macros">
        <div><strong>${macro('calories', 'cal')}</strong><span>Calories</span></div>
        <div><strong>${macro('protein', 'g')}</strong><span>Protein</span></div>
        <div><strong>${macro('totalCarbs', 'g')}</strong><span>Carbs</span></div>
        <div><strong>${macro('totalFat', 'g')}</strong><span>Fat</span></div>
      </div>`;
  const ingredientRows = recipe.ingredients
    .map((ingredient) => `<div class="recipe-detail-ingredient">${escapeHtml(recipeIngredientLine(ingredient, foodMap, recipeMap))}</div>`)
    .join('');
  return `<section class="card recipe-detail">
    <button type="button" class="text-button recipe-back" data-action="recipe-back">← Back to recipes</button>
    <div class="recipe-detail-heading">
      <h2>${escapeHtml(recipe.name)}</h2>
      <div class="recipe-card-badges">${recipeBadgeHtml(recipe)}</div>
      <p class="serving-summary">Makes ${recipe.servings} serving${recipe.servings === 1 ? '' : 's'}</p>
    </div>
    <section class="recipe-detail-section"><p class="eyebrow">PER SERVING</p>${nutritionHtml}</section>
    <section class="recipe-detail-section"><p class="eyebrow">INGREDIENTS</p><div class="recipe-detail-ingredients">${ingredientRows}</div></section>
    ${recipe.instructions?.trim() ? `<section class="recipe-detail-section"><p class="eyebrow">INSTRUCTIONS</p><div id="recipe-instructions-body" class="recipe-instructions rendered-instructions"></div></section>` : ''}
    <div class="dialog-actions recipe-detail-actions">
      <button type="button" class="button secondary" data-action="recipe-back">← Back to recipes</button>
      <button type="button" class="button secondary" data-action="duplicate-recipe-page" data-id="${escapeHtml(recipe.id)}">Duplicate</button>
      <button type="button" class="button secondary" data-action="edit-recipe-page" data-id="${escapeHtml(recipe.id)}">Edit</button>
      <button type="button" class="button danger" data-action="delete-recipe-page" data-id="${escapeHtml(recipe.id)}">Delete</button>
      <button type="button" class="button primary" data-action="add-recipe-to-plan" data-id="${escapeHtml(recipe.id)}">Add to plan</button>
      <button type="button" class="button primary" data-action="log-recipe-page" data-id="${escapeHtml(recipe.id)}">Log</button>
    </div>
  </section>`;
}

function planToday(): string {
  return todayInTimezone();
}

/** Configured first day of the plan week (0 = Sunday … 6 = Saturday); defaults to Tuesday. */
function planWeekStartDay(): number {
  const parsed = Number(localStorage.getItem(settingKeys.planWeekStart));
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 6 ? parsed : 2;
}

function planAnchorDate(): string {
  return planAnchor ?? planToday();
}

function currentPlanWeekStart(): string {
  return planWeekStart(planAnchorDate(), planWeekStartDay());
}

function currentPlanMonthStart(): string {
  return planMonthStart(planAnchorDate());
}

function planPeriodLabel(): string {
  return planViewMode === 'month'
    ? formatPlanMonthLabel(currentPlanMonthStart())
    : formatPlanWeekLabel(currentPlanWeekStart());
}

function formatPlanDay(date: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

function planItemHtml(entry: PlanEntry, foods: Map<string, CatalogFood>, recipes: Map<string, Recipe>): string {
  const display = planEntryDisplay(entry, foods, recipes);
  const badge = entry.kind === 'recipe' ? 'Recipe' : entry.kind === 'food' ? 'Food' : '';
  const servings = entry.kind !== 'note' && entry.servings !== undefined
    ? ` · ${entry.servings} serving${entry.servings === 1 ? '' : 's'}`
    : '';
  return `<button type="button" class="plan-item${display.deleted ? ' deleted' : ''}" data-action="plan-item" data-id="${escapeHtml(entry.id)}"><span class="plan-item-name">${escapeHtml(display.name)}${display.deleted ? ' (deleted)' : ''}</span><span class="plan-item-meta">${badge ? `<span class="recipe-badge">${badge}</span> ` : ''}${escapeHtml(servings.trim())}</span></button>`;
}

function renderPlanPage(): string {
  const isMonth = planViewMode === 'month';
  const periodStart = isMonth ? currentPlanMonthStart() : currentPlanWeekStart();
  const dates = isMonth ? planMonthDates(periodStart) : planWeekDates(periodStart);
  const today = planToday();
  const foods = new Map(state.foods.map((food) => [food.id, food]));
  const recipes = new Map(state.recipes.map((recipe) => [recipe.id, recipe]));
  const hasEntries = state.planEntries.some((entry) => !entry.deletedAt && dates.includes(entry.date));
  const days = dates.map((date) => {
    const slots = PLAN_SLOTS.map((slot) => {
      const items = planEntriesForSlot(state.planEntries, date, slot)
        .map((entry) => planItemHtml(entry, foods, recipes))
        .join('');
      return `<div class="plan-slot"><div class="plan-slot-head"><span class="plan-slot-label">${PLAN_SLOT_LABELS[slot]}</span><button type="button" class="text-button plan-add" data-action="plan-add" data-date="${date}" data-slot="${slot}">Add</button></div><div class="plan-slot-items">${items}</div></div>`;
    }).join('');
    return `<section class="plan-day${date === today ? ' today' : ''}"><h3 class="plan-day-heading"><span>${formatPlanDay(date)}</span>${date === today ? '<em>Today</em>' : ''}</h3>${slots}</section>`;
  }).join('');
  const periodNoun = isMonth ? 'month' : 'week';
  return `<section class="card plan-week-card">
    <div class="plan-week-header">
      <button type="button" class="button secondary" data-action="plan-prev" aria-label="Previous ${periodNoun}">‹</button>
      <strong>${isMonth ? formatPlanMonthLabel(periodStart) : formatPlanWeekLabel(periodStart)}</strong>
      <button type="button" class="button secondary" data-action="plan-next" aria-label="Next ${periodNoun}">›</button>
      <button type="button" class="button secondary" data-action="plan-current">This ${periodNoun}</button>
      <span class="plan-view-toggle">
        <button type="button" class="chip ${isMonth ? '' : 'active'}" data-action="plan-view" data-view="week">Week</button>
        <button type="button" class="chip ${isMonth ? 'active' : ''}" data-action="plan-view" data-view="month">Month</button>
      </span>
    </div>
    <div class="plan-week">${days}</div>
    ${hasEntries ? '' : `<p class="plan-week-hint">Nothing planned this ${periodNoun} — use Add on any slot to plan meals, foods, or notes.</p>`}
  </section>
  ${renderShoppingList(dates, periodStart, isMonth)}`;
}

function renderShoppingList(dates: string[], periodStart: string, isMonth: boolean): string {
  const { foods, recipes } = planLookups();
  const { items, unresolved } = planShoppingList(state.planEntries, dates, foods, recipes);
  const periodLabel = isMonth ? formatPlanMonthLabel(periodStart) : formatPlanWeekLabel(periodStart);
  const rows = items.map((item) =>
    `<div class="shopping-row"><span class="shopping-name">${escapeHtml(item.name)}</span><span class="shopping-qty">${escapeHtml(shoppingListQuantity(item))}</span></div>`
  ).join('');
  return `<section class="card shopping-card">
    <div class="section-title"><div><p class="eyebrow">SHOPPING LIST</p><h2>${escapeHtml(periodLabel)}</h2></div></div>
    ${rows || '<p class="empty-note">Nothing to buy for this period.</p>'}
    ${unresolved.length ? `<p class="shopping-unresolved">Couldn't expand: ${unresolved.map(escapeHtml).join(', ')}</p>` : ''}
  </section>`;
}

function planLookups(): { foods: Map<string, CatalogFood>; recipes: Map<string, Recipe> } {
  return {
    foods: new Map(state.foods.map((food) => [food.id, food])),
    recipes: new Map(state.recipes.map((recipe) => [recipe.id, recipe]))
  };
}

function openPlanAdd(date: string, slot: PlanSlot): void {
  planFlow = { stage: 'items', date, slot, tab: 'recipes', search: '', cuisine: 'all', showAllTypes: false, servings: '1', note: '' };
  renderPlanDialog();
}

function openPlanAddForRecipe(recipe: Recipe): void {
  planFlow = {
    stage: 'servings',
    date: planToday(),
    slot: 'dinner',
    tab: 'recipes',
    search: '',
    cuisine: 'all',
    showAllTypes: false,
    target: { kind: 'recipe', id: recipe.id, name: recipe.name, defaultServings: recipe.servings },
    servings: String(recipe.servings),
    note: ''
  };
  renderPlanDialog();
}

function openPlanItemActions(entry: PlanEntry): void {
  planFlow = { stage: 'actions', date: entry.date, slot: entry.slot, tab: 'recipes', search: '', cuisine: 'all', showAllTypes: false, entry, servings: String(entry.servings ?? 1), note: entry.note ?? '' };
  renderPlanDialog();
}

function planDialogShell(title: string, body: string, actions: string): string {
  return `<section class="nutrition-detail-dialog">
    <div class="dialog-heading"><div><p class="eyebrow">MEAL PLAN</p><h2>${escapeHtml(title)}</h2></div><button type="button" class="close-button" data-action="plan-close">×</button></div>
    ${body}
    <div class="dialog-actions">${actions}</div>
  </section>`;
}

function planPickerListHtml(flow: PlanFlowState): string {
  const needle = flow.search.trim().toLowerCase();
  if (flow.tab === 'foods') {
    const foods = state.foods
      .filter((food) => !food.deletedAt && (!needle || food.name.toLowerCase().includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name));
    return foods.length
      ? foods.map((food) => `<button type="button" class="recipe-list-row plan-pick" data-action="plan-pick" data-kind="food" data-id="${escapeHtml(food.id)}"><strong>${escapeHtml(food.name)}</strong><small>${escapeHtml(food.category ?? 'Catalog food')}</small></button>`).join('')
      : '<p class="empty-note">No matching foods.</p>';
  }
  const recipes = state.recipes
    .filter((recipe) => !recipe.deletedAt)
    .filter((recipe) => !needle || recipe.name.toLowerCase().includes(needle))
    .filter((recipe) => flow.cuisine === 'all' || recipeCuisine(recipe) === flow.cuisine)
    .filter((recipe) => flow.showAllTypes || planRecipeSuggestedForSlot(recipe, flow.slot))
    .sort((a, b) => a.name.localeCompare(b.name));
  return recipes.length
    ? recipes.map((recipe) => `<button type="button" class="recipe-list-row plan-pick" data-action="plan-pick" data-kind="recipe" data-id="${escapeHtml(recipe.id)}"><strong>${escapeHtml(recipe.name)}</strong><small>${recipeBadgeHtml(recipe)} Makes ${recipe.servings} serving${recipe.servings === 1 ? '' : 's'}</small></button>`).join('')
    : '<p class="empty-note">No matching recipes.</p>';
}

function planPickerBodyHtml(flow: PlanFlowState): string {
  if (flow.tab === 'note') {
    return `<form id="plan-note-form"><label class="field-label" for="plan-note">Note</label><input id="plan-note" class="text-field" maxlength="120" placeholder="e.g. Eating out" value="${escapeHtml(flow.note)}" required /><p class="settings-copy">Shown as a reminder only — notes are never logged.</p></form>`;
  }
  const needle = flow.search;
  if (flow.tab === 'foods') {
    return `<input id="plan-search" class="text-field" type="search" value="${escapeHtml(needle)}" placeholder="Search foods" aria-label="Search foods" />
      <div id="plan-picker-body" class="plan-picker-list">${planPickerListHtml(flow)}</div>`;
  }
  const cuisineOptions = CUISINES.map((cuisine) =>
    `<option value="${escapeHtml(cuisine)}" ${flow.cuisine === cuisine ? 'selected' : ''}>${escapeHtml(cuisine)}</option>`).join('');
  const suggested = PLAN_SLOT_SUGGESTED_TYPES[flow.slot].join(', ');
  return `<div class="plan-picker-controls">
      <input id="plan-search" class="text-field" type="search" value="${escapeHtml(needle)}" placeholder="Search recipes" aria-label="Search recipes" />
      <select id="plan-cuisine" class="text-field" aria-label="Filter by cuisine"><option value="all" ${flow.cuisine === 'all' ? 'selected' : ''}>All cuisines</option>${cuisineOptions}</select>
      <button type="button" class="chip ${flow.showAllTypes ? 'active' : ''}" data-action="plan-show-all">${flow.showAllTypes ? 'Show suggested only' : 'Show all recipes'}</button>
    </div>
    ${flow.showAllTypes ? '' : `<p class="settings-copy">Showing recipes suited to ${PLAN_SLOT_LABELS[flow.slot].toLowerCase()} (${escapeHtml(suggested)}). Recipes without a type always appear.</p>`}
    <div id="plan-picker-body" class="plan-picker-list">${planPickerListHtml(flow)}</div>`;
}

function renderPlanDialog(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  const flow = planFlow;
  if (!dialog || !flow) return;
  const { foods, recipes } = planLookups();
  if (flow.stage === 'actions' && flow.entry) {
    const entry = flow.entry;
    const display = planEntryDisplay(entry, foods, recipes);
    const logState = planEntryLogState(entry, foods, recipes);
    const canLog = entry.kind !== 'note' && logState.allowed;
    const logReason = entry.kind === 'note' ? '' : logState.reason;
    const isRecipe = entry.kind === 'recipe';
    const canViewRecipe = isRecipe && display.resolved;
    const logButton = entry.kind === 'note'
      ? ''
      : `<button type="button" class="button primary" data-action="plan-log" data-id="${escapeHtml(entry.id)}" ${canLog ? '' : 'disabled'} title="${escapeHtml(logReason ?? '')}">Log</button>`;
    dialog.innerHTML = planDialogShell(
      `${formatPlanDay(entry.date)} · ${PLAN_SLOT_LABELS[entry.slot]}`,
      `<p class="plan-action-name">${escapeHtml(display.name)}${display.deleted ? ' (deleted)' : ''}</p>
       <div class="plan-action-groups">
         <section class="plan-action-section" aria-label="Plan actions">
           <p class="eyebrow">PLAN ACTIONS</p>
           <div class="plan-action-grid">
             <button type="button" class="button secondary" data-action="plan-edit-item" ${entry.kind === 'note' ? 'data-note="1"' : ''}>${entry.kind === 'note' ? 'Edit note' : 'Edit servings'}</button>
             <button type="button" class="button secondary" data-action="plan-move-item">Move</button>
             <button type="button" class="button secondary" data-action="plan-copy-item">Copy</button>
           </div>
         </section>
         ${isRecipe ? `<section class="plan-action-section" aria-label="Recipe actions"><p class="eyebrow">RECIPE</p><button type="button" class="button secondary plan-recipe-action" data-action="plan-view-recipe" data-id="${escapeHtml(entry.recipeId ?? '')}" ${canViewRecipe ? '' : 'disabled'}>View recipe</button></section>` : ''}
       </div>`,
      `<button type="button" class="button danger" data-action="plan-remove-item" data-id="${escapeHtml(entry.id)}">Delete</button>${logButton}`
    );
    openDialog(dialog);
    return;
  }
  if (flow.stage === 'items') {
    const tabs = ([['recipes', 'Recipes'], ['foods', 'Foods'], ['note', 'Note']] as const)
      .map(([kind, label]) => `<button type="button" role="tab" class="log-tab ${flow.tab === kind ? 'active' : ''}" aria-selected="${flow.tab === kind}" data-action="plan-tab" data-plan-tab="${kind}">${label}</button>`).join('');
    const isNote = flow.tab === 'note';
    dialog.innerHTML = planDialogShell(
      `Add to ${formatPlanDay(flow.date)} · ${PLAN_SLOT_LABELS[flow.slot]}`,
      `<div class="log-tabs" role="tablist">${tabs}</div>
       ${planPickerBodyHtml(flow)}`,
      isNote
        ? `<button type="button" class="button secondary" data-action="plan-close">Cancel</button><button type="submit" form="plan-note-form" class="button primary">Add</button>`
        : '<button type="button" class="button secondary" data-action="plan-close">Cancel</button>'
    );
    openDialog(dialog);
    return;
  }
  if (flow.stage === 'servings' && flow.target) {
    const target = flow.target;
    dialog.innerHTML = planDialogShell(
      `Add ${target.kind === 'recipe' ? 'recipe' : 'food'} to plan`,
      `<form id="plan-entry-form">
        <p class="settings-copy">${escapeHtml(target.name)}</p>
        <label class="field-label" for="plan-date">Date</label>
        <input id="plan-date" class="text-field" type="date" value="${flow.date}" required />
        <label class="field-label" for="plan-slot-select">Meal</label>
        <select id="plan-slot-select" class="text-field">${PLAN_SLOTS.map((slot) => `<option value="${slot}" ${flow.slot === slot ? 'selected' : ''}>${PLAN_SLOT_LABELS[slot]}</option>`).join('')}</select>
        <label class="field-label" for="plan-servings">Servings</label>
        <input id="plan-servings" class="text-field" type="number" min="0.01" max="100" step="0.01" value="${escapeHtml(flow.servings)}" required />
      </form>`,
      `<button type="button" class="button secondary" data-action="plan-back">Back</button><button type="button" class="button secondary" data-action="plan-close">Cancel</button><button type="submit" form="plan-entry-form" class="button primary">Add to plan</button>`
    );
    openDialog(dialog);
    return;
  }
  if ((flow.stage === 'move' || flow.stage === 'copy') && flow.entry) {
    const entry = flow.entry;
    const isMove = flow.stage === 'move';
    const formId = isMove ? 'plan-move-form' : 'plan-copy-form';
    dialog.innerHTML = planDialogShell(
      `${isMove ? 'Move' : 'Copy'} ${entry.kind === 'note' ? 'note' : 'item'}`,
      `<form id="${formId}">
        <p class="settings-copy">${escapeHtml(planEntryDisplay(entry, foods, recipes).name)}</p>
        <label class="field-label" for="plan-date">Date</label>
        <input id="plan-date" class="text-field" type="date" value="${entry.date}" required />
        <label class="field-label" for="plan-slot-select">Meal</label>
        <select id="plan-slot-select" class="text-field">${PLAN_SLOTS.map((slot) => `<option value="${slot}" ${entry.slot === slot ? 'selected' : ''}>${PLAN_SLOT_LABELS[slot]}</option>`).join('')}</select>
      </form>`,
      `<button type="button" class="button secondary" data-action="plan-back">Back</button><button type="button" class="button secondary" data-action="plan-close">Cancel</button><button type="submit" form="${formId}" class="button primary">${isMove ? 'Move' : 'Copy'}</button>`
    );
    openDialog(dialog);
    return;
  }
  if (flow.stage === 'edit' && flow.entry) {
    const entry = flow.entry;
    const isNote = entry.kind === 'note';
    dialog.innerHTML = planDialogShell(
      isNote ? 'Edit note' : 'Edit servings',
      `<form id="plan-edit-form">
        ${isNote
          ? `<label class="field-label" for="plan-note">Note</label><input id="plan-note" class="text-field" maxlength="120" value="${escapeHtml(entry.note ?? '')}" required />`
          : `<label class="field-label" for="plan-servings">Servings</label><input id="plan-servings" class="text-field" type="number" min="0.01" max="100" step="0.01" value="${entry.servings ?? 1}" required />`}
      </form>`,
      `<button type="button" class="button secondary" data-action="plan-back">Back</button><button type="button" class="button secondary" data-action="plan-close">Cancel</button><button type="submit" form="plan-edit-form" class="button primary">Save</button>`
    );
    openDialog(dialog);
  }
}

function niceStep(target: number): number {
  const power = Math.pow(10, Math.floor(Math.log10(target)));
  const normalized = target / power;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
  return step * power;
}

function trendChartSvg(dates: readonly string[], values: readonly (number | undefined)[], goal: number | undefined, key: NutrientKey, unit: string): string {
  const width = 640;
  const height = 230;
  const margin = { top: 20, right: 14, bottom: 34, left: 48 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const defined = values.filter((value): value is number => value !== undefined);
  if (!defined.length) {
    return `<svg viewBox="0 0 ${width} ${height}" class="nutrition-trend" role="img" aria-label="No ${dates.length}-day trend data"><text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="#85918a" font-size="12">No food logged in this range</text></svg>`;
  }
  const rawMax = Math.max(1, ...defined, goal ?? 0);
  const step = niceStep(rawMax / 4);
  const max = Math.max(step, Math.ceil(rawMax / step) * step);
  const xFor = (index: number): number => dates.length === 1 ? margin.left + plotWidth / 2 : margin.left + index / (dates.length - 1) * plotWidth;
  const yFor = (value: number): number => margin.top + plotHeight - value / max * plotHeight;
  const format = (value: number): string => Math.abs(value) >= 100 ? String(Math.round(value)) : formatNutrientValue(key, value);
  const dayFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, index) => {
    const value = index * step;
    const y = yFor(value);
    return `<line x1="${margin.left}" x2="${margin.left + plotWidth}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#eef0ea"/><text x="${margin.left - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#85918a">${format(value)}</text>`;
  }).join('');
  const segments: string[] = [];
  const dots: string[] = [];
  let current: string[] = [];
  values.forEach((value, index) => {
    if (value === undefined) {
      if (current.length) segments.push(current.join(' '));
      current = [];
      return;
    }
    const x = xFor(index).toFixed(1);
    const y = yFor(value).toFixed(1);
    current.push(`${x},${y}`);
    dots.push(`<circle cx="${x}" cy="${y}" r="2.6" fill="#183c31"><title>${dayFormat.format(new Date(dates[index] + 'T12:00:00'))}: ${formatNutrientValue(key, value)} ${unit}</title></circle>`);
  });
  if (current.length) segments.push(current.join(' '));
  const polylines = segments.map((points) => `<polyline fill="none" stroke="#183c31" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${points}"/>`).join('');
  const everyDay = dates.length <= 10;
  const labelCount = everyDay ? dates.length : 8;
  const xLabels = Array.from({ length: labelCount }, (_, index) => {
    const dayIndex = everyDay ? index : Math.round(index * (dates.length - 1) / (labelCount - 1));
    return `<text x="${xFor(dayIndex).toFixed(1)}" y="${height - 10}" text-anchor="middle" font-size="10" fill="#85918a">${dayFormat.format(new Date(dates[dayIndex] + 'T12:00:00'))}</text>`;
  }).join('');
  const goalY = yFor(goal ?? 0);
  const goalLabelY = goal !== undefined && goalY - 6 < margin.top + 4 ? goalY + 12 : goalY - 6;
  const goalLine = goal !== undefined && goal <= max
    ? `<line x1="${margin.left}" x2="${margin.left + plotWidth}" y1="${goalY.toFixed(1)}" y2="${goalY.toFixed(1)}" stroke="#bf7a16" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${margin.left + 6}" y="${goalLabelY.toFixed(1)}" font-size="10" font-weight="700" fill="#bf7a16" style="paint-order:stroke" stroke="#fbfcf9" stroke-width="3">Goal ${format(goal)} ${unit}</text>`
    : '';
  const baseline = `<line x1="${margin.left}" x2="${margin.left + plotWidth}" y1="${margin.top + plotHeight}" y2="${margin.top + plotHeight}" stroke="#dfe5dc"/>`;
  return `<svg viewBox="0 0 ${width} ${height}" class="nutrition-trend" role="img" aria-label="${key} ${dates.length}-day trend">${ticks}${baseline}${polylines}${dots.join('')}${goalLine}${xLabels}<text x="${margin.left}" y="${margin.top - 6}" font-size="10" font-weight="700" fill="#85918a">Daily total (${unit})</text></svg>`;
}

function renderHistory(profile: Profile, tracked: (key: NutrientKey) => boolean): string {
  const days = state.historyDays;
  if (!days) {
    return `<div class="history-dropdown-wrap"><label class="sr-only" for="history-range">History range</label><select id="history-range" class="history-dropdown"><option value="" selected>View history</option><option value="7">View 7-day history</option><option value="30">View 30-day history</option></select></div>`;
  }
  const dates = Array.from({ length: days }, (_, index) => addDays(state.nutritionDate, index - days + 1));
  const dayEntries = dates.map((date) => state.entries.filter((entry) => entry.date === date));
  const rows = dayEntries.map((entries) => entries.filter((entry) => !entry.baseMetric));
  const summary = averages(rows);
  const baseSummary = baseAverages(dayEntries);
  const keys = NUTRIENT_REGISTRY.map((entry) => entry.key).filter(tracked);
  const trendKey = state.trendKey && keys.includes(state.trendKey) ? state.trendKey : keys[0];
  const trendEntry = trendKey ? NUTRIENT_REGISTRY.find((entry) => entry.key === trendKey) : undefined;
  const values = trendKey ? rows.map((row) => dayTotals(row)[trendKey]) : [];
  const goal = trendKey ? profile.targets[trendKey] : undefined;
  const trendOptions = keys.map((key) => {
    const entry = NUTRIENT_REGISTRY.find((candidate) => candidate.key === key)!;
    return `<option value="${key}" ${key === trendKey ? 'selected' : ''}>${escapeHtml(entry.label)}</option>`;
  }).join('');
  const nutrientRows = keys.map((key) => {
    const entry = NUTRIENT_REGISTRY.find((candidate) => candidate.key === key)!;
    const value = summary.totals[key];
    const target = profile.targets[key];
    const kind = effectiveClass(profile, key);
    const percent = target !== undefined && value !== undefined ? `${(value / target * 100).toFixed(0)}%` : kind === 'limit' ? 'No limit' : '';
    return `<div class="nutrition-row"><strong>${entry.label}</strong><span>${value === undefined ? '—' : `${value.toFixed(entry.unit === 'kcal' ? 0 : 1)} ${entry.unit}`}${percent ? ` · ${percent}` : ''}</span></div>`;
  }).join('');
  const baseRows = BASE_METRICS.map((metric) => {
    const kind = effectiveBaseClass(profile, metric.key);
    if (kind === 'off') return '';
    const value = baseSummary.totals[metric.key];
    const target = baseTarget(profile, metric.key);
    const percent = target !== undefined && target > 0 && value !== undefined ? `${(value / target * 100).toFixed(0)}%` : '';
    return `<div class="nutrition-row"><strong>${escapeHtml(metric.label)}</strong><span>${value === undefined ? '—' : `${formatBaseAmount(value)} ${metric.unit}`}${percent ? ` · ${percent}` : ''}</span></div>`;
  }).filter(Boolean).join('');
  const baseHistory = baseRows ? `<p class="eyebrow history-base-label">Base</p>${baseRows}` : '';
  const trend = trendKey && trendEntry
    ? `<label class="field-label" for="history-trend-key">Trend nutrient</label><select id="history-trend-key" class="text-field">${trendOptions}</select>${trendChartSvg(dates, values, goal, trendKey, trendEntry.unit)}`
    : '';
  return `<section class="card nutrition-history"><div class="section-title"><div><p class="eyebrow">HISTORY</p><h2>${days}-day averages</h2></div><button class="text-button" data-action="hide-history">Close</button></div><div class="history-dropdown-wrap history-range-open"><label class="sr-only" for="history-range">History range</label><select id="history-range" class="history-dropdown"><option value="" disabled>View history</option><option value="7" ${days === 7 ? 'selected' : ''}>View 7-day history</option><option value="30" ${days === 30 ? 'selected' : ''}>View 30-day history</option></select></div><p class="privacy-note">${baseSummary.included} of ${baseSummary.total} days logged</p>${nutrientRows}${baseHistory}${trend}</section>`;
}

function renderSettings(lastSync: string | null, stale: boolean): string {
  const endpoint = localStorage.getItem(settingKeys.endpoint) ?? '';
  const lookupEndpoint = localStorage.getItem(settingKeys.lookupEndpoint) ?? '';
  return `
    ${stale ? '<div class="notice warning">Your pantry has not synced in over a day. Open this page while online to catch up.</div>' : ''}
    <section class="card settings-card"><div class="section-title"><div><p class="eyebrow">CURRENT PROFILE</p><h2>${escapeHtml(state.profile?.name ?? '')}</h2></div></div><p class="settings-copy">Nutrition goals and daily logs belong to this profile.</p><div class="sync-buttons"><button class="button secondary" data-action="edit-goals">Edit goals</button><button class="button secondary" data-action="switch-profile">Switch user</button></div></section>
    <section class="card settings-card">
      <div class="section-title"><div><p class="eyebrow">EXPIRATION ALERTS</p><h2>When should I be alerted?</h2></div><span class="section-icon">◷</span></div>
      <p class="settings-copy">Set the default number of days before expiration. Individual food items can override this.</p>
      <label class="field-label" for="alert-window">Alert window in days</label>
      <div class="inline-field"><input id="alert-window" type="number" min="1" max="3650" value="${alertWindow()}" /><span>days before expiration</span></div>
      <button class="button primary" data-action="save-window">Save alert window</button>
    </section>
    <section class="card settings-card">
      <div class="section-title"><div><p class="eyebrow">MEAL PLAN</p><h2>When does your plan week start?</h2></div><span class="section-icon">▦</span></div>
      <p class="settings-copy">Choose the first day of the week shown on the Plan tab. You can also switch between week and month views there.</p>
      <label class="field-label" for="plan-week-start">First day of the week</label>
      <select id="plan-week-start" class="text-field plan-week-start-select">${PLAN_WEEKDAYS.map((day, index) => `<option value="${index}" ${planWeekStartDay() === index ? 'selected' : ''}>${day}</option>`).join('')}</select>
      <button class="button primary" data-action="save-plan-week-start">Save week start</button>
    </section>
    <section class="card settings-card">
      <div class="section-title"><div><p class="eyebrow">DEVICE SYNC</p><h2>Keep your devices in sync</h2></div><span class="section-icon">↻</span></div>
      <p class="settings-copy">Connect to the AWS sync endpoint to share your pantry between phones. Your secret is stored only on this device and is never part of the app build.</p>
      <label class="field-label" for="sync-endpoint">Sync endpoint URL</label><input id="sync-endpoint" class="text-field" type="url" autocomplete="url" placeholder="https://…lambda-url…on.aws" value="${escapeHtml(endpoint)}" />
      <label class="field-label" for="lookup-endpoint">Barcode lookup endpoint URL</label><input id="lookup-endpoint" class="text-field" type="url" autocomplete="url" placeholder="https://…lambda-url…on.aws" value="${escapeHtml(lookupEndpoint)}" />
      <label class="field-label" for="sync-secret">Shared sync secret</label><input id="sync-secret" class="text-field" type="password" autocomplete="new-password" placeholder="Enter once; leave blank to keep the saved secret" />
      <div class="sync-detail"><span>Last synced</span><strong>${lastSync ? `${escapeHtml(new Date(lastSync).toLocaleString())}${stale ? ' · Stale' : ''}` : 'Never'}</strong></div>
      <div class="sync-buttons settings-sync-actions"><button class="button primary" data-action="save-sync">Save sync settings</button><button class="button primary" data-action="sync-now" ${state.syncing ? 'disabled' : ''}>${state.syncing ? 'Syncing…' : '↻ Sync now'}</button></div>
      <p class="privacy-note">Sync is best-effort. The app always works offline with local data.</p>
      <p class="privacy-note">Nutrition sources: <a href="https://fdc.nal.usda.gov/" target="_blank" rel="noopener">USDA FoodData Central (CC0)</a> and <a href="https://world.openfoodfacts.org/" target="_blank" rel="noopener">Open Food Facts (ODbL)</a>.</p>
    </section>
    <section class="card settings-card safety-card">
      <div class="section-title"><div><p class="eyebrow">YOUR DATA</p><h2>Keep a copy of your pantry</h2></div><span class="section-icon">↓</span></div>
      <p class="settings-copy">Export a CSV backup at any time. Clearing browser data or losing your phone can remove unsynced items.</p>
      <div class="sync-buttons settings-data-actions"><button class="button secondary" data-action="export">↓ Export CSV backup</button><button class="button secondary" data-action="export-nutrition">↓ Export nutrition JSON</button><button class="button secondary" data-action="persist">Protect local storage</button><button class="button primary" data-action="import-nutrition">↑ Import nutrition JSON</button></div>
      <p id="storage-status" class="privacy-note">${escapeHtml(state.persistStatus)}</p>
    </section>`;
}

function statCard(title: string, value: number, tone: string, action: string, detail = ''): string {
  return `<button type="button" class="stat-card ${tone}" data-action="${action}" aria-label="View ${title.toLowerCase()} items"><span class="stat-top"><span>${title}</span><span class="stat-spark" aria-hidden="true">↗</span></span><strong>${value}</strong><small class="stat-detail">${detail || '&nbsp;'}</small></button>`;
}

function bucketRow(label: string, count: number, tone: string): string {
  return `<div class="bucket-row"><span class="bucket-dot ${tone}"></span><span>${label}</span><strong>${count}</strong></div>`;
}

function renderFoodList(items: FoodItem[], compact: boolean, table = false): string {
  const sorted = table ? items : [...items].sort((first, second) => first.expirationDate.localeCompare(second.expirationDate));
  return sorted.map((item) => {
    const days = daysBetween(today(), item.expirationDate);
    const status = days < 0 ? 'expired' : days <= 7 ? 'urgent' : days <= (item.notifyWindow ?? alertWindow()) ? 'soon' : 'good';
    const expiryText = days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days`;
    return `<article class="food-row ${compact ? 'compact' : ''} ${table ? 'table-row' : ''} ${status}">
      <span class="food-avatar ${status}">${escapeHtml(item.name.slice(0, 1).toUpperCase())}</span>
      <span class="food-info"><button class="food-name-button" data-action="nutrition-detail" data-id="${escapeHtml(item.id)}"><strong>${escapeHtml(item.name)}</strong></button><small>${escapeHtml(item.category)} · ${item.calories} cal${item.notifyWindow ? ` · ${item.notifyWindow}d alert` : ''}${item.possibleDuplicate ? ' · Possible duplicate' : ''}</small>${item.category !== 'Medicine' ? nutritionIndicator(item) : ''}</span>
      <span class="expiry-label"><i></i>${escapeHtml(item.expirationDate)}<small>${expiryText}</small></span>
      <span class="quantity-label"><strong>${item.quantity}</strong><small>${item.quantity === 1 ? 'item' : 'items'}</small></span>
      <span class="row-actions">
        <button class="mini-button" data-action="used" data-id="${escapeHtml(item.id)}" aria-label="Use one ${escapeHtml(item.name)}" title="Use one">−</button>
        <button class="mini-button" data-action="edit" data-id="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}" title="Edit">✎</button>
        <button class="mini-button delete" data-action="delete" data-id="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.name)}" title="Delete">×</button>
      </span>
    </article>`;
  }).join('');
}

function returnToRecipeEditorFromFoodModal(): void {
  recipeNewFoodReturn = false;
  pendingItemDraft = undefined;
  editingCatalogFoodId = undefined;
  clearActiveFormDraft();
  resetScannedFoodData();
  if (recipeEditorState) showRecipeEditor();
  else document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
}

function finishRecipeNewFood(catalogFood?: CatalogFood, item?: FoodItem): void {
  if (!recipeNewFoodReturn) return;
  recipeNewFoodReturn = false;
  if (!recipeEditorState) return;
  const foodId = catalogFood?.id ?? (item ? catalogFoodFromItem(item)?.id : undefined);
  const food = foodId ? state.foods.find((candidate) => candidate.id === foodId && !candidate.deletedAt) : undefined;
  if (food && !recipeEditorState.ingredients.some((ingredient) => ingredient.foodId === food.id)) {
    recipeEditorState.ingredients.push({ foodId: food.id, servings: 1 });
  } else if (!food) {
    state.notice = 'Saved to your pantry, but it has no nutrition data to use as a recipe ingredient.';
    syncAppNotice();
  }
  showRecipeEditor();
}

function showItemDialog(id?: string): void {
  state.editingId = id;
  const item = id ? state.items.find((candidate) => candidate.id === id) : undefined;
  const draft = item ? undefined : pendingItemDraft;
  const selectedCategory = item?.category ?? draft?.category;
  const isMedicine = selectedCategory === 'Medicine';
  const pantryFieldsVisible = Boolean(item || draft?.addToPantry || isMedicine);
  if (item) {
    scannedBarcode = item.barcode;
    scannedNutrition = item.nutrition;
    scannedServingsBasis = item.nutrition?.servingsBasis;
    scannedNutritionPending = item.nutritionPending ?? false;
  } else if (!scannedBarcode && !scannedNutrition && !scannedNutritionPending) {
    scannedBarcode = undefined;
    scannedNutrition = undefined;
    scannedServingsBasis = undefined;
    scannedNutritionPending = false;
  }
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  dialog.innerHTML = `
    <form id="item-form" class="item-form">
      <div class="dialog-heading"><div><h2>${item ? 'Edit food' : 'Add food'}</h2></div><button type="button" class="close-button" data-action="close-dialog" aria-label="Close">×</button></div>
      ${item?.category === 'Medicine' ? '' : `<div class="scan-options"><button type="button" class="button secondary" id="scan-barcode-button" data-action="scan-barcode">${item ? 'Scan / change barcode' : 'Scan barcode'}</button><button type="button" class="button secondary" id="scan-nutrition-label">Scan nutrition label</button><input id="nutrition-label-photo" class="sr-only" type="file" accept="image/*" capture="environment" tabindex="-1" /></div><p id="nutrition-label-status" class="nutrition-ocr-status" role="status" hidden></p>`}
      <label class="field-label" for="item-name">Food name</label><input id="item-name" name="name" class="text-field" required maxlength="120" placeholder="e.g. Whole milk" value="${escapeHtml(item?.name ?? draft?.name ?? '')}" />
      ${item ? '' : '<button type="button" class="button secondary usda-entry-button" id="search-usda-button" data-action="search-usda">Search USDA</button>'}
      <label class="field-label" for="item-category">Category</label><select id="item-category" name="category" class="text-field" required><option value="" disabled ${!FOOD_CATEGORIES.some((category) => category === selectedCategory) ? 'selected' : ''}>Choose a category</option>${FOOD_CATEGORIES.map((category) => `<option value="${escapeHtml(category)}" ${selectedCategory === category ? 'selected' : ''}>${escapeHtml(category)}</option>`).join('')}</select>
      ${item ? '' : `<label class="add-to-pantry"><input id="add-to-pantry" type="checkbox" ${pantryFieldsVisible ? 'checked' : ''} ${isMedicine ? 'disabled' : ''} /><span>Add to pantry?</span></label>`}
      <fieldset id="pantry-fields" class="pantry-fields" ${pantryFieldsVisible ? '' : 'hidden disabled'}>
        <div class="expiration-field"><label class="field-label" for="item-expiration">Expiration date</label><input id="item-expiration" class="text-field" type="date" name="expirationDate" required value="${escapeHtml(item?.expirationDate ?? draft?.expirationDate ?? '')}" /></div>
        <div class="form-pair pantry-quantity-servings ${isMedicine ? 'single-column' : ''}"><div><label class="field-label" for="item-quantity">Quantity</label><input id="item-quantity" class="text-field" type="number" name="quantity" min="1" step="1" required value="${item?.quantity ?? draft?.quantity ?? 1}" /></div><div id="nutrition-servings-field" ${isMedicine ? 'hidden' : ''}><label class="field-label" for="item-servings">Servings per container ${scannedServingsBasis === 'computed' ? '<span class="muted">(estimated)</span>' : ''}</label><input id="item-servings" class="text-field" type="number" name="servingsPerContainer" min="0.1" step="0.00001" ${isMedicine ? 'disabled' : ''} value="${draft?.servingsPerContainer || scannedNutrition?.servingsPerContainer || ''}" placeholder="Add nutrition first" /></div></div>
        <div class="alert-window-field"><label class="field-label" for="item-notify">Alert window <span class="muted">(optional override)</span></label><div class="inline-field"><input id="item-notify" class="text-field" name="notifyWindow" type="number" min="1" step="1" value="${item?.notifyWindow ?? draft?.notifyWindow ?? ''}" placeholder="${alertWindow()}" /><span>days before expiration</span></div></div>
      </fieldset>
      ${item?.category === 'Medicine' ? '' : '<button type="button" id="nutrition-edit-button" class="button secondary nutrition-edit-button" data-action="edit-nutrition">Add or edit nutrition</button>'}
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button class="button primary" type="submit">${item ? 'Save changes' : pantryFieldsVisible ? 'Add to pantry' : 'Save for tracking'}</button></div>
    </form>`;
  openDialog(dialog);
  dialog.oncancel = (event) => {
    if (recipeNewFoodReturn && recipeEditorState && !state.editingId) {
      event.preventDefault();
      returnToRecipeEditorFromFoodModal();
      return;
    }
    clearActiveFormDraft();
    resetScannedFoodData();
  };
  persistActiveFormDraft();
  dialog.querySelector<HTMLInputElement>('#item-name')?.focus();
  const categorySelect = dialog.querySelector<HTMLSelectElement>('#item-category');
  const addToPantryCheckbox = dialog.querySelector<HTMLInputElement>('#add-to-pantry');
  const pantryFields = dialog.querySelector<HTMLFieldSetElement>('#pantry-fields');
  const submitButton = dialog.querySelector<HTMLButtonElement>('#item-form button[type="submit"]');
  const scanButton = dialog.querySelector<HTMLButtonElement>('#scan-barcode-button');
  const servingsField = dialog.querySelector<HTMLElement>('#nutrition-servings-field');
  const quantityServingsRow = dialog.querySelector<HTMLElement>('.pantry-quantity-servings');
  const nutritionEditButton = dialog.querySelector<HTMLButtonElement>('#nutrition-edit-button');
  const servingsInput = dialog.querySelector<HTMLInputElement>('#item-servings');
  const labelButton = dialog.querySelector<HTMLButtonElement>('#scan-nutrition-label');
  const labelPhoto = dialog.querySelector<HTMLInputElement>('#nutrition-label-photo');
  const labelStatus = dialog.querySelector<HTMLElement>('#nutrition-label-status');
  const usdaButton = dialog.querySelector<HTMLButtonElement>('#search-usda-button');
  const updatePantryFields = () => {
    const medicine = categorySelect?.value === 'Medicine';
    if (medicine && addToPantryCheckbox) addToPantryCheckbox.checked = true;
    if (addToPantryCheckbox) addToPantryCheckbox.disabled = Boolean(medicine);
    const visible = Boolean(item || medicine || addToPantryCheckbox?.checked);
    // USDA search only applies to foods saved for nutrition tracking, not pantry items.
    if (usdaButton) usdaButton.hidden = Boolean(item) || visible;
    if (pantryFields) {
      pantryFields.hidden = !visible;
      pantryFields.disabled = !visible;
    }
    if (submitButton && !item) submitButton.textContent = visible ? 'Add to pantry' : 'Save for tracking';
    if (servingsInput) {
      servingsInput.disabled = Boolean(medicine);
      if (medicine) servingsInput.value = '';
    }
  };
  addToPantryCheckbox?.addEventListener('change', updatePantryFields);
  labelButton?.addEventListener('click', () => labelPhoto?.click());
  labelPhoto?.addEventListener('change', async () => {
    const image = labelPhoto.files?.[0];
    if (!image || !labelButton || !labelStatus) return;
    const itemForm = dialog.querySelector<HTMLFormElement>('#item-form');
    labelButton.disabled = true;
    labelButton.textContent = 'Reading label…';
    labelStatus.hidden = false;
    labelStatus.textContent = 'Loading OCR engine…';
    try {
      const result = await recognizeNutritionLabel(image, (progress) => {
        labelStatus.textContent = `Reading nutrition label… ${Math.round(progress * 100)}%`;
      });
      if (itemForm && !state.editingId) pendingItemDraft = captureItemDraft(itemForm);
      const currentServings = pendingItemDraft?.servingsPerContainer
        ? Number(pendingItemDraft.servingsPerContainer)
        : undefined;
      const existingServings = state.editingId
        ? state.items.find((candidate) => candidate.id === state.editingId)?.nutrition?.servingsPerContainer
        : undefined;
      const servingsPerContainer = result.nutrition.servingsPerContainer ?? currentServings ?? existingServings;
      const nutritionDraft: NutritionData = {
        ...result.nutrition,
        ...(servingsPerContainer ? {
          servingsPerContainer,
          servingsBasis: result.nutrition.servingsPerContainer
            ? 'label'
            : currentServings
              ? 'user'
              : 'label'
        } : {})
      };
      if (pendingItemDraft && servingsPerContainer) {
        pendingItemDraft.servingsPerContainer = String(servingsPerContainer);
      }
      scannedNutrition = nutritionDraft;
      scannedServingsBasis = nutritionDraft.servingsBasis ?? 'label';
      scannedNutritionPending = false;
      const servingsMessage = [
        result.servingSizeFound ? '' : ' Serving size was not detected; enter it before saving.',
        nutritionDraft.servingsPerContainer ? '' : ' Servings per container was not detected; enter it on the food form to calculate package totals.'
      ].filter(Boolean).join('');
      nutritionEditorOrigin = state.editingId ? 'item' : undefined;
      showNutritionEditor(
        state.editingId,
        nutritionDraft,
        `Detected ${result.extracted.length} nutrient values. Review and correct the OCR results.${servingsMessage}`
      );
      if (!result.servingSizeFound) {
        const amount = document.querySelector<HTMLInputElement>('#nutrition-serving-amount');
        if (amount) amount.value = '';
      }
    } catch (error) {
      labelStatus.textContent = error instanceof Error
        ? error.message
        : 'Could not read the nutrition label. Try another photo.';
    } finally {
      labelButton.disabled = false;
      labelButton.textContent = 'Scan nutrition label';
      labelPhoto.value = '';
    }
  });
  categorySelect?.addEventListener('change', () => {
    const isMedicine = categorySelect.value === 'Medicine';
    if (scanButton) scanButton.hidden = isMedicine;
    if (servingsField) servingsField.hidden = isMedicine;
    if (quantityServingsRow) quantityServingsRow.classList.toggle('single-column', isMedicine);
    if (nutritionEditButton) nutritionEditButton.hidden = isMedicine;
    updatePantryFields();
  });
  updatePantryFields();
}

function showDeleteConfirmation(id: string): void {
  const item = state.items.find((candidate) => candidate.id === id);
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!item || !dialog) return;
  state.editingId = undefined;
  dialog.innerHTML = `
    <section class="delete-confirmation" aria-labelledby="delete-confirmation-title">
      <div class="dialog-heading"><div><p class="eyebrow">DELETE FROM YOUR PANTRY</p><h2 id="delete-confirmation-title">Delete this food?</h2></div><button type="button" class="close-button" data-action="cancel-delete" aria-label="Close">×</button></div>
      <p class="settings-copy">Are you sure you want to delete <strong>${escapeHtml(item.name)}</strong>? You can undo this from the confirmation message.</p>
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="cancel-delete">Cancel</button><button type="button" class="button danger" data-action="confirm-delete" data-id="${escapeHtml(id)}">Delete food</button></div>
    </section>`;
  openDialog(dialog);
  dialog.querySelector<HTMLButtonElement>('[data-action="cancel-delete"]')?.focus();
}

function showUsedConfirmation(id: string): void {
  const item = state.items.find((candidate) => candidate.id === id);
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!item || !dialog) return;
  state.editingId = undefined;
  const removesLastItem = item.quantity === 1;
  dialog.innerHTML = `
    <section class="delete-confirmation" aria-labelledby="used-confirmation-title">
      <div class="dialog-heading"><div><p class="eyebrow">UPDATE YOUR PANTRY</p><h2 id="used-confirmation-title">Mark one as used?</h2></div><button type="button" class="close-button" data-action="cancel-used" aria-label="Close">×</button></div>
      <p class="settings-copy">${removesLastItem
        ? `This is your last <strong>${escapeHtml(item.name)}</strong>. Marking it used will make it no longer appear in your pantry.`
        : `Are you sure you want to subtract one <strong>${escapeHtml(item.name)}</strong> from your pantry?`}</p>
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="cancel-used">Cancel</button><button type="button" class="button primary" data-action="confirm-used" data-id="${escapeHtml(id)}">Use one</button></div>
    </section>`;
  openDialog(dialog);
  dialog.querySelector<HTMLButtonElement>('[data-action="cancel-used"]')?.focus();
}

function showNutritionDetailDialog(id: string): void {
  const item = state.items.find((candidate) => candidate.id === id);
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!item || !dialog) return;
  editingCatalogFoodId = undefined;
  state.editingId = id;
  dialog.innerHTML = `
    <section class="nutrition-detail-dialog">
      ${nutritionDetailHtml(item, 'close-dialog')}
      ${item.category === 'Medicine' ? '' : '<div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Close</button><button type="button" class="button primary" data-action="edit-nutrition" data-id="' + escapeHtml(item.id) + '">Edit nutrition</button></div>'}
    </section>`;
  openDialog(dialog);
}

function catalogFoodMismatchWarning(foodId: string, expectedName?: string): string | undefined {
  const food = state.foods.find((candidate) => candidate.id === foodId);
  if (!food || !expectedName) return undefined;
  if (food.name.trim().toLocaleLowerCase() === expectedName.trim().toLocaleLowerCase()) return undefined;
  console.error('Catalog food name mismatch', { foodId, expectedName, actualName: food.name });
  return `This entry was logged as "${expectedName}", but it resolves to "${food.name}". The nutrition shown may belong to a different food.`;
}

function showCatalogNutritionDetailDialog(id: string, warning?: string): void {
  const food = state.foods.find((candidate) => candidate.id === id);
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!food || !dialog) throw new Error('The nutrition information for this food is no longer available.');
  state.editingId = undefined;
  editingCatalogFoodId = id;
  const returnAction = logDialogContext ? 'return-to-log' : recipeEditorNutritionReturn ? 'back-to-recipe-editor' : 'close-dialog';
  const returnLabel = logDialogContext ? 'Back to logging' : recipeEditorNutritionReturn ? 'Back to recipe editor' : 'Close';
  dialog.innerHTML = `
    <section class="nutrition-detail-dialog">
      ${warning ? `<p class="nutrition-ocr-note">${escapeHtml(warning)}</p>` : ''}
      ${nutritionDetailHtml(food, returnAction)}
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="${returnAction}">${returnLabel}</button><button type="button" class="button primary" data-action="edit-nutrition" data-id="${escapeHtml(food.id)}" data-food-source="catalog">Edit nutrition</button></div>
    </section>`;
  openDialog(dialog);
  dialog.oncancel = (event) => {
    if (logDialogContext) {
      event.preventDefault();
      returnToLogDialog();
    } else if (recipeEditorNutritionReturn && recipeEditorState) {
      event.preventDefault();
      recipeEditorNutritionReturn = false;
      editingCatalogFoodId = undefined;
      showRecipeEditor();
    } else {
      editingCatalogFoodId = undefined;
    }
  };
}

function returnToLogDialog(): void {
  const context = logDialogContext;
  if (!context) throw new Error('The food log form is no longer available.');
  const entry = context.entryId
    ? state.entries.find((candidate) => candidate.id === context.entryId)
    : undefined;
  if (context.entryId && !entry) throw new Error('The food log entry is no longer available.');
  logDialogContext = undefined;
  editingCatalogFoodId = undefined;
  if (context.recipeId) {
    const recipe = state.recipes.find((candidate) => candidate.id === context.recipeId);
    if (entry) {
      showLogEntryDialog(undefined, entry, context.servings, context.date, context.meal ?? '');
    } else if (recipe && !recipe.deletedAt) {
      showLogRecipeDialog(recipe, context.servings, context.date, context.meal ?? '');
    } else {
      throw new Error('This recipe is no longer available.');
    }
    return;
  }
  const food = state.foods.find((candidate) => candidate.id === context.foodId);
  if (!food) throw new Error('The nutrition information for this food is no longer available.');
  showLogEntryDialog(food, entry, context.servings, context.date, context.meal ?? '');
}

function showNutritionEditor(id?: string, draft?: NutritionData, notice?: string, catalogFoodId?: string): void {
  editingCatalogFoodId = catalogFoodId;
  const item = catalogFoodId
    ? state.foods.find((candidate) => candidate.id === catalogFoodId)
    : id ? state.items.find((candidate) => candidate.id === id) : undefined;
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  dialog.innerHTML = nutritionEditorHtml(item, draft ?? scannedNutrition, notice);
  openDialog(dialog);
  dialog.oncancel = (event) => {
    if (editingCatalogFoodId) {
      event.preventDefault();
      clearActiveFormDraft();
      resetScannedFoodData();
      showCatalogNutritionDetailDialog(editingCatalogFoodId);
    } else if (!state.editingId && pendingItemDraft) {
      event.preventDefault();
      showItemDialog();
    } else {
      clearActiveFormDraft();
      resetScannedFoodData();
    }
  };
  persistActiveFormDraft();
}

function captureItemDraft(form: HTMLFormElement): NonNullable<typeof pendingItemDraft> {
  const value = (selector: string) => form.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value ?? '';
  return {
    name: value('#item-name'),
    category: value('#item-category'),
    addToPantry: form.querySelector<HTMLInputElement>('#add-to-pantry')?.checked ?? false,
    expirationDate: value('#item-expiration'),
    quantity: value('#item-quantity'),
    notifyWindow: value('#item-notify'),
    servingsPerContainer: value('#item-servings')
  };
}

function catalogFoodInput(form: HTMLFormElement): CatalogFood {
  const data = new FormData(form);
  const name = String(data.get('name') ?? '').trim();
  const category = String(data.get('category') ?? '').trim();
  const validCategory = FOOD_CATEGORIES.find((candidate) => candidate === category);
  if (!name) throw new Error('Enter a food name.');
  if (!validCategory) throw new Error(`Choose a category: ${FOOD_CATEGORIES.join(', ')}.`);
  if (validCategory === 'Medicine') throw new Error('Medicine can only be added to the pantry.');
  if (!scannedNutrition || Object.keys(scannedNutrition.perServing).length === 0) {
    throw new Error('Add at least one nutrition value before saving a food for tracking.');
  }
  const barcode = scannedBarcode ? canonicalBarcode(scannedBarcode) : undefined;
  // USDA-search foods without a barcode get a random UUID: their identity is the
  // USDA sourceId (checked for duplicates), never a computed name/category key.
  const usdaSourced = !barcode && scannedNutrition?.source === 'usda' && Boolean(scannedNutrition.sourceId);
  const idKey = usdaSourced ? undefined : catalogIdKeyFor({ name, category: validCategory, ...(barcode ? { barcode } : {}) });
  if (!usdaSourced && !idKey) throw new Error('This food needs a valid category or barcode.');
  const id = usdaSourced ? crypto.randomUUID() : foodIdForKey(idKey!);
  const existing = state.foods.find((food) => food.id === id);
  const now = new Date().toISOString();
  return {
    id,
    ...(idKey ? { idKey } : {}),
    name,
    category: validCategory,
    ...(barcode ? { barcode } : {}),
    nutrition: scannedNutrition,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  };
}

function applyUsdaSelection(food: UsdaFoodDetails, portion: UsdaPortion, editingFood?: CatalogFood): void {
  const gramWeight = portion.gramWeight;
  const perServing = scaleUsdaPer100g(food.per100g, gramWeight);
  const is100g = portion.text === '100 g' && gramWeight === 100;
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (editingFood) {
    // Edit food: replace serving and nutrition only; name and category stay untouched.
    usdaEditDraft = { sourceId: String(food.fdcId), dataType: food.dataType, gramWeight };
    const amountInput = dialog?.querySelector<HTMLInputElement>('#nutrition-serving-amount');
    const unitSelect = dialog?.querySelector<HTMLSelectElement>('#nutrition-serving-unit');
    const textInput = dialog?.querySelector<HTMLInputElement>('#nutrition-serving-text');
    if (amountInput) amountInput.value = String(is100g ? 100 : portion.amount);
    if (unitSelect) unitSelect.value = is100g ? 'g' : 'other';
    if (textInput) textInput.value = portion.text;
    for (const entry of NUTRIENT_REGISTRY) {
      const input = dialog?.querySelector<HTMLInputElement>(`[data-nutrient="${entry.key}"]`);
      if (input) input.value = perServing[entry.key] !== undefined ? String(perServing[entry.key]) : '';
    }
    return;
  }
  const nutrition: NutritionData = {
    v: 1,
    source: 'usda',
    sourceId: String(food.fdcId),
    dataType: food.dataType,
    fetchedAt: new Date().toISOString(),
    serving: is100g
      ? { amount: 100, unit: 'g', gramWeight: 100, text: '100 g' }
      : { amount: portion.amount, unit: 'other', gramWeight, text: portion.text },
    perServing,
    edited: []
  };
  scannedNutrition = nutrition;
  scannedServingsBasis = undefined;
  scannedNutritionPending = false;
  const nameInput = dialog?.querySelector<HTMLInputElement>('#item-name');
  if (nameInput) nameInput.value = food.name.slice(0, 120);
  const categorySelect = dialog?.querySelector<HTMLSelectElement>('#item-category');
  if (categorySelect && food.categoryHint && food.categoryHint !== 'Medicine'
    && FOOD_CATEGORIES.includes(food.categoryHint)) {
    categorySelect.value = food.categoryHint;
    categorySelect.dispatchEvent(new Event('change'));
  }
  const servingsInput = dialog?.querySelector<HTMLInputElement>('#item-servings');
  if (servingsInput) servingsInput.value = '';
  persistActiveFormDraft();
}

function nutritionFromForm(form: HTMLFormElement, prior?: NutritionData): NutritionData {
  const amount = Number((form.querySelector('#nutrition-serving-amount') as HTMLInputElement)?.value);
  const unit = (form.querySelector('#nutrition-serving-unit') as HTMLSelectElement)?.value as NutritionData['serving']['unit'];
  const text = (form.querySelector('#nutrition-serving-text') as HTMLInputElement)?.value.trim();
  const servingsRaw = (form.querySelector('#nutrition-servings') as HTMLInputElement)?.value.trim();
  const servings = servingsRaw ? Number(servingsRaw) : undefined;
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Serving amount must be greater than zero.');
  if (unit !== 'g' && unit !== 'ml' && unit !== 'other') throw new Error('Choose a valid serving unit.');
  if (servings !== undefined && (!Number.isFinite(servings) || servings <= 0 || servings > 1000)) {
    throw new Error('Servings per container must be greater than zero.');
  }
  const perServing: NutritionData['perServing'] = {};
  const edited: NutrientKey[] = [];
  for (const entry of NUTRIENT_REGISTRY) {
    const input = form.querySelector(`[data-nutrient="${entry.key}"]`) as HTMLInputElement | null;
    const raw = input?.value.trim() ?? '';
    if (raw) {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) throw new Error(`${entry.label} must be a non-negative number.`);
      perServing[entry.key] = value;
      if (prior?.perServing[entry.key] !== value) edited.push(entry.key);
    }
  }
  return {
    v: 1,
    source: prior?.source && prior.source !== 'manual' ? prior.source : 'manual',
    ...(prior?.sourceId ? { sourceId: prior.sourceId } : {}),
    ...(prior?.dataType ? { dataType: prior.dataType } : {}),
    fetchedAt: new Date().toISOString(),
    serving: {
      amount,
      unit,
      ...(text ? { text } : {}),
      ...(prior?.serving.gramWeight !== undefined && (unit === 'other' || unit === prior.serving.unit)
        ? { gramWeight: prior.serving.gramWeight }
        : {})
    },
    ...(servings ? { servingsPerContainer: servings, servingsBasis: 'user' } : {}),
    perServing,
    ...(edited.length ? { edited } : {})
  };
}

function formInput(form: HTMLFormElement): FoodItemInput {
  const data = new FormData(form);
  const name = String(data.get('name') ?? '').trim();
  const category = String(data.get('category') ?? '').trim();
  const expirationDate = String(data.get('expirationDate') ?? '').trim();
  const quantity = Number(data.get('quantity'));
  const notifyWindowValue = String(data.get('notifyWindow') ?? '').trim();
  const validCategory = FOOD_CATEGORIES.find((candidate) => candidate === category);
  if (!name) throw new Error('Enter a food name.');
  if (!validCategory) {
    throw new Error(`Choose a category: ${FOOD_CATEGORIES.join(', ')}.`);
  }
  if (!isValidIsoDate(expirationDate)) throw new Error('Choose a valid expiration date.');
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a whole number greater than zero.');
  const notifyWindow = notifyWindowValue ? Number(notifyWindowValue) : undefined;
  if (notifyWindow !== undefined && (!Number.isInteger(notifyWindow) || notifyWindow < 1)) {
    throw new Error('Alert window must be a positive whole number.');
  }
  let finalCalories = state.editingId
    ? state.items.find((candidate) => candidate.id === state.editingId)?.calories ?? 0
    : 0;
  let finalNutrition = scannedNutrition;
  const servingsValue = String(data.get('servingsPerContainer') ?? '').trim();
  const servings = servingsValue ? Number(servingsValue) : undefined;
  if (servings !== undefined && (!Number.isFinite(servings) || servings <= 0 || servings > 1000)) {
    throw new Error('Servings per container must be greater than zero.');
  }
  if (servings !== undefined && !finalNutrition) {
    throw new Error('Scan a barcode or add nutrition before entering servings per container.');
  }
  if (finalNutrition) {
    finalNutrition = {
      ...finalNutrition,
      ...(servings ? {
        servingsPerContainer: servings,
        servingsBasis: 'user'
      } : { servingsPerContainer: undefined })
    };
    const preview = totalsFor({
      id: 'nutrition-preview',
      name,
      category: validCategory,
      expirationDate,
      calories: 0,
      quantity,
      createdAt: '',
      updatedAt: '',
      nutrition: finalNutrition
    });
    if (preview?.calories !== undefined) finalCalories = Math.round(preview.calories);
  }
  return {
    name,
    category: validCategory,
    expirationDate,
    quantity,
    calories: finalCalories,
    ...(notifyWindow ? { notifyWindow } : {}),
    ...(scannedBarcode ? { barcode: scannedBarcode } : {}),
    ...(finalNutrition ? { nutrition: finalNutrition } : {}),
    ...(scannedNutritionPending ? { nutritionPending: true } : {})
  };
}

async function reload(): Promise<void> {
  state.items = await repository.list(true);
  state.profiles = await repository.listProfiles(true);
  const selected = localStorage.getItem('currentProfileId');
  state.profile = selected ? await repository.getProfile(selected) : undefined;
  if (state.profile?.archivedAt || state.profile?.deletedAt) state.profile = undefined;
  state.foods = await repository.listFoods();
  state.recipes = await repository.listRecipes(true);
  state.planEntries = await repository.listPlanEntries();
  state.entries = state.profile ? await repository.listLogEntries(state.profile.id) : [];
  render();
}

const GOAL_MODES = ['off', 'target', 'limit', 'monitor'] as const;
type GoalMode = typeof GOAL_MODES[number];
const GOAL_MODE_LABELS: Record<GoalMode, string> = { off: 'Off', target: 'Target', limit: 'Limit', monitor: 'Monitor' };

function goalMode(profile: Profile | undefined, key: NutrientKey): GoalMode {
  const kind = effectiveClass(profile, key);
  if (kind === 'monitor') return profile?.monitored.includes(key) ? 'monitor' : 'off';
  if (kind !== undefined && profile?.targets[key] !== undefined) return kind;
  return 'off';
}

function baseGoalMode(profile: Profile | undefined, key: BaseMetricKey): BaseMetricClass {
  return profile?.baseTracking?.[key] ?? 'target';
}

function showGoalsDialog(profile?: Profile): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  const row = (key: NutrientKey): string => {
    const entry = NUTRIENT_REGISTRY.find((candidate) => candidate.key === key)!;
    const mode = goalMode(profile, key);
    return `<div class="nutrition-row nutrition-mode-row"><span><strong>${entry.label}</strong><small>${entry.unit}</small></span><select class="text-field nutrition-mode-select" name="mode-${key}" aria-label="${escapeHtml(entry.label)} tracking mode">${GOAL_MODES.map((option) => `<option value="${option}" ${option === mode ? 'selected' : ''}>${GOAL_MODE_LABELS[option]}</option>`).join('')}</select><input class="text-field nutrition-mode-value" type="number" min="0" max="1000000" step="any" name="target-${key}" value="${profile?.targets[key] ?? ''}" placeholder="Goal" aria-label="${escapeHtml(entry.label)} goal" /></div>`;
  };
  const baseRow = (metric: (typeof BASE_METRICS)[number]): string => {
    const mode = baseGoalMode(profile, metric.key);
    return `<div class="nutrition-row nutrition-mode-row"><span><strong>${metric.label}</strong><small>${metric.unit}</small></span><select class="text-field nutrition-mode-select" name="mode-${metric.key}" aria-label="${escapeHtml(metric.label)} tracking mode">${GOAL_MODES.map((option) => `<option value="${option}" ${option === mode ? 'selected' : ''}>${GOAL_MODE_LABELS[option]}</option>`).join('')}</select><input class="text-field nutrition-mode-value" type="number" min="0" max="1000000" step="any" name="target-${metric.key}" value="${profile?.baseTargets?.[metric.key] ?? metric.defaultTarget}" placeholder="Goal" aria-label="${escapeHtml(metric.label)} goal" /></div>`;
  };
  dialog.innerHTML = `<form id="goals-form" class="nutrition-detail-dialog"><div class="dialog-heading"><div><p class="eyebrow">${profile ? 'EDIT PROFILE' : 'CREATE PROFILE'}</p><h2>${profile ? 'Tracking goals' : 'Who is using Pantry?'}</h2></div><button type="button" class="close-button" data-action="close-dialog">×</button></div><label class="field-label">Name<input class="text-field" name="profile-name" maxlength="60" value="${escapeHtml(profile?.name ?? '')}" required /></label><p class="settings-copy">Pick how each nutrient is tracked. Target and Limit need a daily goal; Monitor shows amounts only; Off hides the nutrient.</p><button type="button" class="text-button" data-action="fill-dv">Fill goals from FDA daily values</button>${nutrientGroups.map((group) => `<section class="nutrition-group"><h3>${group.label}</h3>${group.keys.map(row).join('')}</section>`).join('')}<section class="nutrition-group"><h3>Base</h3>${BASE_METRICS.map(baseRow).join('')}</section><div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button class="button primary" type="submit">Save profile</button></div></form>`;
  openDialog(dialog);
}

function logFoodRowHtml(food: CatalogFood, detail?: string): string {
  return `<div class="recipe-list-row"><button type="button" class="recipe-select-btn" data-action="log-select-food" data-id="${escapeHtml(food.id)}"><strong>${escapeHtml(food.name)}</strong><small>${escapeHtml(detail ?? food.category ?? 'Catalog food')}</small></button><div class="row-actions"><button type="button" class="text-button" data-action="edit-food" data-id="${escapeHtml(food.id)}">Edit</button><button type="button" class="button danger compact-button" data-action="delete-food" data-id="${escapeHtml(food.id)}">Delete</button></div></div>`;
}

function renderLogFoodsBody(search: string): string {
  const needle = search.trim().toLowerCase();
  const activeFoods = state.foods.filter((food) => !food.deletedAt);
  const sortEntry = logFoodSortKey ? NUTRIENT_REGISTRY.find((entry) => entry.key === logFoodSortKey) : undefined;
  const foods = activeFoods
    .filter((food) => !needle || food.name.toLowerCase().includes(needle))
    .filter((food) => !sortEntry || (food.nutrition.perServing[sortEntry.key] ?? 0) > 0)
    .sort((first, second) => {
      if (!sortEntry) return first.name.localeCompare(second.name);
      const firstValue = first.nutrition.perServing[sortEntry.key];
      const secondValue = second.nutrition.perServing[sortEntry.key];
      if (firstValue === undefined && secondValue === undefined) return first.name.localeCompare(second.name);
      if (firstValue === undefined) return 1;
      if (secondValue === undefined) return -1;
      return secondValue - firstValue || first.name.localeCompare(second.name);
    });
  const nutrientNote = sortEntry ? `<p class="empty-note">Showing highest ${escapeHtml(sortEntry.label.toLowerCase())} per serving first.</p>` : '';
  const foodRows = foods.length
    ? foods.map((food) => {
      const value = sortEntry ? food.nutrition.perServing[sortEntry.key] : undefined;
      const detail = sortEntry
        ? `${food.category ?? 'Catalog food'} · ${value === undefined ? 'No value reported' : `${formatNutrientValue(sortEntry.key, value)} ${sortEntry.unit}/serving`}`
        : undefined;
      return logFoodRowHtml(food, detail);
    }).join('')
    : '<p class="empty-note">No matching catalog foods.</p>';
  return `${nutrientNote}<div id="log-food-results">${foodRows}</div>`;
}

function renderLogRecipesBody(search: string): string {
  const needle = search.trim().toLowerCase();
  const activeRecipes = state.recipes.filter((recipe) => !recipe.deletedAt);
  const matching = activeRecipes.filter((recipe) => !needle || recipe.name.toLowerCase().includes(needle));
  if (!activeRecipes.length) {
    return '<div id="log-recipe-results"><p class="empty-note">No recipes yet. Add one to log meals in one step.</p></div>';
  }
  if (!matching.length) {
    return '<div id="log-recipe-results"><p class="empty-note">No matching recipes.</p></div>';
  }
  const { foods: foodMap, recipes: recipeMap } = recipeLookups();
  return `<div id="log-recipe-results">${matching.map((recipe) => {
    const calc = recipePerServing(recipe, foodMap, recipeMap);
    const meta = calc.unresolved.length > 0
      ? 'Waiting for ingredients'
      : calc.perServing.calories !== undefined
        ? `${formatNutrientValue('calories', calc.perServing.calories)} cal/serving`
        : 'No nutrition data';
    const cuisineType = `${recipeCuisine(recipe)}${recipe.type ? ` · ${recipe.type}` : ''}`;
    return `<div class="recipe-list-row"><button type="button" class="recipe-select-btn" data-action="log-select-recipe" data-id="${escapeHtml(recipe.id)}"><strong>${escapeHtml(recipe.name)}</strong><small>${escapeHtml(cuisineType)} · ${recipe.ingredients.length} ingredient${recipe.ingredients.length === 1 ? '' : 's'} · ${meta}</small></button><div class="row-actions"><button type="button" class="text-button" data-action="edit-recipe" data-id="${escapeHtml(recipe.id)}">Edit</button><button type="button" class="button danger compact-button" data-action="delete-recipe" data-id="${escapeHtml(recipe.id)}">Delete</button></div></div>`;
  }).join('')}</div>`;
}

function renderLogFoodSortOptions(): string {
  return nutrientGroups.map((group) => `<div class="log-food-sort-group"><div class="log-food-sort-group-label">${escapeHtml(group.label)}</div>${group.keys.map((key) => {
    const entry = NUTRIENT_REGISTRY.find((candidate) => candidate.key === key)!;
    return `<button type="button" class="log-food-sort-option ${key === logFoodSortKey ? 'active' : ''}" data-action="select-log-food-sort" data-id="${key}">${escapeHtml(entry.label)}</button>`;
  }).join('')}</div>`).join('');
}

function renderLogFoodSortControl(): string {
  const selected = logFoodSortKey ? NUTRIENT_REGISTRY.find((entry) => entry.key === logFoodSortKey) : undefined;
  return `<div class="log-food-sort-wrap"><button type="button" class="text-field log-food-sort-button" data-action="toggle-log-food-sort" aria-haspopup="listbox" aria-expanded="${logFoodSortOpen}"><span>${selected ? escapeHtml(selected.label) : 'Sort by nutrient'}</span><span class="log-food-sort-caret" aria-hidden="true">▾</span></button>${logFoodSortOpen ? `<div class="log-food-sort-menu" role="listbox" aria-label="Sort foods by nutrient">${renderLogFoodSortOptions()}</div>` : ''}</div>`;
}

function refreshLogFoods(search: string, updateControls = true): void {
  const body = document.querySelector('#log-dialog-body');
  if (body) body.innerHTML = renderLogFoodsBody(search);
  if (!updateControls) return;
  const controls = document.querySelector('.log-food-controls');
  if (controls) {
    controls.innerHTML = `<input id="log-food-search" class="text-field" type="search" value="${escapeHtml(search)}" placeholder="Search food name" aria-label="Search food name" />${renderLogFoodSortControl()}${logFoodSortKey ? '<button type="button" class="button secondary log-food-clear" data-action="clear-log-food-sort">Clear</button>' : ''}`;
  }
}

function showLogDialog(search = ''): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  logFoodSortOpen = false;
  const isRecipes = logDialogTab === 'recipes';
  const searchId = isRecipes ? 'log-recipe-search' : 'log-food-search';
  dialog.innerHTML = `
    <section class="nutrition-detail-dialog">
      <div class="dialog-heading"><div><h2>${isRecipes ? 'Choose a recipe' : 'Choose from your catalog'}</h2></div><button type="button" class="close-button" data-action="close-dialog">×</button></div>
      <div class="log-tabs" role="tablist">
        <button type="button" role="tab" class="log-tab ${!isRecipes ? 'active' : ''}" aria-selected="${!isRecipes}" data-action="log-tab" data-tab-kind="foods">Foods</button>
        <button type="button" role="tab" class="log-tab ${isRecipes ? 'active' : ''}" aria-selected="${isRecipes}" data-action="log-tab" data-tab-kind="recipes">Recipes</button>
      </div>
      ${isRecipes
        ? `<div class="recipe-search-bar"><input id="log-recipe-search" class="text-field" type="search" value="${escapeHtml(search)}" placeholder="Search recipes" aria-label="Search recipes" /><button type="button" class="button primary" data-action="add-recipe">+ Add recipe</button></div>`
        : `<div class="log-food-controls"><input id="log-food-search" class="text-field" type="search" value="${escapeHtml(search)}" placeholder="Search food name" aria-label="Search food name" />${renderLogFoodSortControl()}${logFoodSortKey ? '<button type="button" class="button secondary log-food-clear" data-action="clear-log-food-sort">Clear</button>' : ''}</div>`}
      <div id="log-dialog-body">${isRecipes ? renderLogRecipesBody(search) : renderLogFoodsBody(search)}</div>
    </section>`;
  openDialog(dialog);
  dialog.querySelector<HTMLInputElement>(`#${searchId}`)?.focus();
}

function showFoodEditor(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog || !foodEditorState) return;
  const food = state.foods.find((candidate) => candidate.id === foodEditorState!.foodId);
  if (!food) {
    foodEditorState = undefined;
    showLogDialog();
    return;
  }
  dialog.innerHTML = foodEditorHtml(food);
  openDialog(dialog);
  dialog.oncancel = (event) => {
    event.preventDefault();
    const returnTo = foodEditorState?.returnTo;
    foodEditorState = undefined;
    usdaEditDraft = undefined;
    if (returnTo === 'log') showLogDialog();
    else dialog.close();
  };
  dialog.querySelector<HTMLInputElement>('#food-name')?.focus();
}

function showLogEntryDialog(food?: CatalogFood, entry?: LogEntry, servings: number | string = entry?.servings ?? 1, date = entry?.date ?? state.nutritionDate, meal: LogMeal | '' = entry?.meal ?? ''): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  const name = entry?.foodName ?? food?.name ?? '';
  const isRecipeEntry = Boolean(entry?.recipeId);
  const selectedMeal = meal || entry?.meal || '';
  const mealMode: 'required' | 'optional' | 'classified' = !entry ? 'required' : selectedMeal ? 'classified' : 'optional';
  const catalogFood = food ?? (entry?.foodId ? state.foods.find((candidate) => candidate.id === entry.foodId) : undefined);
  const nutrition = catalogFood?.nutrition;
  const amountLabel = nutrition ? servingAmountLabel(nutrition.serving) : undefined;
  const baseServingText = nutrition?.serving.text
    ?? (nutrition ? `${nutrition.serving.amount} ${nutrition.serving.unit}` : '');
  const servingText = nutrition?.serving.text && amountLabel ? `${baseServingText} (${amountLabel})` : baseServingText;
  const viewLink = isRecipeEntry
    ? `<button type="button" class="text-button view-nutrition-link" data-action="view-log-recipe" data-id="${escapeHtml(entry!.recipeId!)}">View recipe</button>`
    : `<button type="button" class="text-button view-nutrition-link" data-action="view-log-nutrition" data-id="${escapeHtml(entry?.foodId ?? food?.id ?? '')}">View nutrition</button>`;
  dialog.innerHTML = `<form id="${entry ? 'edit-log-form' : 'log-food-form'}" class="nutrition-detail-dialog"><div class="dialog-heading"><div><p class="eyebrow">${entry ? 'EDIT ENTRY' : 'LOG FOOD'}</p><h2>${escapeHtml(name)}</h2></div><button type="button" class="close-button" data-action="close-dialog">×</button></div>${servingText ? `<p class="settings-copy">Serving: ${escapeHtml(servingText)}</p>` : ''}<label class="field-label" for="log-servings">Servings</label><input id="log-servings" class="text-field" type="number" min="0.01" max="100" step="0.00001" value="${servings}" required /><div class="sync-buttons"><button type="button" class="chip" data-servings="0.5">1/2</button><button type="button" class="chip" data-servings="1">1</button><button type="button" class="chip" data-servings="1.5">1 1/2</button><button type="button" class="chip" data-servings="2">2</button></div>${logMealSelectHtml(selectedMeal, mealMode)}<label class="field-label" for="log-date">Date</label><input id="log-date" class="text-field" type="date" max="${today()}" value="${date}" ${entry ? 'disabled' : ''}/>${viewLink}<input type="hidden" id="log-entry-id" value="${entry?.id ?? ''}" /><input type="hidden" id="log-food-id" value="${entry?.foodId ?? food?.id ?? ''}" /><input type="hidden" id="log-recipe-id" value="${entry?.recipeId ?? ''}" /><div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button primary">${entry ? 'Save servings' : 'Log'}</button></div></form>`;
  openDialog(dialog);
}

function showBaseLogDialog(metricKey: BaseMetricKey, entry?: LogEntry): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  const metric = isBaseMetricKey(metricKey) ? baseMetricDefinition(metricKey) : undefined;
  if (!dialog || !metric) return;
  const isEdit = Boolean(entry);
  const quickButtons = metric.quickOptions
    .map((option) => `<button type="button" class="chip" data-action="base-quick-amount" data-id="${metric.key}" data-amount="${option.amount}">${escapeHtml(option.label)}</button>`)
    .join('');
  dialog.innerHTML = `<form id="base-log-form" class="nutrition-detail-dialog"><div class="dialog-heading"><div><p class="eyebrow">${isEdit ? 'EDIT BASE LOG' : 'LOG BASE'}</p><h2>${escapeHtml(metric.label)}</h2></div><button type="button" class="close-button" data-action="close-dialog">×</button></div><p class="settings-copy">${isEdit ? `Amount for ${escapeHtml(entry!.date)}` : `Logging for ${escapeHtml(state.nutritionDate)}`}</p><label class="field-label" for="base-amount">Amount (${metric.unit})</label><input id="base-amount" class="text-field" type="number" min="0.01" max="${metric.maxAmount}" step="0.01" value="${entry?.baseAmount ?? ''}" placeholder="Custom ${metric.unit}" required /><div class="sync-buttons">${quickButtons}</div><input type="hidden" id="base-metric" value="${metric.key}" /><input type="hidden" id="base-entry-id" value="${entry?.id ?? ''}" /><div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button primary">${isEdit ? 'Save' : 'Log'}</button></div></form>`;
  openDialog(dialog);
  dialog.querySelector<HTMLInputElement>('#base-amount')?.focus();
}

async function saveBaseLog(metricKey: BaseMetricKey, amount: number, entryId?: string): Promise<void> {
  if (!state.profile) throw new Error('Choose a profile before logging.');
  const metric = isBaseMetricKey(metricKey) ? baseMetricDefinition(metricKey) : undefined;
  if (!metric) throw new Error('Unknown base metric.');
  if (!Number.isFinite(amount) || amount <= 0 || amount > metric.maxAmount || Number(amount.toFixed(2)) !== amount) {
    throw new Error(`${metric.label} must be greater than 0, at most ${formatBaseAmount(metric.maxAmount)} ${metric.unit}, with at most two decimals.`);
  }
  setBusy('Saving…');
  try {
    const now = new Date().toISOString();
    if (entryId) {
      const entry = state.entries.find((candidate) => candidate.id === entryId);
      if (!entry || entry.deletedAt || entry.baseMetric !== metric.key) throw new Error('The base log entry is no longer available.');
      await repository.saveLogEntry({ ...entry, baseAmount: amount, updatedAt: now });
      await reload();
      scheduleSync();
      state.notice = `${metric.label} log updated.`;
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      syncAppNotice();
      return;
    }
    const date = state.nutritionDate;
    if (!isValidIsoDate(date) || date > today()) throw new Error('Choose a valid past or present date.');
    const dayEntries = await repository.listLogEntries(state.profile.id, date);
    if (dayEntries.filter((entry) => !entry.deletedAt).length >= 100) throw new Error('A day can contain at most 100 entries.');
    await repository.saveLogEntry({
      id: crypto.randomUUID(),
      profileId: state.profile.id,
      date,
      foodName: metric.label,
      servings: 1,
      totals: {},
      baseMetric: metric.key,
      baseAmount: amount,
      loggedAt: now,
      updatedAt: now
    });
    await reload();
    scheduleSync();
    state.notice = `Logged ${formatBaseAmount(amount)} ${metric.unit} of ${metric.label.toLowerCase()}.`;
    document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
    syncAppNotice();
  } finally {
    setBusy();
  }
}

function showLogRecipeDialog(recipe: Recipe, servings: number | string = 1, date = state.nutritionDate, meal: LogMeal | '' = ''): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  const { foods: foodMap, recipes: recipeMap } = recipeLookups();
  const calc = recipePerServing(recipe, foodMap, recipeMap);
  const hasUnresolved = calc.unresolved.length > 0;
  const hasNutrition = !hasUnresolved && Object.keys(calc.perServing).length > 0;
  const canLog = !hasUnresolved && hasNutrition;
  dialog.innerHTML = `
    <form id="log-recipe-form" class="nutrition-detail-dialog">
      <div class="dialog-heading"><div><p class="eyebrow">LOG RECIPE</p><h2>${escapeHtml(recipe.name)}</h2></div><button type="button" class="close-button" data-action="close-dialog">×</button></div>
      <p class="settings-copy">Makes ${recipe.servings} serving${recipe.servings === 1 ? '' : 's'}</p>
      <label class="field-label" for="log-servings">Servings</label>
      <input id="log-servings" class="text-field" type="number" min="0.01" max="100" step="0.00001" value="${servings}" required />
      <div class="sync-buttons"><button type="button" class="chip" data-servings="0.5">1/2</button><button type="button" class="chip" data-servings="1">1</button><button type="button" class="chip" data-servings="1.5">1 1/2</button><button type="button" class="chip" data-servings="2">2</button></div>
      ${logMealSelectHtml(meal)}
      <label class="field-label" for="log-date">Date</label>
      <input id="log-date" class="text-field" type="date" max="${today()}" value="${date}" />
      <div class="dialog-link-row"><button type="button" class="text-button view-nutrition-link" data-action="view-log-recipe" data-id="${escapeHtml(recipe.id)}">View recipe</button><button type="button" class="text-button view-nutrition-link" data-action="view-log-recipe-nutrition" data-id="${escapeHtml(recipe.id)}">View nutrition</button></div>
      ${hasUnresolved ? `<div class="notice warning">Waiting for ingredients to sync. <button type="button" class="text-button" data-action="retry-recipe-sync" data-id="${escapeHtml(recipe.id)}">Retry sync</button></div>` : ''}
      ${!hasUnresolved && !hasNutrition ? '<div class="notice warning">This recipe has no usable nutrition data and cannot be logged.</div>' : ''}
      <input type="hidden" id="log-recipe-id" value="${escapeHtml(recipe.id)}" />
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button primary" ${canLog ? '' : 'disabled'}>Log</button></div>
    </form>`;
  openDialog(dialog);
}

function showCopyTargetDialog(options: { kind: 'entry' | 'meal'; id: string; sourceMeal?: LogMeal | 'uncategorized'; title: string; detail?: string }): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  const selected = options.sourceMeal && options.sourceMeal !== 'uncategorized' ? options.sourceMeal : '';
  const placeholder = selected ? '' : '<option value="" selected disabled>Choose a meal</option>';
  dialog.innerHTML = `<form id="copy-target-form" class="nutrition-detail-dialog copy-target-dialog"><div class="dialog-heading"><div><p class="eyebrow">COPY TO TODAY</p><h2>${escapeHtml(options.title)}</h2></div><button type="button" class="close-button" data-action="close-dialog" aria-label="Close">×</button></div>${options.detail ? `<p class="settings-copy">${escapeHtml(options.detail)}</p>` : ''}<label class="field-label" for="copy-target-meal">Copy to meal</label><select id="copy-target-meal" class="text-field" required>${placeholder}${LOG_MEALS.map((meal) => `<option value="${meal}" ${selected === meal ? 'selected' : ''}>${LOG_MEAL_LABELS[meal]}</option>`).join('')}</select><input type="hidden" id="copy-target-kind" value="${options.kind}" /><input type="hidden" id="copy-target-id" value="${escapeHtml(options.id)}" /><div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button primary">Copy</button></div></form>`;
  openDialog(dialog);
  dialog.querySelector<HTMLSelectElement>('#copy-target-meal')?.focus();
}

function showRecipeDetailDialog(recipeId: string, entryId?: string): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  recipeDetailEntryId = entryId;
  const recipe = state.recipes.find((candidate) => candidate.id === recipeId);
  const entry = entryId ? state.entries.find((candidate) => candidate.id === entryId) : undefined;
  const returnAction = logDialogContext ? 'return-to-log' : 'close-dialog';
  const returnLabel = logDialogContext ? 'Back to logging' : 'Close';

  if (!recipe || recipe.deletedAt) {
    if (!entry) throw new Error('This recipe no longer exists.');
    const rows = NUTRIENT_REGISTRY
      .filter((reg) => entry.totals[reg.key] !== undefined)
      .map((reg) => `<div class="label-row"><span>${escapeHtml(reg.label)}</span><strong>${formatNutrientValue(reg.key, entry.totals[reg.key]!)} ${reg.unit}</strong></div>`)
      .join('');
    dialog.innerHTML = `
      <section class="nutrition-detail-dialog">
        <div class="dialog-heading"><div><p class="eyebrow">RECIPE ENTRY</p><h2>${escapeHtml(entry.foodName)}</h2></div><button type="button" class="close-button" data-action="close-dialog">×</button></div>
        <p class="notice warning">This recipe no longer exists.</p>
        <p class="serving-summary">Logged: ${entry.servings} serving${entry.servings === 1 ? '' : 's'}</p>
        ${rows ? `<div class="nutrition-label-table">${rows}</div>` : '<p class="empty-note">No nutrient values recorded.</p>'}
        <div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Close</button></div>
      </section>`;
    openDialog(dialog);
    return;
  }

  const { foods: foodMap, recipes: recipeMap } = recipeLookups();
  const ingredientRows = recipe.ingredients.map((ingredient) => {
    const food = ingredient.foodId ? foodMap.get(ingredient.foodId) : undefined;
    const subRecipe = ingredient.recipeId ? recipeMap.get(ingredient.recipeId) : undefined;
    const name = food
      ? escapeHtml(food.name)
      : subRecipe
        ? `${escapeHtml(subRecipe.name)} <span class="recipe-badge">Recipe</span>`
        : '<em class="muted">Ingredient not synced yet</em>';
    return `<div class="nutrition-row"><strong>${name}</strong><span>${ingredient.servings} serving${ingredient.servings === 1 ? '' : 's'}</span></div>`;
  }).join('');

  dialog.innerHTML = `
    <section class="nutrition-detail-dialog">
      <div class="dialog-heading"><div><p class="eyebrow">RECIPE</p><h2>${escapeHtml(recipe.name)}</h2></div><button type="button" class="close-button" data-action="${returnAction}">×</button></div>
      <button type="button" class="text-button view-nutrition-link" data-action="view-recipe-nutrition" data-id="${escapeHtml(recipe.id)}">View nutrition</button>
      <p class="serving-summary">Makes ${recipe.servings} serving${recipe.servings === 1 ? '' : 's'}${entry ? ` · Logged: ${entry.servings} serving${entry.servings === 1 ? '' : 's'}` : ''}</p>
      <div class="recipe-ingredients-detail">${ingredientRows}</div>
      <div class="dialog-actions">
        <button type="button" class="button secondary" data-action="${returnAction}">${returnLabel}</button>
        <button type="button" class="button primary" data-action="edit-recipe-from-detail" data-id="${escapeHtml(recipe.id)}">Edit recipe</button>
      </div>
    </section>`;
  openDialog(dialog);
  dialog.oncancel = (event) => {
    if (logDialogContext) {
      event.preventDefault();
      returnToLogDialog();
    } else {
      recipeDetailEntryId = undefined;
    }
  };
}

function closeRecipeNutritionDialog(): void {
  const returnTo = recipeNutritionReturnTo;
  recipeNutritionReturnTo = undefined;
  const editorReturn = recipeEditorNutritionReturn && recipeEditorState;
  recipeEditorNutritionReturn = false;
  if (editorReturn) {
    showRecipeEditor();
    return;
  }
  if (returnTo) {
    showRecipeDetailDialog(returnTo.recipeId, returnTo.entryId);
    return;
  }
  if (logDialogContext) {
    returnToLogDialog();
    return;
  }
  document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
}

function showRecipeNutritionDialog(recipeId: string): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  const recipe = state.recipes.find((candidate) => candidate.id === recipeId);
  if (!recipe || recipe.deletedAt) throw new Error('This recipe no longer exists.');
  const { foods: foodMap, recipes: recipeMap } = recipeLookups();
  const calc = recipePerServing(recipe, foodMap, recipeMap);
  const rows = NUTRIENT_REGISTRY
    .filter((reg) => calc.perServing[reg.key] !== undefined)
    .map((reg) => {
      const perServing = calc.perServing[reg.key]!;
      const whole = perServing * recipe.servings;
      const dv = reg.dailyValue ? ` <small>${Math.round(perServing / reg.dailyValue * 100)}% DV</small>` : '';
      return `<div class="label-row"><span>${escapeHtml(reg.label)}</span><strong>${formatNutrientValue(reg.key, perServing)} ${reg.unit}${dv}</strong><em>${formatNutrientValue(reg.key, whole)} ${reg.unit} whole recipe</em></div>`;
    }).join('');
  const backLabel = recipeEditorNutritionReturn ? 'Back to recipe editor' : recipeNutritionReturnTo ? 'Back to recipe' : logDialogContext ? 'Back to logging' : 'Close';
  dialog.innerHTML = `
    <section class="nutrition-detail-dialog recipe-nutrition-dialog">
      <div class="dialog-heading"><div><p class="eyebrow">RECIPE NUTRITION</p><h2>${escapeHtml(recipe.name)}</h2></div><button type="button" class="close-button" data-action="close-recipe-nutrition">×</button></div>
      <p class="serving-summary">Values per serving · Recipe makes ${recipe.servings} serving${recipe.servings === 1 ? '' : 's'}</p>
      ${calc.unresolved.length > 0 ? `<div class="notice warning">Waiting for ingredients to sync. <button type="button" class="text-button" data-action="retry-recipe-sync" data-id="${escapeHtml(recipe.id)}">Retry sync</button></div>` : ''}
      ${calc.unresolved.length === 0 && calc.partial.length > 0 ? '<p class="settings-copy">Some nutrients only reflect ingredients that report them.</p>' : ''}
      ${rows ? `<div class="nutrition-label-table">${rows}</div>` : calc.unresolved.length === 0 ? '<p class="empty-note">No nutrient values are available for this recipe.</p>' : ''}
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="close-recipe-nutrition">${backLabel}</button></div>
    </section>`;
  openDialog(dialog);
  dialog.oncancel = (event) => {
    if (recipeNutritionReturnTo || logDialogContext || recipeEditorNutritionReturn) {
      event.preventDefault();
      closeRecipeNutritionDialog();
    }
  };
}

function recipeLookups(): { foods: Map<string, CatalogFood>; recipes: Map<string, Recipe> } {
  return {
    foods: new Map(state.foods.map((food) => [food.id, food])),
    recipes: new Map(state.recipes.map((recipe) => [recipe.id, recipe]))
  };
}

function recipePreviewHtml(): string {
  if (!recipeEditorState) return '';
  const parsedServings = Number(recipeEditorState.servings);
  if (!Number.isFinite(parsedServings) || parsedServings <= 0 || recipeEditorState.ingredients.length === 0) {
    return '<p class="settings-copy">Add ingredients and servings to preview per-serving nutrition.</p>';
  }
  const draft: Recipe = {
    id: recipeEditorState.recipeId ?? 'preview',
    name: recipeEditorState.name || 'Preview',
    servings: parsedServings,
    ingredients: recipeEditorState.ingredients.filter((ing) => Number.isFinite(ing.servings) && ing.servings > 0),
    createdAt: '',
    updatedAt: ''
  };
  if (draft.ingredients.length === 0) {
    return '<p class="settings-copy">Enter valid ingredient servings to preview nutrition.</p>';
  }
  const { foods, recipes } = recipeLookups();
  const calc = recipePerServing(draft, foods, recipes);
  if (calc.unresolved.length > 0) {
    return '<p class="settings-copy">Preview unavailable: some ingredients are not synced locally yet.</p>';
  }
  const fmt = (key: NutrientKey, unit: string) =>
    calc.perServing[key] !== undefined ? `${formatNutrientValue(key, calc.perServing[key]!)} ${unit}` : '—';
  return `
    <div class="nutrition-macro-grid recipe-preview-grid">
      <div><strong>${fmt('calories', 'cal')}</strong><span>Calories</span></div>
      <div><strong>${fmt('protein', 'g')}</strong><span>Protein</span></div>
      <div><strong>${fmt('totalCarbs', 'g')}</strong><span>Carbs</span></div>
      <div><strong>${fmt('totalFat', 'g')}</strong><span>Fat</span></div>
    </div>`;
}

function showRecipeEditor(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog || !recipeEditorState) return;
  const { foods: foodMap, recipes: recipeMap } = recipeLookups();
  const isEditing = Boolean(recipeEditorState.recipeId);
  const ingredientsHtml = recipeEditorState.ingredients.length
    ? recipeEditorState.ingredients.map((ing, index) => {
        const food = ing.foodId ? foodMap.get(ing.foodId) : undefined;
        const subRecipe = ing.recipeId ? recipeMap.get(ing.recipeId) : undefined;
        const label = food ? escapeHtml(food.name) : subRecipe ? escapeHtml(subRecipe.name) : '';
        const badge = ing.recipeId ? ' <span class="recipe-badge">Recipe</span>' : '';
        const ingredientKey = food && !food.deletedAt ? ing.foodId : subRecipe && !subRecipe.deletedAt ? ing.recipeId : undefined;
        const nameHtml = !label
          ? '<em class="muted">Ingredient not synced yet</em>'
          : ingredientKey
            ? `<button type="button" class="food-name-button recipe-ingredient-link" data-action="recipe-ingredient-nutrition" data-kind="${ing.recipeId ? 'recipe' : 'food'}" data-id="${escapeHtml(ingredientKey)}">${label}${badge}</button>`
            : `${label}${badge}`;
        return `
          <div class="recipe-ingredient-row" data-index="${index}">
            <span class="recipe-ingredient-name">${nameHtml}</span>
            <input class="text-field recipe-ingredient-servings" type="number" min="0.001" max="1000" step="any" data-ingredient-index="${index}" value="${ing.servings}" aria-label="Servings for ${label ? label : 'ingredient'}" required />
            <button type="button" class="mini-button delete" data-action="remove-recipe-ingredient" data-index="${index}" aria-label="Delete ingredient">×</button>
          </div>`;
      }).join('')
    : '<p class="empty-note">No ingredients added yet.</p>';

  const cuisineOptions = CUISINES.map((cuisine) =>
    `<option value="${escapeHtml(cuisine)}" ${recipeEditorState!.cuisine === cuisine ? 'selected' : ''}>${escapeHtml(cuisine)}</option>`).join('');
  const typeOptions = RECIPE_TYPES.map((type) =>
    `<option value="${escapeHtml(type)}" ${recipeEditorState!.type === type ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('');
  const writeMode = recipeEditorState.instructionsMode !== 'preview';
  const instructionsSection = `
      <div class="recipe-instructions-section">
        <div class="section-title instruction-section-head">
          <h3>Instructions</h3>
          <div class="instruction-mode-toggle" role="group" aria-label="Instructions mode">
            <button type="button" class="chip ${writeMode ? 'active' : ''}" data-action="recipe-instructions-mode" data-mode="write">Write</button>
            <button type="button" class="chip ${writeMode ? '' : 'active'}" data-action="recipe-instructions-mode" data-mode="preview">Preview</button>
          </div>
        </div>
        ${writeMode ? `
        <div class="instruction-toolbar" role="toolbar" aria-label="Formatting">
          <button type="button" class="chip" data-action="recipe-format" data-format="bold" title="Bold (Ctrl+B)"><strong>B</strong></button>
          <button type="button" class="chip" data-action="recipe-format" data-format="italic" title="Italic (Ctrl+I)"><em>I</em></button>
          <button type="button" class="chip" data-action="recipe-format" data-format="bullet" title="Bulleted list">• List</button>
          <button type="button" class="chip" data-action="recipe-format" data-format="numbered" title="Numbered list">1. List</button>
        </div>
        <textarea id="recipe-instructions" class="text-field recipe-instructions-input" rows="9" placeholder="Describe how to make this recipe…">${escapeHtml(recipeEditorState.instructions)}</textarea>
        <p id="recipe-instructions-meta" class="instruction-meta"></p>` : `
        <div id="recipe-instructions-preview" class="recipe-instructions rendered-instructions"></div>`}
      </div>`;

  dialog.innerHTML = `
    <form id="recipe-form" class="nutrition-detail-dialog">
      <div class="dialog-heading"><div><p class="eyebrow">${isEditing ? 'EDIT RECIPE' : 'NEW RECIPE'}</p><h2>${isEditing ? 'Edit recipe' : 'Add recipe'}</h2></div><button type="button" class="close-button" data-action="cancel-recipe-editor">×</button></div>
      <label class="field-label" for="recipe-name">Recipe name</label>
      <input id="recipe-name" class="text-field" maxlength="80" value="${escapeHtml(recipeEditorState.name)}" placeholder="e.g. Overnight oats" required />
      <label class="field-label" for="recipe-servings">Makes (servings)</label>
      <input id="recipe-servings" class="text-field" type="number" min="0.01" max="100" step="0.00001" value="${escapeHtml(recipeEditorState.servings)}" required />
      <label class="field-label" for="recipe-cuisine">Cuisine</label>
      <select id="recipe-cuisine" class="text-field">${cuisineOptions}</select>
      <label class="field-label" for="recipe-type">Type <span class="muted">(optional)</span></label>
      <select id="recipe-type" class="text-field"><option value="" ${recipeEditorState.type ? '' : 'selected'}>Not set</option>${typeOptions}</select>
      <div class="recipe-ingredients-header">
        <h3>Ingredients</h3>
        <div class="recipe-ingredients-actions">
          <button type="button" class="button primary" data-action="recipe-add-ingredient">+ Add saved ingredient</button>
          <button type="button" class="button primary" data-action="recipe-new-ingredient">+ Add new ingredient</button>
        </div>
      </div>
      <div class="recipe-ingredients-list">${ingredientsHtml}</div>
      ${instructionsSection}
      <div class="recipe-preview-section">
        <p class="eyebrow">PER-SERVING PREVIEW</p>
        <div id="recipe-live-preview">${recipePreviewHtml()}</div>
      </div>
      <div class="dialog-actions">
        <button type="button" class="button secondary" data-action="cancel-recipe-editor">Cancel</button>
        <button type="submit" class="button primary">Save recipe</button>
      </div>
    </form>`;
  openDialog(dialog);
  updateRecipeInstructionsMeta();
  if (!writeMode) {
    mountInstructions(document.getElementById('recipe-instructions-preview'), recipeEditorState.instructions);
  }
}

function updateRecipeInstructionsMeta(): void {
  const meta = document.getElementById('recipe-instructions-meta');
  const textarea = document.querySelector<HTMLTextAreaElement>('#recipe-instructions');
  if (!meta || !textarea || !recipeEditorState) return;
  const normalized = normalizeInstructions(textarea.value);
  const chars = Array.from(normalized).length;
  const bytes = new TextEncoder().encode(normalized).length;
  const problem = instructionsError(normalized);
  const nearLimit = chars >= INSTRUCTIONS_COUNTER_AT || bytes >= INSTRUCTIONS_MAX_BYTES * 0.9;
  meta.textContent = [
    nearLimit || problem ? `${chars.toLocaleString('en-US')} / ${INSTRUCTIONS_MAX_CHARS.toLocaleString('en-US')} characters` : '',
    problem ?? ''
  ].filter(Boolean).join(' · ');
  meta.classList.toggle('error', Boolean(problem));
}

function recipeWouldCycle(recipeId: string, ingredients: RecipeIngredient[]): boolean {
  const edges = new Map<string, string[]>();
  for (const recipe of state.recipes) {
    if (recipe.deletedAt) continue;
    edges.set(recipe.id, recipe.id === recipeId
      ? []
      : recipe.ingredients.flatMap((ingredient) => (ingredient.recipeId ? [ingredient.recipeId] : [])));
  }
  edges.set(recipeId, ingredients.flatMap((ingredient) => (ingredient.recipeId ? [ingredient.recipeId] : [])));
  const visited = new Set<string>();
  const stack = [...(edges.get(recipeId) ?? [])];
  while (stack.length) {
    const current = stack.pop()!;
    if (current === recipeId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    stack.push(...(edges.get(current) ?? []));
  }
  return false;
}

function renderIngredientPickerResults(search: string): string {
  const needle = search.trim().toLowerCase();
  const matches = (name: string) => !needle || name.toLowerCase().includes(needle);
  const foods = state.foods.filter((food) => !food.deletedAt && matches(food.name));
  const recipes = state.recipes.filter(
    (recipe) => !recipe.deletedAt && recipe.id !== recipeEditorState?.recipeId && matches(recipe.name)
  );
  if (!foods.length && !recipes.length) {
    return '<p class="empty-note">No matching foods or recipes.</p>';
  }
  const foodRows = foods.map((food) =>
    `<button type="button" class="nutrition-row log-food-row" data-action="recipe-pick-ingredient" data-kind="food" data-id="${escapeHtml(food.id)}"><strong>${escapeHtml(food.name)}</strong><span>${escapeHtml(food.category ?? 'Catalog food')} →</span></button>`
  );
  const recipeRows = recipes.map((recipe) =>
    `<button type="button" class="nutrition-row log-food-row" data-action="recipe-pick-ingredient" data-kind="recipe" data-id="${escapeHtml(recipe.id)}"><strong>${escapeHtml(recipe.name)}</strong><span>Recipe · ${recipe.ingredients.length} ingredient${recipe.ingredients.length === 1 ? '' : 's'} →</span></button>`
  );
  return [...foodRows, ...recipeRows].join('');
}

function showRecipeIngredientPicker(search = '', message = ''): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  dialog.innerHTML = `
    <section class="nutrition-detail-dialog">
      <div class="dialog-heading"><div><p class="eyebrow">ADD INGREDIENT</p><h2>Choose from your catalog</h2></div><button type="button" class="close-button" data-action="back-to-recipe-editor">×</button></div>
      ${message ? `<div class="notice error" role="alert">${escapeHtml(message)}</div>` : ''}
      <label class="field-label" for="recipe-ingredient-search">Search catalog</label>
      <input id="recipe-ingredient-search" class="text-field" type="search" value="${escapeHtml(search)}" placeholder="Search foods or recipes" />
      <div id="recipe-ingredient-results">${renderIngredientPickerResults(search)}</div>
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="back-to-recipe-editor">Back</button></div>
    </section>`;
  openDialog(dialog);
  dialog.querySelector<HTMLInputElement>('#recipe-ingredient-search')?.focus();
}

function showSyncSettingsDialog(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
  if (!dialog) return;
  const endpoint = localStorage.getItem(settingKeys.endpoint) ?? '';
  const lookupEndpoint = localStorage.getItem(settingKeys.lookupEndpoint) ?? '';
  dialog.innerHTML = `<form id="profile-sync-form" class="nutrition-detail-dialog"><div class="dialog-heading"><div><p class="eyebrow">DEVICE SYNC</p><h2>Connect sync</h2></div><button type="button" class="close-button" data-action="close-dialog">×</button></div><label class="field-label" for="profile-sync-endpoint">Sync endpoint URL</label><input id="profile-sync-endpoint" class="text-field" type="url" value="${escapeHtml(endpoint)}" placeholder="https://…lambda-url…on.aws" required /><label class="field-label" for="profile-lookup-endpoint">Barcode lookup endpoint URL</label><input id="profile-lookup-endpoint" class="text-field" type="url" value="${escapeHtml(lookupEndpoint)}" placeholder="Optional" /><label class="field-label" for="profile-sync-secret">Shared sync secret</label><input id="profile-sync-secret" class="text-field" type="password" autocomplete="new-password" required /><div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button primary">Save and pull profiles</button></div></form>`;
  openDialog(dialog);
}

function flash(message: string): void {
  const toast = document.querySelector<HTMLElement>('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('visible');
  window.setTimeout(() => toast.classList.remove('visible'), 3200);
}

function popoverIsOpen(element: HTMLElement): boolean {
  try {
    return element.matches(':popover-open');
  } catch {
    return false;
  }
}

function syncNoticeDialogShift(): void {
  const notice = document.getElementById('app-notice');
  const shift = notice ? notice.offsetHeight + 26 : 0;
  document.documentElement.style.setProperty('--notice-shift', `${shift}px`);
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) {
    dialog.classList.toggle('notice-open', Boolean(notice));
  }
}

function hideAppNotice(): void {
  const el = document.getElementById('app-notice');
  if (el) {
    try {
      if (popoverIsOpen(el)) el.hidePopover();
    } catch { /* popover unsupported */ }
    el.remove();
  }
  noticeTimerKey = '';
  window.clearTimeout(noticeTimer);
  noticeTimer = undefined;
  syncNoticeDialogShift();
}

function syncAppNotice(): void {
  const message = state.error ?? state.notice;
  if (!message) {
    hideAppNotice();
    return;
  }
  let el = document.getElementById('app-notice');
  if (!el) {
    el = document.createElement('div');
    el.id = 'app-notice';
    el.className = 'notice app-notice';
    el.setAttribute('popover', 'manual');
    document.body.appendChild(el);
  }
  const isError = Boolean(state.error);
  el.classList.toggle('error', isError);
  el.classList.toggle('success', !isError);
  el.setAttribute('role', isError ? 'alert' : 'status');
  el.innerHTML = `${escapeHtml(message)}<button data-action="dismiss" aria-label="Dismiss">×</button>`;
  try {
    if (!popoverIsOpen(el)) el.showPopover();
  } catch { /* popover unsupported: stays as a fixed banner */ }
  const key = `${isError ? 'error' : 'notice'}:${message}`;
  if (key !== noticeTimerKey) {
    window.clearTimeout(noticeTimer);
    noticeTimerKey = key;
    noticeTimer = undefined;
    if (!isError) {
      noticeTimer = window.setTimeout(() => {
        if (state.notice === message) {
          state.notice = undefined;
          syncAppNotice();
        }
      }, 5000);
    }
  }
  syncNoticeDialogShift();
}

const BUSY_MIN_VISIBLE_MS = 400;
let busyStartedAt = 0;
let busyClearTimer: number | undefined;

function busyDialog(): HTMLDialogElement {
  let dialog = document.querySelector<HTMLDialogElement>('#busy-dialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'busy-dialog';
    dialog.className = 'busy-modal';
    document.body.appendChild(dialog);
  }
  return dialog;
}

function clearBusy(): void {
  busyMessage = undefined;
  document.documentElement.style.overflow = '';
  const dialog = document.querySelector<HTMLDialogElement>('#busy-dialog');
  if (dialog?.open) dialog.close();
}

function setBusy(message?: string): void {
  if (message) {
    window.clearTimeout(busyClearTimer);
    busyClearTimer = undefined;
    if (!busyMessage) busyStartedAt = performance.now();
    busyMessage = message;
    document.documentElement.style.overflow = 'hidden';
    const dialog = busyDialog();
    dialog.innerHTML = `<div class="busy-modal-card"><span class="busy-spinner" aria-hidden="true"></span><p>${escapeHtml(message)}</p></div>`;
    if (!dialog.open) dialog.showModal();
    return;
  }
  const remaining = BUSY_MIN_VISIBLE_MS - (performance.now() - busyStartedAt);
  if (remaining > 0) {
    busyClearTimer = window.setTimeout(clearBusy, remaining);
  } else {
    clearBusy();
  }
}

function showError(error: unknown): void {
  state.error = error instanceof Error ? error.message : 'Something went wrong.';
  state.notice = undefined;
  render();
}

function clearError(): void {
  state.error = undefined;
  state.notice = undefined;
  hideAppNotice();
}

function saveCsv(): void {
  const csv = exportCsv(activeItems());
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `pantry-${today()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
  flash('Your pantry CSV is ready.');
}

async function importCsv(file: File): Promise<void> {
  const result = validateCsv(await file.text());
  const errors = document.querySelector<HTMLElement>('#csv-errors');
  if (result.errors.length) {
    if (errors) errors.innerHTML = `<div class="notice error"><strong>Nothing was imported. Fix these CSV issues:</strong><ul>${result.errors.map((error) => `<li>Line ${error.line}: ${escapeHtml(error.message)}</li>`).join('')}</ul></div>`;
    return;
  }
  await repository.bulkUpsert(result.items);
  await reload();
  state.notice = `Imported ${result.items.length} food ${result.items.length === 1 ? 'item' : 'items'}.`;
  render();
}

async function syncNow(): Promise<void> {
  const endpoint = localStorage.getItem(settingKeys.endpoint);
  const secret = localStorage.getItem(settingKeys.secret);
  if (!endpoint || !secret) throw new Error('Add your sync endpoint and shared secret in Settings first.');
  const parsedEndpoint = new URL(endpoint);
  if (parsedEndpoint.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsedEndpoint.hostname)) {
    throw new Error('The sync endpoint must use HTTPS.');
  }
  state.syncing = true;
  state.syncStatus = 'Syncing…';
  render();
  const localChanges = (await repository.list(true)).filter((item) => item.syncPending);
  const sent = new Map(localChanges.map((item) => [item.id, item]));
  const outgoing = localChanges.slice(0, 100).map(({ syncPending: _pending, ...item }) => item);
  const savedCursor = localStorage.getItem('food-expiry.sync-cursor');
  const cursor = savedCursor && Number.isFinite(Date.parse(savedCursor)) ? savedCursor : undefined;
  const syncRequest = { ...(cursor ? { cursor } : {}), changes: outgoing };
  const validationError = syncRequestError(syncRequest);
  if (validationError) throw new Error(`Cannot sync local changes: ${validationError} Edit the affected item and try again.`);
  const flaggedDuplicates = new Set(state.items.filter((item) => item.possibleDuplicate).map((item) => item.id));
  const response = await fetch(`${parsedEndpoint.toString().replace(/\/+$/, '')}/sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': secret },
    body: JSON.stringify(syncRequest)
  });
  if (!response.ok) {
    let detail = '';
    try {
      const errorBody: unknown = await response.json();
      if (typeof errorBody === 'object' && errorBody !== null && 'error' in errorBody) {
        detail = `: ${String(errorBody.error)}`;
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    throw new Error(`Sync failed (${response.status})${detail}`);
  }
  const result = await response.json() as SyncResponse;
  const duplicates: string[] = [];
  for (const remote of result.changes) {
    const localDuplicate = await repository.findByNaturalKey(remote);
    if (localDuplicate && localDuplicate.id !== remote.id && !localDuplicate.deletedAt && !remote.deletedAt
      && !flaggedDuplicates.has(remote.id)) {
      const merge = window.confirm(
        `Possible duplicate: ${remote.name} (${remote.category}, ${remote.expirationDate}) exists on this device as a separate item. Merge the quantities?`
      );
      if (merge) {
        await repository.update(localDuplicate.id, {
          ...localDuplicate,
          quantity: localDuplicate.quantity + remote.quantity
        });
        await repository.applyRemote(remote, sent.get(remote.id));
        await repository.delete(remote.id);
        duplicates.push(remote.name);
        continue;
      }
      flaggedDuplicates.add(remote.id);
    }
    await repository.applyRemote(remote, sent.get(remote.id));
  }
  if (localChanges.length > outgoing.length) {
    state.syncStatus = 'More to sync';
    flash(`Synced ${outgoing.length} changes. Sync again to send the remaining items.`);
  } else {
    localStorage.setItem('food-expiry.sync-cursor', result.cursor);
    const syncedAt = new Date().toISOString();
    localStorage.setItem(settingKeys.lastSync, syncedAt);
    state.syncStatus = 'Up to date';
    flash(duplicates.length ? `Synced. Merged duplicate${duplicates.length === 1 ? '' : 's'}: ${duplicates.join(', ')}.` : 'Your pantry is up to date across devices.');
  }
  try {
    await syncNutrition(parsedEndpoint, secret);
  } catch (error) {
    // Pantry and nutrition sync are intentionally independent: pantry progress is retained.
    console.warn('Nutrition sync failed', error);
    state.syncStatus = 'Pantry synced; nutrition retrying';
  }
  state.syncing = false;
  await reload();
}

document.addEventListener('click', async (event) => {
  if (busyMessage) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const chip = target.closest<HTMLElement>('[data-servings]');
  if (chip) {
    const input = document.querySelector<HTMLInputElement>('#log-servings');
    if (input) input.value = chip.dataset.servings ?? '1';
    input?.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  const button = target.closest<HTMLElement>('[data-action], [data-tab]');
  if (!button) return;
  const tab = button.dataset.tab as typeof state.tab | undefined;
  if (tab) {
    state.tab = tab;
    if (tab === 'plan') planScrollPending = true;
    state.recipeDetailId = undefined;
    state.expiringOnly = false;
    state.expiredOnly = false;
    render();
    return;
  }
  const action = button.dataset.action;
  const id = button.dataset.id;
  if (action === 'close-scanner') return;
  try {
    clearError();
    if (action === 'select-profile' && id) {
      const profile = await repository.getProfile(id);
      if (!profile || profile.archivedAt || profile.deletedAt) throw new Error('That profile is unavailable.');
      localStorage.setItem('currentProfileId', id); state.profile = profile; await reload(); return;
    } else if (action === 'create-profile') {
      showGoalsDialog(); return;
    } else if (action === 'nutrition-prev') {
      state.nutritionDate = addDays(state.nutritionDate, -1); render(); return;
    } else if (action === 'nutrition-next') {
      if (state.nutritionDate < today()) state.nutritionDate = addDays(state.nutritionDate, 1); render(); return;
    } else if (action === 'nutrition-today') {
      state.nutritionDate = today(); render(); return;
    } else if (action === 'show-history') {
      state.historyDays = 7; render(); return;
    } else if (action === 'hide-history') {
      state.historyDays = undefined; render(); return;
    } else if (action === 'toggle-nutrient' && id) {
      state.expandedNutrient = state.expandedNutrient === id ? undefined : id as NutrientKey;
      render(); return;
    } else if (action === 'history-7') {
      state.historyDays = 7; render(); return;
    } else if (action === 'history-30') {
      state.historyDays = 30; render(); return;
    } else if (action === 'toggle-archived') {
      state.showArchived = !state.showArchived; render(); return;
    } else if (action === 'restore-profile' && id) {
      const profile = await repository.getProfile(id); if (!profile) return;
      setBusy('Restoring…');
      await repository.saveProfile({ ...profile, archivedAt: undefined, updatedAt: new Date().toISOString() });
      await reload(); state.notice = `${profile.name} was restored.`; render(); scheduleSync(); return;
    } else if (action === 'open-sync-settings') {
      showSyncSettingsDialog();
      return;
    } else if (action === 'log-food') {
      if (!state.foods.some((food) => !food.deletedAt) && !state.recipes.some((r) => !r.deletedAt)) {
        throw new Error('Foods appear after you add nutrition to pantry items.');
      }
      logFoodSortKey = undefined;
      logDialogMeal = undefined;
      showLogDialog(); return;
    } else if (action === 'log-meal' && id) {
      const meal = parseLogMeal(id);
      if (!meal) return;
      if (!state.foods.some((food) => !food.deletedAt) && !state.recipes.some((r) => !r.deletedAt)) {
        throw new Error('Foods appear after you add nutrition to pantry items.');
      }
      logDialogMeal = meal;
      logFoodSortKey = undefined;
      showLogDialog(); return;
    } else if (action === 'log-tab') {
      const kind = button.dataset.tabKind;
      if (kind === 'foods' || kind === 'recipes') {
        logDialogTab = kind;
        logFoodSortKey = undefined;
        logFoodSortOpen = false;
        showLogDialog();
      }
      return;
    } else if (action === 'clear-log-food-sort') {
      logFoodSortKey = undefined;
      logFoodSortOpen = false;
      refreshLogFoods(document.querySelector<HTMLInputElement>('#log-food-search')?.value ?? '');
      return;
    } else if (action === 'toggle-log-food-sort') {
      logFoodSortOpen = !logFoodSortOpen;
      refreshLogFoods(document.querySelector<HTMLInputElement>('#log-food-search')?.value ?? '');
      return;
    } else if (action === 'select-log-food-sort' && id) {
      logFoodSortKey = id as NutrientKey;
      logFoodSortOpen = false;
      refreshLogFoods(document.querySelector<HTMLInputElement>('#log-food-search')?.value ?? '');
      return;
    } else if (action === 'log-select-food' && id) {
      const food = state.foods.find((candidate) => candidate.id === id);
      if (food) showLogEntryDialog(food, undefined, 1, state.nutritionDate, logDialogMeal ?? ''); return;
    } else if (action === 'log-select-recipe' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (recipe) showLogRecipeDialog(recipe, 1, state.nutritionDate, logDialogMeal ?? ''); return;
    } else if (action === 'add-recipe') {
      recipeEditorState = { name: '', servings: '1', ingredients: [], cuisine: 'Misc', instructions: '', instructionsMode: 'write', returnTo: 'log' };
      showRecipeEditor(); return;
    } else if (action === 'new-recipe') {
      recipeEditorState = { name: '', servings: '1', ingredients: [], cuisine: 'Misc', instructions: '', instructionsMode: 'write', returnTo: 'recipes' };
      showRecipeEditor(); return;
    } else if (action === 'edit-recipe' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) throw new Error('This recipe no longer exists.');
      recipeEditorState = {
        recipeId: recipe.id,
        name: recipe.name,
        servings: String(recipe.servings),
        ingredients: recipe.ingredients.map((ing) => ({ ...ing })),
        cuisine: recipe.cuisine ?? 'Misc',
        ...(recipe.type ? { type: recipe.type } : {}),
        instructions: recipe.instructions ?? '',
        instructionsMode: 'write',
        returnTo: 'log'
      };
      showRecipeEditor(); return;
    } else if (action === 'edit-recipe-from-detail' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) throw new Error('This recipe no longer exists.');
      recipeEditorState = {
        recipeId: recipe.id,
        name: recipe.name,
        servings: String(recipe.servings),
        ingredients: recipe.ingredients.map((ing) => ({ ...ing })),
        cuisine: recipe.cuisine ?? 'Misc',
        ...(recipe.type ? { type: recipe.type } : {}),
        instructions: recipe.instructions ?? '',
        instructionsMode: 'write',
        returnTo: { kind: 'detail', recipeId: recipe.id, entryId: recipeDetailEntryId }
      };
      showRecipeEditor(); return;
    } else if (action === 'edit-recipe-page' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) throw new Error('This recipe no longer exists.');
      state.recipeDetailId = recipe.id;
      recipeEditorState = {
        recipeId: recipe.id,
        name: recipe.name,
        servings: String(recipe.servings),
        ingredients: recipe.ingredients.map((ing) => ({ ...ing })),
        cuisine: recipe.cuisine ?? 'Misc',
        ...(recipe.type ? { type: recipe.type } : {}),
        instructions: recipe.instructions ?? '',
        instructionsMode: 'write',
        returnTo: { kind: 'page', recipeId: recipe.id }
      };
      showRecipeEditor(); return;
    } else if (action === 'duplicate-recipe-page' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) throw new Error('This recipe no longer exists.');
      state.recipeDetailId = recipe.id;
      const copyName = `${recipe.name} - Copy`;
      recipeEditorState = {
        name: copyName.length <= 80 ? copyName : `${recipe.name.slice(0, 73)} - Copy`,
        servings: String(recipe.servings),
        ingredients: recipe.ingredients.map((ing) => ({ ...ing })),
        cuisine: recipe.cuisine ?? 'Misc',
        ...(recipe.type ? { type: recipe.type } : {}),
        instructions: recipe.instructions ?? '',
        instructionsMode: 'write',
        returnTo: { kind: 'copy', recipeId: recipe.id }
      };
      showRecipeEditor(); return;
    } else if (action === 'open-recipe' && id) {
      state.recipeDetailId = id;
      render(); return;
    } else if (action === 'recipe-back') {
      state.recipeDetailId = undefined;
      render(); return;
    } else if (action === 'log-recipe-page' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) throw new Error('This recipe no longer exists.');
      showLogRecipeDialog(recipe, 1, today(), ''); return;
    } else if (action === 'delete-recipe-page' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) return;
      const usedBy = state.recipes.filter((r) => !r.deletedAt && r.id !== recipe.id && r.ingredients.some((ingredient) => ingredient.recipeId === recipe.id));
      const recipeNote = usedBy.length
        ? ` ${usedBy.length} recipe${usedBy.length === 1 ? '' : 's'} use${usedBy.length === 1 ? 's' : ''} it as an ingredient (${usedBy.map((r) => r.name).join(', ')}); they will keep working.`
        : '';
      if (!window.confirm(`Delete recipe "${recipe.name}"? Past log entries will not be affected.${recipeNote}`)) return;
      setBusy('Deleting…');
      const now = new Date().toISOString();
      await repository.saveRecipe({ ...recipe, deletedAt: now, updatedAt: now });
      state.recipeDetailId = undefined;
      await reload();
      scheduleSync();
      state.notice = 'Recipe deleted.';
      syncAppNotice();
      return;
    } else if (action === 'clear-recipe-filters') {
      recipeFilters.search = '';
      recipeFilters.cuisine = 'all';
      recipeFilters.type = 'all';
      recipeFilters.sort = 'az';
      render(); return;
    } else if (action === 'recipe-format') {
      const textarea = document.querySelector<HTMLTextAreaElement>('#recipe-instructions');
      if (!textarea || !recipeEditorState) return;
      const format = button.dataset.format;
      const edit = format === 'bold' ? toggleInlineMarker(textarea.value, textarea.selectionStart, textarea.selectionEnd, '**')
        : format === 'italic' ? toggleInlineMarker(textarea.value, textarea.selectionStart, textarea.selectionEnd, '*')
        : format === 'bullet' ? toggleListMarker(textarea.value, textarea.selectionStart, textarea.selectionEnd, 'bullet')
        : format === 'numbered' ? toggleListMarker(textarea.value, textarea.selectionStart, textarea.selectionEnd, 'numbered')
        : undefined;
      if (edit) {
        textarea.value = edit.text;
        textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
        recipeEditorState.instructions = edit.text;
        updateRecipeInstructionsMeta();
      }
      textarea.focus();
      return;
    } else if (action === 'recipe-instructions-mode') {
      const mode = button.dataset.mode;
      if (!recipeEditorState || (mode !== 'write' && mode !== 'preview')) return;
      const textarea = document.querySelector<HTMLTextAreaElement>('#recipe-instructions');
      if (textarea) recipeEditorState.instructions = textarea.value;
      recipeEditorState.instructionsMode = mode;
      showRecipeEditor();
      return;
    } else if (action === 'plan-prev' || action === 'plan-next') {
      const direction = action === 'plan-next' ? 1 : -1;
      planAnchor = planViewMode === 'month'
        ? shiftPlanMonth(currentPlanMonthStart(), direction)
        : shiftPlanWeek(currentPlanWeekStart(), direction);
      planScrollPending = true;
      render(); return;
    } else if (action === 'plan-current') {
      planAnchor = planToday();
      planScrollPending = true;
      render(); return;
    } else if (action === 'plan-view' && (button.dataset.view === 'week' || button.dataset.view === 'month')) {
      planViewMode = button.dataset.view;
      render(); return;
    } else if (action === 'plan-add' && button.dataset.date && button.dataset.slot) {
      openPlanAdd(button.dataset.date, button.dataset.slot as PlanSlot); return;
    } else if (action === 'plan-item' && id) {
      const entry = state.planEntries.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (entry) openPlanItemActions(entry); return;
    } else if (action === 'plan-close') {
      planFlow = undefined;
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close(); return;
    } else if (action === 'plan-back') {
      if (planFlow) {
        planFlow.stage = planFlow.stage === 'servings' ? 'items' : 'actions';
        renderPlanDialog();
      }
      return;
    } else if (action === 'plan-tab' && planFlow) {
      const tab = button.dataset.planTab;
      if (tab === 'recipes' || tab === 'foods' || tab === 'note') {
        planFlow.tab = tab;
        planFlow.search = '';
        renderPlanDialog();
      }
      return;
    } else if (action === 'plan-show-all' && planFlow) {
      planFlow.showAllTypes = !planFlow.showAllTypes;
      renderPlanDialog(); return;
    } else if (action === 'plan-pick' && planFlow && (button.dataset.kind === 'recipe' || button.dataset.kind === 'food') && id) {
      if (button.dataset.kind === 'recipe') {
        const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
        if (!recipe) throw new Error('This recipe is no longer available.');
        planFlow.target = { kind: 'recipe', id: recipe.id, name: recipe.name, defaultServings: recipe.servings };
        planFlow.servings = String(recipe.servings);
      } else {
        const food = state.foods.find((candidate) => candidate.id === id && !candidate.deletedAt);
        if (!food) throw new Error('This food is no longer available.');
        planFlow.target = { kind: 'food', id: food.id, name: food.name, defaultServings: 1 };
        planFlow.servings = '1';
      }
      planFlow.stage = 'servings';
      renderPlanDialog(); return;
    } else if (action === 'plan-log' && planFlow?.entry) {
      const entry = planFlow.entry;
      if (entry.kind === 'note') return;
      const { foods, recipes } = planLookups();
      if (!planEntryLogState(entry, foods, recipes).allowed) return;
      const logDate = planLogDate(entry.date, planToday());
      planFlow = undefined;
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      if (entry.kind === 'recipe' && entry.recipeId) {
        const recipe = state.recipes.find((candidate) => candidate.id === entry.recipeId && !candidate.deletedAt);
        if (recipe) showLogRecipeDialog(recipe, 1, logDate, entry.slot);
      } else if (entry.kind === 'food' && entry.foodId) {
        const food = state.foods.find((candidate) => candidate.id === entry.foodId && !candidate.deletedAt);
        if (food) showLogEntryDialog(food, undefined, 1, logDate, entry.slot);
      }
      return;
    } else if (action === 'plan-view-recipe' && id) {
      planFlow = undefined;
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      state.tab = 'recipes';
      state.recipeDetailId = id;
      render(); return;
    } else if (action === 'plan-edit-item' && planFlow?.entry) {
      planFlow.stage = 'edit';
      renderPlanDialog(); return;
    } else if (action === 'plan-move-item' && planFlow?.entry) {
      planFlow.stage = 'move';
      renderPlanDialog(); return;
    } else if (action === 'plan-copy-item' && planFlow?.entry) {
      planFlow.stage = 'copy';
      renderPlanDialog(); return;
    } else if (action === 'plan-remove-item' && planFlow?.entry) {
      const entry = planFlow.entry;
      const display = planEntryDisplay(entry, planLookups().foods, planLookups().recipes);
      if (!window.confirm(`Delete "${display.name}" from the plan?`)) return;
      setBusy('Deleting…');
      const now = new Date().toISOString();
      await repository.savePlanEntry({ ...entry, deletedAt: now, updatedAt: now });
      planFlow = undefined;
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      await reload();
      scheduleSync();
      state.notice = 'Plan item deleted.';
      syncAppNotice();
      return;
    } else if (action === 'add-recipe-to-plan' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) throw new Error('This recipe is no longer available.');
      openPlanAddForRecipe(recipe); return;
    } else if (action === 'delete-recipe' && id) {
      const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!recipe) return;
      const usedBy = state.recipes.filter((r) => !r.deletedAt && r.id !== recipe.id && r.ingredients.some((ingredient) => ingredient.recipeId === recipe.id));
      const recipeNote = usedBy.length
        ? ` ${usedBy.length} recipe${usedBy.length === 1 ? '' : 's'} use${usedBy.length === 1 ? 's' : ''} it as an ingredient (${usedBy.map((r) => r.name).join(', ')}); they will keep working.`
        : '';
      if (!window.confirm(`Delete recipe "${recipe.name}"? Past log entries will not be affected.${recipeNote}`)) return;
      setBusy('Deleting…');
      const now = new Date().toISOString();
      await repository.saveRecipe({ ...recipe, deletedAt: now, updatedAt: now });
      await reload();
      scheduleSync();
      state.notice = 'Recipe deleted.';
      showLogDialog(document.querySelector<HTMLInputElement>('#log-recipe-search')?.value ?? '');
      syncAppNotice();
      return;
    } else if (action === 'edit-food' && id) {
      const food = state.foods.find((candidate) => candidate.id === id);
      if (!food) throw new Error('This food no longer exists.');
      foodEditorState = { foodId: food.id, returnTo: 'log' };
      showFoodEditor(); return;
    } else if (action === 'delete-food' && id) {
      const food = state.foods.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!food) return;
      const usedBy = state.recipes.filter((recipe) => !recipe.deletedAt && recipe.ingredients.some((ingredient) => ingredient.foodId === id));
      const recipeNote = usedBy.length
        ? ` ${usedBy.length} recipe${usedBy.length === 1 ? '' : 's'} use${usedBy.length === 1 ? 's' : ''} it (${usedBy.map((recipe) => recipe.name).join(', ')}); they will keep working.`
        : '';
      if (!window.confirm(`Delete food "${food.name}"?${recipeNote} Past entries stay as logged.`)) return;
      setBusy('Deleting…');
      await repository.deleteFood(food.id);
      await reload();
      scheduleSync();
      state.notice = 'Food deleted.';
      showLogDialog(document.querySelector<HTMLInputElement>('#log-food-search')?.value ?? '');
      syncAppNotice();
      return;
    } else if (action === 'cancel-food-editor') {
      const returnTo = foodEditorState?.returnTo;
      foodEditorState = undefined;
      usdaEditDraft = undefined;
      if (returnTo === 'log') showLogDialog();
      else if (recipeNewFoodReturn && recipeEditorState) returnToRecipeEditorFromFoodModal();
      else document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      return;
    } else if (action === 'recipe-add-ingredient') {
      showRecipeIngredientPicker(); return;
    } else if (action === 'recipe-new-ingredient') {
      if (!recipeEditorState) return;
      recipeNewFoodReturn = true;
      pendingItemDraft = undefined;
      editingCatalogFoodId = undefined;
      clearActiveFormDraft();
      resetScannedFoodData();
      showItemDialog();
      return;
    } else if (action === 'recipe-pick-ingredient' && id) {
      if (!recipeEditorState) return;
      const isRecipe = button.dataset.kind === 'recipe';
      const ingredientId = isRecipe ? { recipeId: id } : { foodId: id };
      if (recipeEditorState.ingredients.some((ing) => (isRecipe ? ing.recipeId : ing.foodId) === id)) {
        const currentSearch = document.querySelector<HTMLInputElement>('#recipe-ingredient-search')?.value ?? '';
        showRecipeIngredientPicker(currentSearch, 'Already in this recipe; edit its servings.');
        return;
      }
      recipeEditorState.ingredients.push({ ...ingredientId, servings: 1 });
      showRecipeEditor(); return;
    } else if (action === 'remove-recipe-ingredient') {
      if (!recipeEditorState) return;
      const index = Number(button.dataset.index);
      if (Number.isInteger(index) && index >= 0 && index < recipeEditorState.ingredients.length) {
        recipeEditorState.ingredients.splice(index, 1);
      }
      showRecipeEditor(); return;
    } else if (action === 'recipe-ingredient-nutrition' && id) {
      if (!recipeEditorState) return;
      const isRecipe = button.dataset.kind === 'recipe';
      const target = isRecipe
        ? state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt)
        : state.foods.find((candidate) => candidate.id === id && !candidate.deletedAt);
      if (!target) throw new Error('This ingredient is no longer available.');
      recipeEditorNutritionReturn = true;
      if (isRecipe) showRecipeNutritionDialog(id);
      else showCatalogNutritionDetailDialog(id);
      return;
    } else if (action === 'back-to-recipe-editor') {
      recipeEditorNutritionReturn = false;
      editingCatalogFoodId = undefined;
      showRecipeEditor(); return;
    } else if (action === 'cancel-recipe-editor') {
      const returnTo = recipeEditorState?.returnTo;
      recipeEditorState = undefined;
      recipeNewFoodReturn = false;
      if (returnTo === 'log') showLogDialog();
      else if (returnTo === 'recipes') document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      else if (returnTo && typeof returnTo === 'object' && (returnTo.kind === 'page' || returnTo.kind === 'copy')) {
        state.recipeDetailId = returnTo.recipeId;
        render();
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      }
      else if (returnTo && typeof returnTo === 'object') showRecipeDetailDialog(returnTo.recipeId, returnTo.entryId);
      else document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      return;
    } else if (action === 'retry-recipe-sync') {
      setBusy('Syncing…');
      await syncWhenConfigured();
      if (id) {
        const recipe = state.recipes.find((candidate) => candidate.id === id && !candidate.deletedAt);
        if (recipe) {
          if (document.querySelector('#item-dialog .recipe-nutrition-dialog')) {
            showRecipeNutritionDialog(recipe.id);
          } else {
            showLogRecipeDialog(recipe, document.querySelector<HTMLInputElement>('#log-servings')?.value ?? '1', document.querySelector<HTMLInputElement>('#log-date')?.value ?? state.nutritionDate, parseLogMeal(document.querySelector<HTMLSelectElement>('#log-meal')?.value) ?? '');
          }
        }
      }
      return;
    } else if (action === 'log-base' && id && isBaseMetricKey(id)) {
      showBaseLogDialog(id); return;
    } else if (action === 'base-quick-amount' && id && isBaseMetricKey(id)) {
      const amount = Number(button.dataset.amount);
      const entryId = document.querySelector<HTMLInputElement>('#base-entry-id')?.value || undefined;
      await saveBaseLog(id, amount, entryId); return;
    } else if (action === 'edit-base-log' && id) {
      const entry = state.entries.find((candidate) => candidate.id === id);
      if (entry?.baseMetric) showBaseLogDialog(entry.baseMetric, entry); return;
    } else if (action === 'edit-log' && id) {
      const entry = state.entries.find((candidate) => candidate.id === id);
      if (entry?.baseMetric) showBaseLogDialog(entry.baseMetric, entry);
      else if (entry) showLogEntryDialog(undefined, entry); return;
    } else if (action === 'copy-log' && id) {
      const entry = state.entries.find((candidate) => candidate.id === id);
      if (!entry || entry.deletedAt || entry.date !== state.nutritionDate) {
        throw new Error('The food log entry is no longer available.');
      }
      if (entry.date === today()) throw new Error('Entries can only be copied from another day.');
      const sourceMeal = entryMeal(entry);
      if (sourceMeal === 'supplement') {
        setBusy('Saving…');
        const [copy] = await copyLogEntriesToToday([entry], 'supplement');
        flash(`Copied ${copy.foodName} to ${LOG_MEAL_LABELS.supplement} today.`);
        return;
      }
      showCopyTargetDialog({
        kind: 'entry',
        id: entry.id,
        sourceMeal,
        title: entry.foodName,
        detail: `${entry.servings} serving${entry.servings === 1 ? '' : 's'} · ${state.nutritionDate}`
      });
      return;
    } else if (action === 'copy-meal' && id) {
      if (state.nutritionDate === today()) throw new Error('Entries can only be copied from another day.');
      const meal = parseLogMeal(id);
      if (!meal) throw new Error('Choose a valid meal to copy.');
      const mealEntries = entriesForMeal(state.nutritionDate, meal);
      if (!mealEntries.length) throw new Error(`No ${LOG_MEAL_LABELS[meal]} entries to copy.`);
      if (meal === 'supplement') {
        setBusy('Saving…');
        const copies = await copyLogEntriesToToday(mealEntries, 'supplement');
        flash(`Copied ${copies.length} ${copies.length === 1 ? 'entry' : 'entries'} to ${LOG_MEAL_LABELS.supplement} today.`);
        return;
      }
      showCopyTargetDialog({
        kind: 'meal',
        id: meal,
        sourceMeal: meal,
        title: `${LOG_MEAL_LABELS[meal]} meal`,
        detail: `${mealEntries.length} ${mealEntries.length === 1 ? 'entry' : 'entries'} · ${state.nutritionDate}`
      });
      return;
    } else if (action === 'delete-log' && id) {
      const entry = state.entries.find((candidate) => candidate.id === id); if (!entry) return;
      setBusy('Deleting…');
      const now = new Date().toISOString(); await repository.saveLogEntry({ ...entry, deletedAt: now, updatedAt: now }); state.notice = 'Entry deleted.'; await reload(); return;
    } else if (action === 'switch-profile') {
      localStorage.removeItem('currentProfileId'); state.profile = undefined; await reload(); return;
    } else if (action === 'archive-profile') {
      if (!state.profile || !window.confirm(`Archive ${state.profile.name}?`)) return;
      setBusy('Archiving…');
      const now = new Date().toISOString(); await repository.saveProfile({ ...state.profile, archivedAt: now, updatedAt: now });
      localStorage.removeItem('currentProfileId'); state.profile = undefined; await reload(); return;
    } else if (action === 'delete-profile') {
      if (!state.profile || !window.confirm(`Permanently delete ${state.profile.name} and all of their nutrition history? This cannot be undone.`)) return;
      setBusy('Deleting…');
      const now = new Date().toISOString(); const profileId = state.profile.id;
      await repository.saveProfile({ ...state.profile, deletedAt: now, updatedAt: now });
      await repository.purgeProfileLogs(profileId);
      const queued = new Set(JSON.parse(localStorage.getItem('food-expiry.nutrition-purges') ?? '[]') as string[]); queued.add(profileId);
      localStorage.setItem('food-expiry.nutrition-purges', JSON.stringify([...queued]));
      localStorage.removeItem('currentProfileId'); state.profile = undefined; await reload(); scheduleSync(); return;
    } else if (action === 'edit-goals') {
      if (state.profile) showGoalsDialog(state.profile); return;
    } else if (action === 'fill-dv') {
      document.querySelectorAll<HTMLElement>('#goals-form .nutrition-mode-row').forEach((row) => {
        const select = row.querySelector<HTMLSelectElement>('select[name^="mode-"]');
        const input = row.querySelector<HTMLInputElement>('input[name^="target-"]');
        if (!select || !input || select.value === 'monitor') return;
        const key = input.name.slice('target-'.length) as NutrientKey;
        const dailyValue = NUTRIENT_REGISTRY.find((entry) => entry.key === key)?.dailyValue;
        if (dailyValue === undefined) return;
        input.value = String(dailyValue);
        if (select.value === 'off') {
          const fallback = nutrientClass[key];
          select.value = fallback === 'target' || fallback === 'limit' ? fallback : 'target';
        }
      });
      return;
    } else if (action === 'settings') state.tab = 'settings';
    else if (action === 'add') {
      pendingItemDraft = undefined;
      resetScannedFoodData();
      showItemDialog();
      return;
    } else if (action === 'scan-barcode') {
      persistActiveFormDraft();
      await openBarcodeScanner({
        batch: false,
        onClose: () => {
          restoreActiveFormDraft();
        },
        onBarcode: async (barcode) => {
          if (!document.querySelector<HTMLDialogElement>('#item-dialog')?.open) {
            restoreActiveFormDraft();
          }
          const resolution = await resolveBarcode(
            barcode,
            repository,
            localStorage.getItem(settingKeys.lookupEndpoint),
            localStorage.getItem(settingKeys.secret)
          );
          scannedBarcode = barcode;
          if (resolution.status === 'found' && resolution.nutrition) {
            scannedNutrition = resolution.nutrition;
            scannedServingsBasis = resolution.nutrition.servingsBasis;
            scannedNutritionPending = false;
            const existing = state.editingId
              ? state.items.find((item) => item.id === state.editingId)
              : undefined;
            if (existing) {
              if (!window.confirm('Replace the nutrition with the scanned data and use the scanned name? Calories will be calculated from the nutrition label.')) {
                return;
              }
              if (resolution.categoryHint && resolution.categoryHint !== existing.category
                && window.confirm(`Change category from ${existing.category} to ${resolution.categoryHint}?`)) {
                const category = document.querySelector<HTMLSelectElement>('#item-category');
                if (category) {
                  category.value = resolution.categoryHint;
                  category.dispatchEvent(new Event('change'));
                }
              }
              const name = document.querySelector<HTMLInputElement>('#item-name');
              if (name) name.value = resolution.name ?? existing.name;
            } else {
              const name = document.querySelector<HTMLInputElement>('#item-name');
              if (name && resolution.name) name.value = resolution.name;
              const category = document.querySelector<HTMLSelectElement>('#item-category');
              if (category && resolution.categoryHint) {
                category.value = resolution.categoryHint;
                category.dispatchEvent(new Event('change'));
              }
            }
            const servings = document.querySelector<HTMLInputElement>('#item-servings');
            if (servings) servings.value = resolution.nutrition.servingsPerContainer?.toString() ?? '';
          } else if (resolution.status === 'not_found') {
            scannedNutrition = undefined;
            scannedNutritionPending = false;
            const servings = document.querySelector<HTMLInputElement>('#item-servings');
            if (servings) servings.value = '';
            state.notice = 'Barcode saved. No nutrition record was found; add nutrition manually if needed.';
          } else {
            scannedNutrition = undefined;
            scannedNutritionPending = true;
            const servings = document.querySelector<HTMLInputElement>('#item-servings');
            if (servings) servings.value = '';
            state.notice = 'Barcode saved with pending nutrition. It will resolve when you are online.';
          }
          persistActiveFormDraft();
          syncAppNotice();
        },
        onError: showError
      });
      return;
    } else if (action === 'search-usda') {
      const endpoint = localStorage.getItem(settingKeys.lookupEndpoint) ?? '';
      const secret = localStorage.getItem(settingKeys.secret) ?? '';
      const editingFood = foodEditorState
        ? state.foods.find((candidate) => candidate.id === foodEditorState!.foodId)
        : undefined;
      const mode = editingFood ? 'edit' as const : 'add' as const;
      const usdaButton = document.querySelector<HTMLElement>('#search-usda-button')
        ?? document.querySelector<HTMLElement>('#food-form [data-action="search-usda"]');
      openUsdaSearchDialog({
        endpoint,
        secret,
        mode,
        beforeDetails: editingFood
          ? () => Object.keys(editingFood.nutrition?.perServing ?? {}).length === 0
            || window.confirm("Replace this food's serving and nutrition with the USDA values?")
          : undefined,
        findDuplicate: mode === 'add'
          ? (fdcId) => findUsdaCatalogDuplicate(state.foods, fdcId)
          : undefined,
        onOpenExisting: (food) => {
          foodEditorState = { foodId: food.id };
          usdaEditDraft = undefined;
          showFoodEditor();
        },
        onSelect: (food, portion) => applyUsdaSelection(food, portion, editingFood),
        onClose: () => usdaButton?.focus()
      });
      return;
    } else if (action === 'edit' && id) {
      showItemDialog(id);
      return;
    } else if (action === 'nutrition-detail' && id) {
      showNutritionDetailDialog(id);
      return;
    } else if (action === 'entry-nutrition' && id) {
      const entryId = button.dataset.entryId;
      const entry = entryId ? state.entries.find((candidate) => candidate.id === entryId) : undefined;
      showCatalogNutritionDetailDialog(id, catalogFoodMismatchWarning(id, entry?.foodName));
      return;
    } else if (action === 'entry-recipe' && id) {
      const entry = state.entries.find((candidate) => candidate.id === id);
      if (!entry || !entry.recipeId) throw new Error('The recipe entry is no longer available.');
      showRecipeDetailDialog(entry.recipeId, entry.id);
      return;
    } else if (action === 'view-log-nutrition' && id) {
      const food = state.foods.find((candidate) => candidate.id === id);
      if (!food) throw new Error('The nutrition information for this food is no longer available.');
      const servings = document.querySelector<HTMLInputElement>('#log-servings')?.value ?? '1';
      const date = document.querySelector<HTMLInputElement>('#log-date')?.value ?? state.nutritionDate;
      const entryId = document.querySelector<HTMLInputElement>('#log-entry-id')?.value;
      const entry = entryId ? state.entries.find((candidate) => candidate.id === entryId) : undefined;
      const meal = parseLogMeal(document.querySelector<HTMLSelectElement>('#log-meal')?.value);
      logDialogContext = { foodId: id, servings, date, ...(entryId ? { entryId } : {}), ...(meal ? { meal } : {}) };
      showCatalogNutritionDetailDialog(id, catalogFoodMismatchWarning(id, entry?.foodName));
      return;
    } else if (action === 'view-log-recipe' && id) {
      const servings = document.querySelector<HTMLInputElement>('#log-servings')?.value ?? '1';
      const date = document.querySelector<HTMLInputElement>('#log-date')?.value ?? state.nutritionDate;
      const entryId = document.querySelector<HTMLInputElement>('#log-entry-id')?.value;
      const meal = parseLogMeal(document.querySelector<HTMLSelectElement>('#log-meal')?.value);
      logDialogContext = { recipeId: id, servings, date, ...(entryId ? { entryId } : {}), ...(meal ? { meal } : {}) };
      showRecipeDetailDialog(id, entryId || undefined);
      return;
    } else if (action === 'view-log-recipe-nutrition' && id) {
      const servings = document.querySelector<HTMLInputElement>('#log-servings')?.value ?? '1';
      const date = document.querySelector<HTMLInputElement>('#log-date')?.value ?? state.nutritionDate;
      const entryId = document.querySelector<HTMLInputElement>('#log-entry-id')?.value;
      const meal = parseLogMeal(document.querySelector<HTMLSelectElement>('#log-meal')?.value);
      logDialogContext = { recipeId: id, servings, date, ...(entryId ? { entryId } : {}), ...(meal ? { meal } : {}) };
      recipeNutritionReturnTo = undefined;
      showRecipeNutritionDialog(id);
      return;
    } else if (action === 'view-recipe-nutrition' && id) {
      recipeNutritionReturnTo = { recipeId: id, entryId: recipeDetailEntryId };
      showRecipeNutritionDialog(id);
      return;
    } else if (action === 'close-recipe-nutrition') {
      closeRecipeNutritionDialog();
      return;
    } else if (action === 'return-to-log') {
      returnToLogDialog();
      return;
    } else if (action === 'edit-nutrition') {
      const itemForm = button.closest<HTMLFormElement>('#item-form');
      if (itemForm && !state.editingId) {
        pendingItemDraft = captureItemDraft(itemForm);
      }
      if (button.dataset.foodSource === 'catalog' && id) {
        nutritionEditorOrigin = undefined;
        showNutritionEditor(undefined, undefined, undefined, id);
      } else {
        nutritionEditorOrigin = itemForm ? 'item' : 'detail';
        showNutritionEditor(id ?? state.editingId);
      }
      const servingsEditor = document.querySelector<HTMLInputElement>('#nutrition-servings');
      if (pendingItemDraft?.servingsPerContainer && servingsEditor) {
        servingsEditor.value = pendingItemDraft.servingsPerContainer;
      }
      return;
    } else if (action === 'close-dialog') {
      const dialog = document.querySelector<HTMLDialogElement>('#item-dialog');
      if (dialog?.querySelector('#nutrition-form') && editingCatalogFoodId) {
        clearActiveFormDraft();
        showCatalogNutritionDetailDialog(editingCatalogFoodId);
        return;
      }
      if (dialog?.querySelector('#nutrition-form') && !state.editingId && pendingItemDraft) {
        showItemDialog();
        return;
      }
      if (recipeNewFoodReturn && recipeEditorState) {
        returnToRecipeEditorFromFoodModal();
        return;
      }
      pendingItemDraft = undefined;
      logDialogContext = undefined;
      editingCatalogFoodId = undefined;
      recipeEditorState = undefined;
      recipeDetailEntryId = undefined;
      recipeNutritionReturnTo = undefined;
      recipeEditorNutritionReturn = false;
      recipeNewFoodReturn = false;
      clearActiveFormDraft();
      resetScannedFoodData();
      dialog?.close();
      return;
    } else if (action === 'cancel-delete') {
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      return;
    } else if (action === 'cancel-used') {
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      return;
    } else if (action === 'dismiss-update') {
      state.updateAvailable = false;
      render();
      return;
    } else if (action === 'apply-update') {
      if (!workerRegistration?.waiting) throw new Error('The update is no longer waiting. Reload Pantry to check again.');
      reloadAfterUpdate = true;
      workerRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      return;
    }
    else if (action === 'dismiss') state.error = state.notice = undefined;
    else if (action === 'show-attention') {
      state.tab = 'items';
      state.category = 'all';
      state.search = '';
      state.expiringOnly = true;
      state.expiredOnly = true;
    } else if (action === 'show-expiring') {
      state.tab = 'items';
      state.category = 'all';
      state.search = '';
      state.expiringOnly = true;
      state.expiredOnly = false;
    } else if (action === 'show-total' || action === 'show-expired') {
      state.tab = 'items';
      state.category = 'all';
      state.search = '';
      state.expiringOnly = false;
      state.expiredOnly = action === 'show-expired';
    } else if (action === 'export') saveCsv();
    else if (action === 'export-nutrition') {
      await exportNutrition(); return;
    } else if (action === 'import-nutrition') {
      nutritionImportInput.value = ''; nutritionImportInput.click(); return;
    }
    else if (action === 'import') {
      csvInput.value = '';
      csvInput.click();
    }
    else if (action === 'save-window') {
      const input = document.querySelector<HTMLInputElement>('#alert-window');
      const value = Number(input?.value);
      if (!Number.isInteger(value) || value < 1 || value > 3650) throw new Error('Alert window must be a whole number between 1 and 3650.');
      localStorage.setItem(settingKeys.window, String(value));
      state.notice = `Your default alert window is now ${value} days.`;
    } else if (action === 'save-plan-week-start') {
      const value = Number(document.querySelector<HTMLSelectElement>('#plan-week-start')?.value);
      if (!Number.isInteger(value) || value < 0 || value > 6) throw new Error('Choose a valid day of the week.');
      localStorage.setItem(settingKeys.planWeekStart, String(value));
      state.notice = `Plan weeks now start on ${PLAN_WEEKDAYS[value]}.`;
    } else if (action === 'save-sync') {
      const endpoint = document.querySelector<HTMLInputElement>('#sync-endpoint')?.value.trim() ?? '';
      const lookupEndpoint = document.querySelector<HTMLInputElement>('#lookup-endpoint')?.value.trim() ?? '';
      const secret = document.querySelector<HTMLInputElement>('#sync-secret')?.value
        || localStorage.getItem(settingKeys.secret) || '';
      if (!endpoint || !secret) throw new Error('Enter both the sync endpoint URL and shared secret.');
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) throw new Error('The sync endpoint must use HTTPS.');
      localStorage.setItem(settingKeys.endpoint, parsed.toString().replace(/\/+$/, ''));
      if (lookupEndpoint) {
        const parsedLookup = new URL(lookupEndpoint);
        if (parsedLookup.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsedLookup.hostname)) {
          throw new Error('The lookup endpoint must use HTTPS.');
        }
        localStorage.setItem(settingKeys.lookupEndpoint, parsedLookup.toString().replace(/\/+$/, ''));
      }
      localStorage.setItem(settingKeys.secret, secret);
      state.notice = 'Sync settings saved on this device.';
      state.syncStatus = 'Ready to sync';
    } else if (action === 'sync-now') {
      setBusy('Syncing…');
      await syncNow();
      return;
    } else if (action === 'persist') {
      if (!navigator.storage?.persist) throw new Error('Persistent storage is not supported by this browser.');
      const persisted = await navigator.storage.persist();
      state.persistStatus = persisted
        ? 'Persistent storage is enabled.'
        : 'The browser did not grant persistent storage. Install this app to your home screen to reduce eviction risk.';
      const status = document.querySelector<HTMLElement>('#storage-status');
      if (status) status.textContent = state.persistStatus;
      if (!persisted) flash('The browser did not grant storage persistence.');
      else flash('Persistent storage is enabled.');
      return;
    } else if (action === 'delete' && id) {
      showDeleteConfirmation(id);
      return;
    } else if (action === 'used' && id) {
      showUsedConfirmation(id);
      return;
    } else if (action === 'confirm-delete' && id) {
      const item = state.items.find((candidate) => candidate.id === id);
      if (!item) throw new Error('The item no longer exists.');
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      setBusy('Deleting…');
      await repository.delete(id);
      scheduleSync();
      state.notice = `Deleted ${item.name} from your pantry.`;
      await reload();
      const toast = document.querySelector<HTMLElement>('#toast');
      if (toast) {
        toast.innerHTML = `Deleted ${escapeHtml(item.name)} <button data-action="undo" data-id="${escapeHtml(id)}">Undo</button>`;
        toast.classList.add('visible');
      }
      window.setTimeout(() => document.querySelector('#toast')?.classList.remove('visible'), 5000);
      return;
    } else if (action === 'confirm-used' && id) {
      const item = state.items.find((candidate) => candidate.id === id);
      if (!item) throw new Error('The item no longer exists.');
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      setBusy('Updating…');
      if (item.quantity <= 1) await repository.delete(id);
      else await repository.update(id, { ...item, quantity: item.quantity - 1 });
      scheduleSync();
      state.notice = `${item.name} marked as used.`;
    } else if (action === 'undo' && id) {
      const item = state.items.find((candidate) => candidate.id === id);
      if (item) {
        setBusy('Restoring…');
        await repository.restore(item);
        scheduleSync();
      }
      flash('Item restored.');
    }
    await reload();
  } catch (error) {
    state.syncing = false;
    state.syncStatus = 'Sync issue';
    showError(error);
  } finally {
    setBusy();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.classList.contains('nutrition-toggle-wrap')) return;
  event.preventDefault();
  target.click();
});

document.addEventListener('keydown', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLTextAreaElement) || target.id !== 'recipe-instructions' || event.isComposing) return;
  const shortcut = (event.ctrlKey || event.metaKey) && !event.altKey;
  if (shortcut && (event.key === 'b' || event.key === 'B' || event.key === 'i' || event.key === 'I')) {
    event.preventDefault();
    const marker = event.key.toLowerCase() === 'b' ? '**' as const : '*' as const;
    const edit = toggleInlineMarker(target.value, target.selectionStart, target.selectionEnd, marker);
    target.value = edit.text;
    target.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    if (recipeEditorState) recipeEditorState.instructions = edit.text;
    updateRecipeInstructionsMeta();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    const edit = instructionsEnter(target.value, target.selectionStart);
    if (edit) {
      event.preventDefault();
      target.value = edit.text;
      target.setSelectionRange(edit.selectionStart, edit.selectionEnd);
      if (recipeEditorState) recipeEditorState.instructions = edit.text;
      updateRecipeInstructionsMeta();
    }
  }
});

document.addEventListener('submit', async (event) => {
  if (busyMessage) {
    event.preventDefault();
    return;
  }
  if (event.target instanceof HTMLFormElement && event.target.id === 'profile-sync-form') {
    event.preventDefault();
    try {
      setBusy('Saving…');
      const form = event.target;
      const endpoint = (form.querySelector('#profile-sync-endpoint') as HTMLInputElement)?.value.trim() ?? '';
      const lookupEndpoint = (form.querySelector('#profile-lookup-endpoint') as HTMLInputElement)?.value.trim() ?? '';
      const secret = (form.querySelector('#profile-sync-secret') as HTMLInputElement)?.value ?? '';
      if (!endpoint || !secret) throw new Error('Enter both the sync endpoint URL and shared secret.');
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) throw new Error('The sync endpoint must use HTTPS.');
      if (lookupEndpoint) {
        const parsedLookup = new URL(lookupEndpoint);
        if (parsedLookup.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsedLookup.hostname)) throw new Error('The lookup endpoint must use HTTPS.');
        localStorage.setItem(settingKeys.lookupEndpoint, parsedLookup.toString().replace(/\/+$/, ''));
      }
      localStorage.setItem(settingKeys.endpoint, parsed.toString().replace(/\/+$/, ''));
      localStorage.setItem(settingKeys.secret, secret);
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      await syncWhenConfigured();
      await reload();
    } catch (error) { showError(error); }
    finally { setBusy(); }
    return;
  }
  if (event.target instanceof HTMLFormElement && event.target.id === 'copy-target-form') {
    event.preventDefault();
    try {
      setBusy('Saving…');
      const form = event.target;
      const kind = (form.querySelector('#copy-target-kind') as HTMLInputElement)?.value;
      const id = (form.querySelector('#copy-target-id') as HTMLInputElement)?.value;
      const targetMeal = parseLogMeal((form.querySelector('#copy-target-meal') as HTMLSelectElement)?.value);
      if (!targetMeal) throw new Error('Choose a meal.');
      if (kind === 'entry') {
        const entry = state.entries.find((candidate) => candidate.id === id);
        if (!entry || entry.deletedAt || entry.date !== state.nutritionDate) throw new Error('The food log entry is no longer available.');
        if (entry.date === today()) throw new Error('Entries can only be copied from another day.');
        const [copy] = await copyLogEntriesToToday([entry], targetMeal);
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
        flash(`Copied ${copy.foodName} to ${LOG_MEAL_LABELS[targetMeal]} today.`);
      } else if (kind === 'meal') {
        const sourceMeal = parseLogMeal(id);
        if (!sourceMeal) throw new Error('Choose a valid meal to copy.');
        if (state.nutritionDate === today()) throw new Error('Entries can only be copied from another day.');
        const mealEntries = entriesForMeal(state.nutritionDate, sourceMeal);
        if (!mealEntries.length) throw new Error(`No ${LOG_MEAL_LABELS[sourceMeal]} entries to copy.`);
        const copies = await copyLogEntriesToToday(mealEntries, targetMeal);
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
        flash(`Copied ${copies.length} ${LOG_MEAL_LABELS[sourceMeal]} ${copies.length === 1 ? 'entry' : 'entries'} to ${LOG_MEAL_LABELS[targetMeal]} today.`);
      } else {
        throw new Error('Nothing to copy.');
      }
    } catch (error) { showError(error); }
    finally { setBusy(); }
    return;
  }
  if (event.target instanceof HTMLFormElement && ['plan-entry-form', 'plan-note-form', 'plan-move-form', 'plan-copy-form', 'plan-edit-form'].includes(event.target.id)) {
    event.preventDefault();
    try {
      setBusy('Saving…');
      const form = event.target;
      const flow = planFlow;
      if (!flow) throw new Error('The plan dialog is no longer available.');
      const now = new Date().toISOString();
      const closeAndReload = async (message: string) => {
        planFlow = undefined;
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
        await reload();
        scheduleSync();
        state.notice = message;
        syncAppNotice();
      };
      if (form.id === 'plan-entry-form') {
        const target = flow.target;
        if (!target) throw new Error('Choose a recipe or food first.');
        const date = (form.querySelector('#plan-date') as HTMLInputElement)?.value ?? '';
        const slotValue = (form.querySelector('#plan-slot-select') as HTMLSelectElement)?.value ?? '';
        const slot = PLAN_SLOTS.find((candidate) => candidate === slotValue);
        const servings = Number((form.querySelector('#plan-servings') as HTMLInputElement)?.value);
        if (!isValidIsoDate(date)) throw new Error('Choose a valid date.');
        if (!slot) throw new Error('Choose a meal.');
        if (!Number.isFinite(servings) || servings <= 0 || servings > 100 || Number(servings.toFixed(2)) !== servings) {
          throw new Error('Servings must be between 0.01 and 100 with at most two decimals.');
        }
        const entry: PlanEntry = {
          id: crypto.randomUUID(),
          date,
          slot,
          kind: target.kind,
          ...(target.kind === 'recipe' ? { recipeId: target.id } : { foodId: target.id }),
          name: target.name,
          servings,
          createdAt: now,
          updatedAt: now
        };
        await repository.savePlanEntry(entry);
        await closeAndReload('Added to plan.');
      } else if (form.id === 'plan-note-form') {
        const note = (form.querySelector('#plan-note') as HTMLInputElement)?.value.trim() ?? '';
        if (!note || note.length > 120) throw new Error('Enter a note of 1–120 characters.');
        const entry: PlanEntry = {
          id: crypto.randomUUID(),
          date: flow.date,
          slot: flow.slot,
          kind: 'note',
          note,
          createdAt: now,
          updatedAt: now
        };
        await repository.savePlanEntry(entry);
        await closeAndReload('Note added to plan.');
      } else if (form.id === 'plan-copy-form') {
        const entry = flow.entry;
        if (!entry) throw new Error('The plan item is no longer available.');
        const date = (form.querySelector('#plan-date') as HTMLInputElement)?.value ?? '';
        const slotValue = (form.querySelector('#plan-slot-select') as HTMLSelectElement)?.value ?? '';
        const slot = PLAN_SLOTS.find((candidate) => candidate === slotValue);
        if (!isValidIsoDate(date)) throw new Error('Choose a valid date.');
        if (!slot) throw new Error('Choose a meal.');
        await repository.savePlanEntry(planEntryCopied(entry, date, slot, now, crypto.randomUUID()));
        await closeAndReload('Plan item copied.');
      } else if (form.id === 'plan-move-form' || form.id === 'plan-edit-form') {
        const entry = flow.entry;
        if (!entry) throw new Error('The plan item is no longer available.');
        if (form.id === 'plan-move-form') {
          const date = (form.querySelector('#plan-date') as HTMLInputElement)?.value ?? '';
          const slotValue = (form.querySelector('#plan-slot-select') as HTMLSelectElement)?.value ?? '';
          const slot = PLAN_SLOTS.find((candidate) => candidate === slotValue);
          if (!isValidIsoDate(date)) throw new Error('Choose a valid date.');
          if (!slot) throw new Error('Choose a meal.');
          if (date === entry.date && slot === entry.slot) {
            planFlow = undefined;
            document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
            return;
          }
          await repository.savePlanEntry(planEntryMoved(entry, date, slot, now));
          await closeAndReload('Plan item moved.');
        } else {
          if (entry.kind === 'note') {
            const note = (form.querySelector('#plan-note') as HTMLInputElement)?.value.trim() ?? '';
            if (!note || note.length > 120) throw new Error('Enter a note of 1–120 characters.');
            await repository.savePlanEntry({ ...entry, note, updatedAt: now });
            await closeAndReload('Note updated.');
          } else {
            const servings = Number((form.querySelector('#plan-servings') as HTMLInputElement)?.value);
            if (!Number.isFinite(servings) || servings <= 0 || servings > 100 || Number(servings.toFixed(2)) !== servings) {
              throw new Error('Servings must be between 0.01 and 100 with at most two decimals.');
            }
            await repository.savePlanEntry({ ...entry, servings, updatedAt: now });
            await closeAndReload('Servings updated.');
          }
        }
      }
    } catch (error) {
      showError(error);
    } finally {
      setBusy();
    }
    return;
  }
  if (event.target instanceof HTMLFormElement && event.target.id === 'base-log-form') {
    event.preventDefault();
    try {
      const form = event.target;
      const metricKey = (form.querySelector('#base-metric') as HTMLInputElement)?.value;
      const entryId = (form.querySelector('#base-entry-id') as HTMLInputElement)?.value || undefined;
      const amount = Number((form.querySelector('#base-amount') as HTMLInputElement)?.value);
      if (!isBaseMetricKey(metricKey)) throw new Error('Unknown base metric.');
      await saveBaseLog(metricKey, amount, entryId);
    } catch (error) {
      showError(error);
    } finally {
      setBusy();
    }
    return;
  }
  if (event.target instanceof HTMLFormElement && (event.target.id === 'log-food-form' || event.target.id === 'edit-log-form' || event.target.id === 'log-recipe-form')) {
    event.preventDefault();
    try {
      setBusy('Saving…');
      const form = event.target;
      const servings = Number((form.querySelector('#log-servings') as HTMLInputElement)?.value);
      if (!Number.isFinite(servings) || servings <= 0 || servings > 100 || Number(servings.toFixed(5)) !== servings) {
        throw new Error('Servings must be between 0.01 and 100 with at most five decimals.');
      }
      const isEdit = event.target.id === 'edit-log-form';
      const meal = parseLogMeal((form.querySelector('#log-meal') as HTMLSelectElement)?.value);
      if (!isEdit && !meal) throw new Error('Choose a meal.');
      let savedMessage = 'Entry saved.';
      if (event.target.id === 'edit-log-form') {
        const id = (form.querySelector('#log-entry-id') as HTMLInputElement)?.value;
        const entry = state.entries.find((candidate) => candidate.id === id);
        if (!entry) throw new Error('The log entry no longer exists.');
        const now = new Date().toISOString();
        await repository.saveLogEntry({ ...entry, servings, totals: scaleEntryTotals(entry, servings), ...(meal ? { meal } : {}), updatedAt: now });
        savedMessage = 'Entry updated.';
      } else if (event.target.id === 'log-recipe-form') {
        const recipeId = (form.querySelector('#log-recipe-id') as HTMLInputElement)?.value;
        const recipe = state.recipes.find((candidate) => candidate.id === recipeId && !candidate.deletedAt);
        if (!recipe) throw new Error('The selected recipe no longer exists.');
        const date = (form.querySelector('#log-date') as HTMLInputElement)?.value;
        if (!date || date > today()) throw new Error('Choose a valid past or present date.');
        const entries = await repository.listLogEntries(state.profile!.id, date);
        if (entries.filter((entry) => !entry.deletedAt).length >= 100) throw new Error('A day can contain at most 100 entries.');
        const { foods, recipes } = recipeLookups();
        const calc = recipePerServing(recipe, foods, recipes);
        if (calc.unresolved.length > 0) throw new Error('Waiting for ingredients to sync.');
        if (Object.keys(calc.perServing).length === 0) throw new Error('This recipe has no usable nutrition data.');
        const now = new Date().toISOString();
        await repository.saveLogEntry({
          id: crypto.randomUUID(),
          profileId: state.profile!.id,
          date,
          recipeId: recipe.id,
          foodName: recipe.name,
          servings,
          totals: recipeLogTotals(calc.perServing, servings),
          ...(calc.partial.length ? { partial: calc.partial } : {}),
          ...(meal ? { meal } : {}),
          loggedAt: now,
          updatedAt: now
        });
        savedMessage = `Logged ${recipe.name}.`;
      } else {
        const foodId = (form.querySelector('#log-food-id') as HTMLInputElement)?.value;
        const food = state.foods.find((candidate) => candidate.id === foodId);
        if (!food) throw new Error('The selected food is no longer in the catalog.');
        const date = (form.querySelector('#log-date') as HTMLInputElement)?.value;
        if (!date || date > today()) throw new Error('Choose a valid past or present date.');
        const entries = await repository.listLogEntries(state.profile!.id, date);
        if (entries.filter((entry) => !entry.deletedAt).length >= 100) throw new Error('A day can contain at most 100 entries.');
        const now = new Date().toISOString();
        await repository.saveLogEntry({ id: crypto.randomUUID(), profileId: state.profile!.id, date, foodId: food.id, foodName: food.name, servings, totals: logTotals(food, servings), ...(meal ? { meal } : {}), loggedAt: now, updatedAt: now });
        savedMessage = `Logged ${food.name}.`;
      }
      logDialogContext = undefined;
      recipeNutritionReturnTo = undefined;
      const searchId = logDialogTab === 'recipes' ? '#log-recipe-search' : '#log-food-search';
      const search = document.querySelector<HTMLInputElement>(searchId)?.value ?? '';
      await reload();
      scheduleSync();
      state.notice = savedMessage;
      if (isEdit) {
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      } else {
        showLogDialog(search);
      }
      syncAppNotice();
    } catch (error) { showError(error); }
    finally { setBusy(); }
    return;
  }
  if (event.target instanceof HTMLFormElement && event.target.id === 'recipe-form') {
    event.preventDefault();
    try {
      setBusy('Saving…');
      if (!recipeEditorState) return;
      const form = event.target;
      const name = ((form.querySelector('#recipe-name') as HTMLInputElement)?.value ?? '').trim();
      if (!name || name.length > 80) throw new Error('Enter a recipe name of 1–80 characters.');
      if (state.recipes.some((r) => !r.deletedAt && r.id !== recipeEditorState!.recipeId && r.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('A recipe with that name already exists.');
      }
      const servings = Number((form.querySelector('#recipe-servings') as HTMLInputElement)?.value);
      if (!Number.isFinite(servings) || servings <= 0 || servings > 100 || Number(servings.toFixed(5)) !== servings) {
        throw new Error('Recipe servings must be between 0.01 and 100 with at most five decimals.');
      }
      if (recipeEditorState.ingredients.length < 1 || recipeEditorState.ingredients.length > 30) {
        throw new Error('A recipe must have between 1 and 30 ingredients.');
      }
      const ingredients: RecipeIngredient[] = recipeEditorState.ingredients.map((ing) => {
        if (!Number.isFinite(ing.servings) || ing.servings <= 0 || ing.servings > 1000 || Number(ing.servings.toFixed(5)) !== ing.servings) {
          throw new Error('Ingredient servings must be between 0.001 and 1000 with at most five decimals.');
        }
        if ((ing.foodId === undefined) === (ing.recipeId === undefined)) {
          throw new Error('Each ingredient must be a food or a recipe.');
        }
        return ing.recipeId !== undefined
          ? { recipeId: ing.recipeId, servings: ing.servings }
          : { foodId: ing.foodId!, servings: ing.servings };
      });
      if (recipeEditorState.recipeId && recipeWouldCycle(recipeEditorState.recipeId, ingredients)) {
        throw new Error('A recipe cannot contain itself, even through other recipes.');
      }
      const cuisineValue = (form.querySelector('#recipe-cuisine') as HTMLSelectElement | null)?.value ?? '';
      const cuisine = CUISINES.find((candidate) => candidate === cuisineValue);
      if (!cuisine) throw new Error('Choose a cuisine.');
      const typeValue = (form.querySelector('#recipe-type') as HTMLSelectElement | null)?.value ?? '';
      const type = RECIPE_TYPES.find((candidate) => candidate === typeValue);
      const instructionsRaw = (form.querySelector('#recipe-instructions') as HTMLTextAreaElement | null)?.value
        ?? recipeEditorState.instructions;
      const instructions = normalizeInstructions(instructionsRaw);
      const instructionProblem = instructionsError(instructions);
      if (instructionProblem) throw new Error(instructionProblem);
      const existing = recipeEditorState.recipeId ? state.recipes.find((r) => r.id === recipeEditorState!.recipeId) : undefined;
      const now = new Date().toISOString();
      const recipe: Recipe = {
        id: existing?.id ?? crypto.randomUUID(),
        name,
        servings,
        ingredients,
        cuisine,
        ...(type ? { type } : {}),
        ...(instructions.trim() ? { instructions } : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      };
      const returnTo = recipeEditorState.returnTo;
      if (returnTo && typeof returnTo === 'object' && (returnTo.kind === 'page' || returnTo.kind === 'copy')) {
        state.recipeDetailId = recipe.id;
      }
      await repository.saveRecipe(recipe);
      recipeEditorState = undefined;
      await reload();
      scheduleSync();
      state.notice = 'Recipe saved.';
      if (returnTo === 'log') {
        logDialogTab = 'recipes';
        const search = document.querySelector<HTMLInputElement>('#log-recipe-search')?.value ?? '';
        showLogDialog(search);
      } else if (returnTo === 'recipes') {
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      } else if (returnTo && typeof returnTo === 'object' && (returnTo.kind === 'page' || returnTo.kind === 'copy')) {
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      } else if (returnTo && typeof returnTo === 'object') {
        showRecipeDetailDialog(recipe.id, returnTo.entryId);
      } else {
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      }
      syncAppNotice();
    } catch (error) { showError(error); }
    finally { setBusy(); }
    return;
  }
  if (event.target instanceof HTMLFormElement && event.target.id === 'goals-form') {
    event.preventDefault();
    try {
      setBusy('Saving…');
      const form = event.target;
      const existing = state.profile;
      const name = String(new FormData(form).get('profile-name') ?? '').trim();
      if (!name || name.length > 60 || state.profiles.some((profile) => profile.id !== existing?.id && profile.name.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0)) throw new Error('Enter a unique profile name of 1–60 characters.');
      const targets: Profile['targets'] = {}; const monitored: NutrientKey[] = [];
      const tracking: NonNullable<Profile['tracking']> = {};
      for (const entry of NUTRIENT_REGISTRY) {
        const mode = ((form.elements.namedItem(`mode-${entry.key}`) as HTMLSelectElement | null)?.value ?? 'off') as GoalMode;
        const fallback = nutrientClass[entry.key];
        if (mode === 'monitor') {
          monitored.push(entry.key);
          if (fallback !== 'monitor') tracking[entry.key] = 'monitor';
          continue;
        }
        if (mode !== 'target' && mode !== 'limit') continue;
        const raw = (form.elements.namedItem(`target-${entry.key}`) as HTMLInputElement | null)?.value.trim() ?? '';
        if (!raw) throw new Error(`${entry.label} needs a goal value, or choose Off.`);
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0 || value > 1_000_000) throw new Error(`${entry.label} must be between 0 and 1,000,000.`);
        targets[entry.key] = value;
        if (fallback !== mode) tracking[entry.key] = mode;
      }
      const baseTargets: NonNullable<Profile['baseTargets']> = {};
      const baseTracking: NonNullable<Profile['baseTracking']> = {};
      for (const metric of BASE_METRICS) {
        const mode = ((form.elements.namedItem(`mode-${metric.key}`) as HTMLSelectElement | null)?.value ?? 'target') as BaseMetricClass;
        baseTracking[metric.key] = mode;
        if (mode !== 'target' && mode !== 'limit') continue;
        const raw = (form.elements.namedItem(`target-${metric.key}`) as HTMLInputElement | null)?.value.trim() ?? '';
        if (!raw) throw new Error(`${metric.label} needs a goal value, or choose Off.`);
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0 || value > 1_000_000) throw new Error(`${metric.label} must be between 0 and 1,000,000.`);
        baseTargets[metric.key] = value;
      }
      const now = new Date().toISOString();
      const goalOverrides = Object.keys(tracking).length ? tracking : undefined;
      const baseTargetOverrides = Object.keys(baseTargets).length ? baseTargets : undefined;
      const baseTrackingOverrides = Object.keys(baseTracking).length ? baseTracking : undefined;
      const profile: Profile = existing ? { ...existing, name, targets, monitored, tracking: goalOverrides, baseTargets: baseTargetOverrides, baseTracking: baseTrackingOverrides, updatedAt: now } : { id: crypto.randomUUID(), name, targets, monitored, tracking: goalOverrides, baseTargets: baseTargetOverrides, baseTracking: baseTrackingOverrides, createdAt: now, updatedAt: now };
      await repository.saveProfile(profile); localStorage.setItem('currentProfileId', profile.id); state.profile = profile;
      state.notice = 'Profile saved.';
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close(); await reload(); scheduleSync();
    } catch (error) { showError(error); }
    finally { setBusy(); }
    return;
  }
  if (event.target instanceof HTMLFormElement && event.target.id === 'nutrition-form') {
    event.preventDefault();
    try {
      const form = event.target;
      const editorOrigin = nutritionEditorOrigin;
      nutritionEditorOrigin = undefined;
      const existing = state.editingId ? state.items.find((item) => item.id === state.editingId) : undefined;
      const catalogFood = editingCatalogFoodId
        ? state.foods.find((food) => food.id === editingCatalogFoodId)
        : undefined;
      if (editingCatalogFoodId && !catalogFood) throw new Error('The nutrition information for this food is no longer available.');
      const prior = existing?.nutrition ?? catalogFood?.nutrition ?? scannedNutrition;
      const nutrition = nutritionFromForm(form, prior);
      const persists = Boolean(catalogFood || existing);
      if (persists) setBusy('Saving…');
      if (catalogFood) {
        await repository.saveFood({ ...catalogFood, nutrition, updatedAt: new Date().toISOString() });
        scheduleSync();
        clearActiveFormDraft();
        resetScannedFoodData();
        await reload();
        showCatalogNutritionDetailDialog(catalogFood.id);
      } else if (existing) {
        await repository.applyNutrition(existing.id, nutrition, true);
        if (existing.barcode) {
          await repository.cacheNutritionCorrection(
            existing.barcode,
            nutrition,
            existing.name,
            existing.category
          );
        }
        scheduleSync();
        clearActiveFormDraft();
        resetScannedFoodData();
        await reload();
        if (editorOrigin === 'item') showItemDialog(existing.id);
        else showNutritionDetailDialog(existing.id);
      } else {
        scannedNutrition = nutrition;
        scannedServingsBasis = 'user';
        if (pendingItemDraft) {
          pendingItemDraft.servingsPerContainer = nutrition.servingsPerContainer?.toString() ?? '';
        }
        showItemDialog();
        pendingItemDraft = undefined;
      }
      if (persists) {
        state.notice = 'Nutrition has been saved.';
        syncAppNotice();
      }
    } catch (error) {
      showError(error);
    } finally {
      setBusy();
    }
    return;
  }
  if (event.target instanceof HTMLFormElement && event.target.id === 'food-form') {
    event.preventDefault();
    try {
      setBusy('Saving…');
      clearError();
      const editing = foodEditorState;
      if (!editing) throw new Error('The food editor is no longer available.');
      const food = state.foods.find((candidate) => candidate.id === editing.foodId);
      if (!food) throw new Error('This food no longer exists.');
      const form = event.target;
      const name = (form.querySelector('#food-name') as HTMLInputElement)?.value.trim() ?? '';
      const category = (form.querySelector('#food-category') as HTMLSelectElement)?.value ?? '';
      const validCategory = FOOD_CATEGORIES.find((candidate) => candidate === category);
      if (!name || name.length > 120) throw new Error('Enter a food name of 1–120 characters.');
      if (!validCategory || validCategory === 'Medicine') throw new Error('Choose a valid food category.');
      const nutrition = nutritionFromForm(form, food.nutrition);
      if (usdaEditDraft) {
        nutrition.source = 'usda';
        nutrition.sourceId = usdaEditDraft.sourceId;
        nutrition.dataType = usdaEditDraft.dataType;
        nutrition.fetchedAt = new Date().toISOString();
        nutrition.edited = [];
        if (usdaEditDraft.gramWeight !== undefined) {
          nutrition.serving = { ...nutrition.serving, gramWeight: usdaEditDraft.gramWeight };
        }
        usdaEditDraft = undefined;
      }
      const idKey = catalogFoodIdKey(food);
      const { deletedAt: _deletedAt, ...rest } = food;
      const updated: CatalogFood = { ...rest, ...(idKey ? { idKey } : {}), name, category: validCategory, nutrition, updatedAt: new Date().toISOString() };
      await repository.saveFood(updated);
      scheduleSync();
      clearActiveFormDraft();
      foodEditorState = undefined;
      await reload();
      state.notice = 'Food saved.';
      if (recipeNewFoodReturn && recipeEditorState) finishRecipeNewFood(updated);
      else showLogDialog();
      syncAppNotice();
    } catch (error) {
      showError(error);
    } finally {
      setBusy();
    }
    return;
  }
  if (!(event.target instanceof HTMLFormElement) || event.target.id !== 'item-form') return;
  event.preventDefault();
  try {
    setBusy('Saving…');
    clearError();
    const addToPantry = event.target.querySelector<HTMLInputElement>('#add-to-pantry');
    if (addToPantry && !addToPantry.checked) {
      const food = catalogFoodInput(event.target);
      await repository.saveFood(food);
      scheduleSync();
      clearActiveFormDraft();
      document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
      state.editingId = undefined;
      pendingItemDraft = undefined;
      resetScannedFoodData();
      state.notice = 'Food saved for nutrition tracking.';
      await reload();
      finishRecipeNewFood(food);
      return;
    }
    const input = formInput(event.target);
    if (input.barcode) {
      const barcodeDuplicate = await repository.findByBarcodeAndExpiration(
        input.barcode,
        input.expirationDate
      );
      if (barcodeDuplicate && barcodeDuplicate.id !== state.editingId) {
        const merge = window.confirm(
          `This barcode matches ${barcodeDuplicate.name} with the same expiration date. Merge quantities?`
        );
        if (merge) {
          const merged = await repository.update(barcodeDuplicate.id, {
            ...barcodeDuplicate,
            quantity: barcodeDuplicate.quantity + input.quantity,
            ...(input.nutrition ? { nutrition: input.nutrition } : {}),
            barcode: input.barcode
          });
          if (state.editingId) await repository.delete(state.editingId);
          scheduleSync();
          clearActiveFormDraft();
          document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
          state.editingId = undefined;
          pendingItemDraft = undefined;
          resetScannedFoodData();
          state.notice = 'The matching barcode quantities were merged.';
          await reload();
          finishRecipeNewFood(undefined, merged);
          return;
        }
      }
    }
    const savedItem = state.editingId ? await repository.update(state.editingId, input) : await repository.create(input);
    scheduleSync();
    clearActiveFormDraft();
    document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
    state.editingId = undefined;
    pendingItemDraft = undefined;
    resetScannedFoodData();
    state.notice = 'Your pantry has been updated.';
    await reload();
    finishRecipeNewFood(undefined, savedItem);
  } catch (error) {
    if (error instanceof DuplicateNaturalKeyError) {
      const merge = window.confirm(`This matches ${error.existing.name} already in your pantry. Merge quantities and keep the existing item?`);
      if (merge) {
        const input = formInput(event.target);
        const merged = await repository.update(error.existing.id, {
          ...input,
          quantity: input.quantity + error.existing.quantity
        });
        if (state.editingId && state.editingId !== error.existing.id) await repository.delete(state.editingId);
        scheduleSync();
        clearActiveFormDraft();
        document.querySelector<HTMLDialogElement>('#item-dialog')?.close();
        state.editingId = undefined;
        pendingItemDraft = undefined;
        resetScannedFoodData();
        await reload();
        finishRecipeNewFood(undefined, merged);
        return;
      }
      return;
    }
    showError(error);
  } finally {
    setBusy();
  }
});

document.addEventListener('change', async (event) => {
  persistActiveFormDraft();
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  if (target instanceof HTMLSelectElement && target.id === 'history-range') {
    if (target.value === '7' || target.value === '30') {
      state.historyDays = Number(target.value) as 7 | 30;
      render();
    } else if (target.value === '') {
      state.historyDays = undefined;
      render();
    }
    return;
  }
  if (target instanceof HTMLSelectElement && target.id === 'history-trend-key') {
    if (NUTRIENT_REGISTRY.some((entry) => entry.key === target.value)) {
      state.trendKey = target.value as NutrientKey;
      render();
    }
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'nutrition-date') {
    if (isValidIsoDate(target.value) && target.value <= today()) { state.nutritionDate = target.value; render(); }
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'expiring-filter') {
    state.expiringOnly = target.checked;
    render();
  } else if (target instanceof HTMLInputElement && target.id === 'expired-filter') {
    state.expiredOnly = target.checked;
    render();
  } else if (target instanceof HTMLInputElement && target.id === 'missing-nutrition-filter') {
    state.missingNutrition = target.checked;
    render();
  } else if (target.id === 'category-filter') {
    state.category = target.value;
    render();
  } else if (target.id === 'nutrition-metric') {
    if (target.value === 'calories' || target.value === 'protein'
      || target.value === 'carbs' || target.value === 'fat') {
      state.nutritionMetric = target.value;
      render();
    }
  } else if (target.id === 'sort-items') {
    state.sort = target.value;
    state.items.sort((first, second) => {
      if (target.value === 'name') return first.name.localeCompare(second.name);
      if (target.value === 'category') return first.category.localeCompare(second.category);
      return first.expirationDate.localeCompare(second.expirationDate);
    });
    render();
  } else if (target instanceof HTMLSelectElement && target.id === 'recipe-cuisine-filter') {
    recipeFilters.cuisine = CUISINES.includes(target.value as Cuisine) || target.value === 'all'
      ? target.value as RecipeCuisineFilter
      : 'all';
    render();
  } else if (target instanceof HTMLSelectElement && target.id === 'recipe-type-filter') {
    recipeFilters.type = target.value === 'all' || target.value === 'not-set' || RECIPE_TYPES.includes(target.value as RecipeType)
      ? target.value as RecipeTypeFilter
      : 'all';
    render();
  } else if (target instanceof HTMLSelectElement && target.id === 'recipe-sort') {
    recipeFilters.sort = (['az', 'za', 'newest', 'oldest'] as const).includes(target.value as RecipeSortKey)
      ? target.value as RecipeSortKey
      : 'az';
    render();
  } else if (target instanceof HTMLSelectElement && target.id === 'plan-cuisine' && planFlow) {
    planFlow.cuisine = CUISINES.includes(target.value as Cuisine) || target.value === 'all'
      ? target.value as RecipeCuisineFilter
      : 'all';
    const body = document.querySelector('#plan-picker-body');
    if (body) body.innerHTML = planPickerListHtml(planFlow);
  }
});

csvInput.addEventListener('change', async () => {
  const file = csvInput.files?.[0];
  if (!file) return;
  try {
    setBusy('Importing…');
    await importCsv(file);
    scheduleSync();
  } catch (error) {
    showError(error);
  } finally {
    setBusy();
    csvInput.value = '';
  }
});

nutritionImportInput.addEventListener('change', async () => {
  const file = nutritionImportInput.files?.[0];
  if (!file) return;
  try { setBusy('Importing…'); await importNutrition(file); scheduleSync(); } catch (error) { showError(error); } finally { setBusy(); nutritionImportInput.value = ''; }
});

document.addEventListener('input', (event) => {
  persistActiveFormDraft();
  const target = event.target;
  if (target instanceof HTMLInputElement && target.id === 'search') {
    state.search = target.value;
    const cursor = target.selectionStart;
    render();
    const search = document.querySelector<HTMLInputElement>('#search');
    search?.focus();
    if (cursor !== null) search?.setSelectionRange(cursor, cursor);
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'log-food-search') {
    refreshLogFoods(target.value, false);
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'log-recipe-search') {
    const body = document.querySelector('#log-dialog-body');
    if (body) body.innerHTML = renderLogRecipesBody(target.value);
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'recipe-search') {
    recipeFilters.search = target.value;
    const cursor = target.selectionStart;
    render();
    const search = document.querySelector<HTMLInputElement>('#recipe-search');
    search?.focus();
    if (cursor !== null) search?.setSelectionRange(cursor, cursor);
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'plan-search' && planFlow) {
    planFlow.search = target.value;
    const cursor = target.selectionStart;
    const body = document.querySelector('#plan-picker-body');
    if (body) body.innerHTML = planPickerListHtml(planFlow);
    const search = document.querySelector<HTMLInputElement>('#plan-search');
    search?.focus();
    if (cursor !== null) search?.setSelectionRange(cursor, cursor);
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'plan-note' && planFlow) {
    planFlow.note = target.value;
    return;
  }
  if (target instanceof HTMLTextAreaElement && target.id === 'recipe-instructions') {
    if (recipeEditorState) recipeEditorState.instructions = target.value;
    updateRecipeInstructionsMeta();
    return;
  }
  if (target instanceof HTMLInputElement && target.name?.startsWith('target-') && target.closest('#goals-form')) {
    const select = target.closest('.nutrition-mode-row')?.querySelector<HTMLSelectElement>('select[name^="mode-"]');
    if (select) {
      const key = target.name.slice('target-'.length) as NutrientKey;
      if (target.value.trim() === '') {
        if (select.value === 'target' || select.value === 'limit') select.value = 'off';
      } else if (select.value === 'off' || select.value === 'monitor') {
        const fallback = nutrientClass[key];
        select.value = fallback === 'target' || fallback === 'limit' ? fallback : 'target';
      }
    }
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'recipe-ingredient-search') {
    const results = document.querySelector('#recipe-ingredient-results');
    if (results) results.innerHTML = renderIngredientPickerResults(target.value);
    return;
  }
  if (target instanceof HTMLInputElement && recipeEditorState) {
    if (target.id === 'recipe-name') {
      recipeEditorState.name = target.value;
    } else if (target.id === 'recipe-servings') {
      recipeEditorState.servings = target.value;
      const preview = document.querySelector('#recipe-live-preview');
      if (preview) preview.innerHTML = recipePreviewHtml();
    } else if (target.dataset.ingredientIndex !== undefined) {
      const index = Number(target.dataset.ingredientIndex);
      const ingredient = recipeEditorState.ingredients[index];
      if (ingredient) {
        ingredient.servings = Number(target.value);
        const preview = document.querySelector('#recipe-live-preview');
        if (preview) preview.innerHTML = recipePreviewHtml();
      }
    }
  }
});

window.addEventListener('online', () => void syncWhenConfigured());
window.addEventListener('focus', () => void syncWhenConfigured());
window.addEventListener('pagehide', persistActiveFormDraft);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persistActiveFormDraft();
  else void syncWhenConfigured();
});

let syncTimer: number | undefined;
const warnedNutritionSkips = new Set<string>();
async function syncWhenConfigured(): Promise<void> {
  if (!navigator.onLine || !localStorage.getItem(settingKeys.endpoint) || !localStorage.getItem(settingKeys.secret)) return;
  try {
    const resolvedPending = await resolvePendingNutrition(
      await repository.list(true),
      repository,
      localStorage.getItem(settingKeys.lookupEndpoint),
      localStorage.getItem(settingKeys.secret)
    );
    if (resolvedPending > 0) {
      await reload();
      scheduleSync();
    }
    await syncNow();
  } catch (error) {
    state.syncing = false;
    state.syncStatus = 'Sync issue';
    if (state.tab === 'settings') showError(error);
    else render();
  }
}

async function exportNutrition(): Promise<void> {
  const [profiles, foods, recipes, entries, planEntries] = await Promise.all([
    repository.listProfiles(true),
    repository.listAllFoods(),
    repository.listAllRecipes(),
    repository.listAllLogEntries(),
    repository.listPlanEntries(true)
  ]);
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    profiles: profiles.filter((record) => !record.deletedAt),
    foods,
    recipes: recipes.filter((record) => !record.deletedAt),
    logEntries: entries.filter((record) => !record.deletedAt),
    planEntries: planEntries.filter((record) => !record.deletedAt)
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `pantry-nutrition-${today()}.json`; link.click(); URL.revokeObjectURL(url);
  flash('Your nutrition backup is ready.');
}

async function importNutrition(file: File): Promise<void> {
  let parsed: unknown; try { parsed = JSON.parse(await file.text()); } catch { throw new Error('The selected file is not valid JSON.'); }
  if (!parsed || typeof parsed !== 'object') throw new Error('The backup must be an object.');
  const backup = parsed as { version?: unknown; profiles?: Profile[]; foods?: CatalogFood[]; recipes?: Recipe[]; logEntries?: LogEntry[]; planEntries?: PlanEntry[] };
  if (backup.version !== 1 || !Array.isArray(backup.profiles) || !Array.isArray(backup.foods) || !Array.isArray(backup.logEntries) || (backup.recipes !== undefined && !Array.isArray(backup.recipes)) || (backup.planEntries !== undefined && !Array.isArray(backup.planEntries))) {
    throw new Error('This is not a valid nutrition backup.');
  }
  const incomingRecipes = backup.recipes ?? [];
  const incomingPlanEntries = backup.planEntries ?? [];
  const validation = nutritionSyncRequestError({
    cursors: {},
    changes: { profiles: backup.profiles, foods: backup.foods, logs: backup.logEntries, recipes: incomingRecipes, planEntries: incomingPlanEntries },
    pullLogsFor: []
  });
  if (validation) throw new Error(`Backup rejected: ${validation}`);
  const [localProfiles, localFoods, localRecipes, localLogs, localPlanEntries] = await Promise.all([
    repository.listProfiles(true),
    repository.listAllFoods(),
    repository.listAllRecipes(),
    repository.listAllLogEntries(),
    repository.listPlanEntries(true)
  ]);
  const newer = <T extends { id: string; updatedAt: string }>(incoming: T, existing: readonly T[]) => !existing.find((record) => record.id === incoming.id) || incoming.updatedAt > existing.find((record) => record.id === incoming.id)!.updatedAt;
  for (const profile of backup.profiles) if (newer(profile, localProfiles)) await repository.saveProfile(profile);
  await repository.saveFoods(backup.foods.filter((food) => newer(food, localFoods)));
  await repository.saveRecipes(incomingRecipes.filter((recipe) => newer(recipe, localRecipes)));
  for (const entry of backup.logEntries) if (newer(entry, localLogs)) await repository.saveLogEntry(entry);
  const newerPlan = incomingPlanEntries.filter((entry) => newer(entry, localPlanEntries));
  if (newerPlan.length) await repository.savePlanEntries(newerPlan);
  await reload(); state.notice = 'Nutrition backup imported. Changes will sync when configured.'; render();
}

async function syncNutrition(endpoint: URL, secret: string, skipped: string[] = []): Promise<void> {
  const [profiles, foods, recipes, logs, planEntries] = await Promise.all([
    repository.pendingProfiles(),
    repository.pendingFoods(),
    repository.pendingRecipes(),
    repository.pendingLogEntries(),
    repository.pendingPlanEntries()
  ]);
  const activeProfileId = state.profile?.id;
  const profileCursor = localStorage.getItem('food-expiry.nutrition-cursor.profiles') ?? undefined;
  const foodCursor = localStorage.getItem('food-expiry.nutrition-cursor.foods') ?? undefined;
  const recipeCursor = localStorage.getItem('food-expiry.nutrition-cursor.recipes') ?? undefined;
  const planCursor = localStorage.getItem('food-expiry.nutrition-cursor.planEntries') ?? undefined;
  const logCursor = activeProfileId ? localStorage.getItem(`food-expiry.nutrition-cursor.logs.${activeProfileId}`) ?? undefined : undefined;
  const purgeProfileIds = JSON.parse(localStorage.getItem('food-expiry.nutrition-purges') ?? '[]') as string[];
  const syncable = <T>(type: 'profiles' | 'foods' | 'recipes' | 'logs' | 'planEntries', records: T[]): T[] =>
    records.filter((record) => {
      const invalid = nutritionSyncRequestError({
        cursors: {},
        changes: { profiles: [], foods: [], recipes: [], logs: [], [type]: [record] },
        pullLogsFor: []
      });
      if (!invalid) return true;
      const candidate = record as { name?: unknown; foodName?: unknown; note?: unknown };
      const label = typeof candidate.name === 'string' ? candidate.name : typeof candidate.foodName === 'string' ? candidate.foodName : typeof candidate.note === 'string' ? candidate.note : 'unnamed record';
      const entry = `${type === 'planEntries' ? 'plan entry' : type.slice(0, -1)} "${label}"`;
      if (!skipped.includes(entry)) skipped.push(entry);
      console.warn(`Skipping ${type} record that failed sync validation: ${invalid}`, record);
      return false;
    });
  const changes = {
    profiles: syncable('profiles', profiles.map(({ syncPending: _pending, ...record }) => record)).slice(0, 100),
    foods: syncable('foods', foods.map(({ syncPending: _pending, ...record }) => record)).slice(0, 100),
    recipes: syncable('recipes', recipes.map(({ syncPending: _pending, ...record }) => record)).slice(0, 100),
    logs: syncable('logs', logs.map(({ syncPending: _pending, ...record }) => record)).slice(0, 100),
    planEntries: syncable('planEntries', planEntries.map(({ syncPending: _pending, ...record }) => record)).slice(0, 100)
  };
  const request = {
    cursors: {
      ...(profileCursor ? { profiles: profileCursor } : {}),
      ...(foodCursor ? { foods: foodCursor } : {}),
      ...(recipeCursor ? { recipes: recipeCursor } : {}),
      ...(planCursor ? { planEntries: planCursor } : {}),
      ...(activeProfileId && logCursor ? { logs: { [activeProfileId]: logCursor } } : {})
    },
    changes,
    pullLogsFor: activeProfileId ? [activeProfileId] : [],
    ...(purgeProfileIds.length ? { purgeProfileIds } : {})
  };
  const invalid = nutritionSyncRequestError(request); if (invalid) throw new Error(`Cannot sync nutrition data: ${invalid}`);
  const response = await fetch(`${endpoint.toString().replace(/\/+$/, '')}/nutrition-sync`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': secret }, body: JSON.stringify(request) });
  if (!response.ok) throw new Error(`Nutrition sync failed (${response.status}).`);
  const result = await response.json() as {
    changes: { profiles: Profile[]; foods: CatalogFood[]; recipes?: Recipe[]; logs: LogEntry[]; planEntries?: PlanEntry[] };
    cursors: { profiles: string; foods: string; recipes?: string; planEntries?: string; logs: Record<string, string> };
    purges?: Record<string, boolean>;
    hasMore?: { profiles: boolean; foods: boolean; recipes?: boolean; planEntries?: boolean; logs: Record<string, boolean> };
  };
  const appliedFoods: CatalogFood[] = [];
  const appliedRecipes: Recipe[] = [];
  for (const profile of result.changes.profiles) await repository.applyRemoteProfile(profile);
  for (const food of result.changes.foods) {
    const applied = await repository.applyRemoteFood(food);
    if (applied) appliedFoods.push(applied);
  }
  for (const recipe of result.changes.recipes ?? []) {
    const applied = await repository.applyRemoteRecipe(recipe);
    if (applied) appliedRecipes.push(applied);
  }
  for (const planEntry of result.changes.planEntries ?? []) await repository.applyRemotePlanEntry(planEntry);
  for (const log of result.changes.logs) await repository.applyRemoteLogEntry(log);
  if (appliedFoods.length || appliedRecipes.length) await repository.refreshLogEntriesForChanges(appliedFoods, appliedRecipes);
  localStorage.setItem('food-expiry.nutrition-cursor.profiles', result.cursors.profiles);
  localStorage.setItem('food-expiry.nutrition-cursor.foods', result.cursors.foods);
  if (result.cursors.recipes) localStorage.setItem('food-expiry.nutrition-cursor.recipes', result.cursors.recipes);
  if (result.cursors.planEntries) localStorage.setItem('food-expiry.nutrition-cursor.planEntries', result.cursors.planEntries);
  for (const [profileId, cursor] of Object.entries(result.cursors.logs)) localStorage.setItem(`food-expiry.nutrition-cursor.logs.${profileId}`, cursor);
  if (result.purges) localStorage.setItem('food-expiry.nutrition-purges', JSON.stringify(purgeProfileIds.filter((id) => !result.purges?.[id])));
  const hasMore = result.hasMore?.profiles || result.hasMore?.foods || result.hasMore?.recipes || result.hasMore?.planEntries || Object.values(result.hasMore?.logs ?? {}).some(Boolean);
  if (hasMore) {
    await syncNutrition(endpoint, secret, skipped);
  } else if (skipped.length) {
    state.syncStatus = 'Up to date (some items skipped)';
    const fresh = skipped.filter((entry) => !warnedNutritionSkips.has(entry));
    fresh.forEach((entry) => warnedNutritionSkips.add(entry));
    if (fresh.length) {
      flash(`${fresh.length} item${fresh.length === 1 ? '' : 's'} could not sync and ${fresh.length === 1 ? 'remains' : 'remain'} on this device only: ${fresh.join(', ')}.`);
    }
  }
}

function scheduleSync(): void {
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => void syncWhenConfigured(), 1500);
}

async function registerServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  workerRegistration = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
    scope: import.meta.env.BASE_URL
  });
  const registration = workerRegistration;
  const showWaitingUpdate = () => {
    if (!registration.waiting || !navigator.serviceWorker.controller) return;
    state.updateAvailable = true;
    render();
  };
  showWaitingUpdate();
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing;
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed') showWaitingUpdate();
    });
  });
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloadAfterUpdate) return;
    reloadAfterUpdate = false;
    window.location.reload();
  });
}

async function start(): Promise<void> {
  try {
    await reload();
    render();
    await syncWhenConfigured();
    await registerServiceWorker();
    if (navigator.storage?.persist) {
      try {
        state.persistStatus = await navigator.storage.persist()
          ? 'Persistent storage is enabled.'
          : 'The browser may still clear local data. Install this app to your home screen and keep a CSV backup.';
      } catch (error) {
        state.persistStatus = `Could not request persistent storage: ${error instanceof Error ? error.message : 'unknown error'}`;
      }
    } else {
      state.persistStatus = 'Persistent storage is not supported by this browser.';
    }
    if (!localStorage.getItem(settingKeys.lastSync)) {
      const help = document.createElement('p');
      help.className = 'first-run-note';
      help.textContent = 'Tip: export a CSV backup or connect sync in Settings to protect your pantry.';
      app?.querySelector('.page-heading')?.after(help);
    }
  } catch (error) {
    showError(error);
  }
}

void start();
