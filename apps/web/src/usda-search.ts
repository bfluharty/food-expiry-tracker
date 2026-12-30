import type { CatalogFood, FoodCategory, NutrientKey } from '@food-expiry/core';
import type { UsdaPortion } from '@food-expiry/core';
import { escapeNutrition } from './nutrition-ui.js';

export interface UsdaSearchHit {
  fdcId: number;
  description: string;
  dataType: string;
  category?: string;
}

export interface UsdaFoodDetails {
  fdcId: number;
  name: string;
  dataType: 'Foundation' | 'SR Legacy';
  categoryHint: FoodCategory;
  foodCategory?: string;
  per100g: Partial<Record<NutrientKey, number>>;
  portions: UsdaPortion[];
  warnings: string[];
}

export type UsdaErrorKind = 'rate_limited' | 'upstream' | 'timeout' | 'not_found' | 'http' | 'invalid';

export class UsdaRequestError extends Error {
  constructor(readonly kind: UsdaErrorKind, message?: string) {
    super(message ?? kind);
    this.name = 'UsdaRequestError';
  }
}

interface UsdaApiFood {
  fdcId: number;
  name: string;
  dataType: 'Foundation' | 'SR Legacy';
  categoryHint: FoodCategory;
  per100g: Partial<Record<NutrientKey, number>>;
  portions: UsdaPortion[];
  warnings: string[];
}

function endpointUrl(endpoint: string, path: string): string {
  return `${endpoint.replace(/\/+$/, '')}${path}`;
}

async function usdaPost<T>(
  endpoint: string,
  secret: string,
  path: string,
  body: unknown,
  fetchImpl: typeof fetch,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetchImpl(endpointUrl(endpoint, path), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': secret },
    body: JSON.stringify(body),
    signal
  });
  const parsed = await response.json().catch(() => undefined) as
    | ({ status?: string; reason?: string } & Record<string, unknown>)
    | undefined;
  if (!response.ok || parsed?.status === 'error') {
    const reason = parsed?.reason;
    if (reason === 'rate_limited' || reason === 'timeout' || reason === 'upstream' || reason === 'not_found') {
      throw new UsdaRequestError(reason);
    }
    throw new UsdaRequestError(response.status === 429 ? 'rate_limited' : 'http', `Request failed with ${response.status}.`);
  }
  if (!parsed || typeof parsed !== 'object') throw new UsdaRequestError('invalid', 'USDA returned an unreadable response.');
  return parsed as T;
}

export interface UsdaSearchPage {
  page: number;
  total: number;
  hasMore: boolean;
  results: UsdaSearchHit[];
}

export async function usdaSearchFoods(
  endpoint: string,
  secret: string,
  query: string,
  page: number,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<UsdaSearchPage> {
  const body = await usdaPost<UsdaSearchPage>(endpoint, secret, '/usda/search', { query, page }, fetchImpl, signal);
  return {
    page: body.page,
    total: body.total,
    hasMore: body.hasMore,
    results: Array.isArray(body.results) ? body.results : []
  };
}

export async function usdaFoodDetails(
  endpoint: string,
  secret: string,
  fdcId: number,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<UsdaFoodDetails> {
  const body = await usdaPost<{ status: string; food?: UsdaApiFood }>(
    endpoint, secret, '/usda/food', { fdcId }, fetchImpl, signal);
  if (body.status !== 'found' || !body.food) throw new UsdaRequestError('not_found');
  return body.food;
}

export function usdaErrorMessage(error: unknown): string {
  if (error instanceof UsdaRequestError) {
    switch (error.kind) {
      case 'rate_limited': return 'USDA search is busy. Try again in a few minutes.';
      case 'timeout': return 'USDA took too long to respond. Try again.';
      case 'not_found': return 'USDA has no nutrient data for this food.';
      case 'invalid': return 'USDA returned an unreadable response.';
      default: return 'USDA search failed. Try again.';
    }
  }
  if (error instanceof TypeError) return 'Search needs an internet connection.';
  return error instanceof Error ? error.message : 'USDA search failed. Try again.';
}

export interface UsdaSearchOptions {
  endpoint: string;
  secret: string;
  mode: 'add' | 'edit';
  /** Return false to abort loading details for a result (e.g. overwrite confirmation declined). */
  beforeDetails?: () => boolean;
  /** Add mode only: locate an existing catalog food for the same USDA record. */
  findDuplicate?: (fdcId: number) => CatalogFood | undefined;
  onOpenExisting?: (food: CatalogFood) => void;
  onSelect: (food: UsdaFoodDetails, portion: UsdaPortion) => void;
  onClose?: () => void;
}

type ModalStep = 'search' | 'loading' | 'portions' | 'duplicate';

const HUNDRED_GRAM_PORTION: UsdaPortion = { text: '100 g', gramWeight: 100, amount: 1 };

// Session-only caches: search pages per query+page and food details per fdcId.
const sessionSearchCache = new Map<string, UsdaSearchPage>();
const sessionDetailsCache = new Map<number, Promise<UsdaFoodDetails>>();

export function openUsdaSearchDialog(options: UsdaSearchOptions): { close: () => void } {
  const dialog = ensureDialog();
  let closed = false;
  let step: ModalStep = 'search';
  let query = '';
  let page = 1;
  let total = 0;
  let hasMore = false;
  let results: UsdaSearchHit[] = [];
  let searching = false;
  let loadingMore = false;
  let message: { kind: 'hint' | 'error' | 'offline' | 'unconfigured'; text: string } | undefined;
  let selected: UsdaFoodDetails | undefined;
  let selectedPortion: UsdaPortion = HUNDRED_GRAM_PORTION;
  let portionIndex = 0;
  let duplicateFood: CatalogFood | undefined;
  let requestSeq = 0;
  let detailsAbort: AbortController | undefined;
  let lastAttemptedPage = 1;
  let lastAttemptedAppend = false;

  const online = () => typeof navigator === 'undefined' || navigator.onLine;

  function render(): void {
    if (closed) return;
    dialog.innerHTML = modalHtml();
    bindEvents();
    const input = dialog.querySelector<HTMLInputElement>('#usda-search-input');
    if (step === 'search' && !results.length && !message) input?.focus();
  }

  function modalHtml(): string {
    const heading = `<div class="dialog-heading"><div><p class="eyebrow">USDA FOODDATA CENTRAL</p><h2>Search USDA</h2></div><button type="button" class="close-button" data-usda="close" aria-label="Close">×</button></div>`;
    if (step === 'portions' && selected) return heading + portionsHtml();
    if (step === 'duplicate' && selected && duplicateFood) return heading + duplicateHtml();
    if (step === 'loading') {
      return heading + `<div class="usda-loading"><p class="settings-copy">Loading nutrient data…</p></div>`;
    }
    return heading + searchHtml();
  }

  function searchHtml(): string {
    const canSearch = query.trim().length >= 2 && query.trim().length <= 100;
    const rows = results.map((hit) => `
      <div class="usda-result">
        <button type="button" class="usda-result-main" data-usda="select" data-fdc="${hit.fdcId}" ${searching || loadingMore ? 'disabled' : ''}>
          <strong>${escapeNutrition(hit.description)}</strong>
          <small>${escapeNutrition(hit.category ?? '')}</small>
        </button>
        <span class="usda-result-side"><span class="usda-badge ${hit.dataType === 'Foundation' ? 'foundation' : ''}">${escapeNutrition(hit.dataType)}</span>
        <a class="usda-link" href="https://fdc.nal.usda.gov/food-details/${hit.fdcId}/nutrients" target="_blank" rel="noopener noreferrer">View on USDA ↗</a></span>
      </div>`).join('');
    const stateHtml = searching
      ? '<p class="empty-note">Searching USDA…</p>'
      : message
        ? `<p class="empty-note usda-message ${message.kind === 'error' ? 'usda-error' : ''}">${escapeNutrition(message.text)}${message.kind === 'error' ? ' <button type="button" class="text-button" data-usda="retry">Retry</button>' : ''}</p>`
        : results.length
          ? ''
          : '<p class="empty-note">Search Foundation and SR Legacy foods by name, for example "banana" or "gold potato".</p>';
    return `
      <form id="usda-search-form" class="usda-search-form">
        <label class="field-label" for="usda-search-input">Food name</label>
        <div class="usda-search-row">
          <input id="usda-search-input" class="text-field" type="search" maxlength="100" value="${escapeNutrition(query)}" placeholder="e.g. banana, gold potato, olive oil" autocomplete="off" />
          <button type="submit" class="button primary" ${canSearch && !searching ? '' : 'disabled'}>Search</button>
        </div>
        ${query.trim().length === 1 ? '<p class="empty-note">Type at least 2 characters.</p>' : ''}
      </form>
      <div class="usda-results" aria-live="polite">${rows}${stateHtml}</div>
      ${hasMore ? `<button type="button" class="button secondary usda-more" data-usda="more" ${loadingMore || searching ? 'disabled' : ''}>${loadingMore ? 'Loading…' : 'Load more'}</button>` : ''}`;
  }

  function portionsHtml(): string {
    const portions = [HUNDRED_GRAM_PORTION, ...selected!.portions];
    const rows = portions.map((portion, index) => `
      <label class="usda-portion">
        <input type="radio" name="usda-portion" value="${index}" ${index === portionIndex ? 'checked' : ''} />
        <span>${escapeNutrition(portion.text)}</span>
      </label>`).join('');
    return `
      <p class="settings-copy"><strong>${escapeNutrition(selected!.name)}</strong></p>
      <p class="settings-copy">Choose the serving size. Nutrients are scaled to this portion.</p>
      <div class="usda-portions" role="radiogroup">${rows}</div>
      <div class="dialog-actions">
        <button type="button" class="button secondary" data-usda="back">Back</button>
        <button type="button" class="button primary" data-usda="use">Use this food</button>
      </div>`;
  }

  function duplicateHtml(): string {
    return `
      <p class="settings-copy">Already in your foods: <strong>${escapeNutrition(duplicateFood!.name)}</strong></p>
      <p class="settings-copy">A food from this USDA record already exists in your catalog.</p>
      <div class="dialog-actions">
        <button type="button" class="button secondary" data-usda="cancel">Cancel</button>
        <button type="button" class="button secondary" data-usda="open-existing">Open existing</button>
      </div>`;
  }

  function bindEvents(): void {
    dialog.querySelector('#usda-search-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      query = dialog.querySelector<HTMLInputElement>('#usda-search-input')?.value ?? '';
      void runSearch(1);
    });
    dialog.querySelector<HTMLInputElement>('#usda-search-input')?.addEventListener('input', (event) => {
      query = (event.target as HTMLInputElement).value;
      const submit = dialog.querySelector<HTMLButtonElement>('#usda-search-form button[type="submit"]');
      if (submit) {
        const length = query.trim().length;
        submit.disabled = searching || length < 2 || length > 100;
      }
    });
    dialog.querySelectorAll<HTMLElement>('[data-usda]').forEach((element) => {
      element.addEventListener('click', onControl);
    });
    dialog.querySelectorAll<HTMLInputElement>('input[name="usda-portion"]').forEach((input) => {
      input.addEventListener('change', () => {
        portionIndex = Number(input.value);
        selectedPortion = [HUNDRED_GRAM_PORTION, ...selected!.portions][portionIndex] ?? HUNDRED_GRAM_PORTION;
      });
    });
  }

  async function onControl(event: Event): Promise<void> {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-usda]');
    const action = element?.dataset.usda;
    if (!action) return;
    if (action === 'usda-link') {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    if (action === 'close' || action === 'cancel') {
      close();
      return;
    }
    if (action === 'retry') {
      void runSearch(lastAttemptedPage || 1, lastAttemptedAppend);
      return;
    }
    if (action === 'more') {
      void runSearch(page + 1, true);
      return;
    }
    if (action === 'select') {
      const fdcId = Number(element.dataset.fdc);
      const hit = results.find((candidate) => candidate.fdcId === fdcId);
      if (!hit || searching || loadingMore) return;
      if (options.beforeDetails && !options.beforeDetails()) return;
      await loadDetails(fdcId);
      return;
    }
    if (action === 'back') {
      step = 'search';
      selected = undefined;
      render();
      return;
    }
    if (action === 'use') {
      if (!selected) return;
      if (options.mode === 'add' && options.findDuplicate) {
        const existing = options.findDuplicate(selected.fdcId);
        if (existing) {
          duplicateFood = existing;
          step = 'duplicate';
          render();
          return;
        }
      }
      options.onSelect(selected, selectedPortion);
      close();
      return;
    }
    if (action === 'open-existing' && duplicateFood) {
      const food = duplicateFood;
      close();
      options.onOpenExisting?.(food);
    }
  }

  async function runSearch(targetPage: number, append = false): Promise<void> {
    query = dialog.querySelector<HTMLInputElement>('#usda-search-input')?.value ?? query;
    const trimmed = query.trim();
    lastAttemptedPage = targetPage;
    lastAttemptedAppend = append;
    if (trimmed.length < 2 || trimmed.length > 100 || !options.endpoint || !options.secret) return;
    if (!online()) {
      message = { kind: 'offline', text: 'Search needs an internet connection.' };
      render();
      return;
    }
    const seq = ++requestSeq;
    const cacheKey = `${targetPage}:${trimmed.toLowerCase()}`;
    if (!append) {
      searching = true;
      message = undefined;
      render();
    } else {
      loadingMore = true;
      render();
    }
    try {
      let pageResult = sessionSearchCache.get(cacheKey);
      if (!pageResult) {
        pageResult = await usdaSearchFoods(options.endpoint, options.secret, trimmed, targetPage, fetch, undefined);
        sessionSearchCache.set(cacheKey, pageResult);
      }
      if (closed || seq !== requestSeq) return;
      if (append) {
        results = [...results, ...pageResult.results];
      } else {
        results = pageResult.results;
        page = pageResult.page;
        total = pageResult.total;
      }
      hasMore = pageResult.hasMore;
      page = pageResult.page;
      total = pageResult.total;
    } catch (error) {
      if (closed || seq !== requestSeq) return;
      if (append) {
        message = { kind: 'error', text: usdaErrorMessage(error) };
      } else {
        results = [];
        hasMore = false;
        message = { kind: 'error', text: usdaErrorMessage(error) };
      }
    } finally {
      if (!closed && seq === requestSeq) {
        searching = false;
        loadingMore = false;
        render();
      }
    }
  }

  async function loadDetails(fdcId: number): Promise<void> {
    step = 'loading';
    render();
    detailsAbort?.abort();
    const controller = new AbortController();
    detailsAbort = controller;
    try {
      let pending = sessionDetailsCache.get(fdcId);
      if (!pending) {
        pending = usdaFoodDetails(options.endpoint, options.secret, fdcId, fetch, controller.signal);
        sessionDetailsCache.set(fdcId, pending);
      }
      const food = await pending;
      if (closed || controller.signal.aborted) return;
      selected = food;
      selectedPortion = HUNDRED_GRAM_PORTION;
      portionIndex = 0;
      step = 'portions';
      render();
    } catch (error) {
      if (closed || controller.signal.aborted) return;
      sessionDetailsCache.delete(fdcId);
      step = 'search';
      message = { kind: 'error', text: usdaErrorMessage(error) };
      render();
    }
  }

  let notifiedClose = false;
  const notifyClosed = () => {
    if (notifiedClose) return;
    notifiedClose = true;
    options.onClose?.();
  };

  function close(): void {
    if (closed) return;
    closed = true;
    requestSeq += 1;
    detailsAbort?.abort();
    notifyClosed();
    if (dialog.open) dialog.close();
  }

  dialog.oncancel = (event) => {
    event.preventDefault();
    close();
  };
  dialog.onclose = () => {
    closed = true;
    requestSeq += 1;
    detailsAbort?.abort();
    notifyClosed();
  };

  if (!options.endpoint || !options.secret) {
    message = { kind: 'unconfigured', text: 'Set the lookup endpoint in Settings.' };
  }
  if (!dialog.open) dialog.showModal();
  render();
  return { close };
}

let usdaDialog: HTMLDialogElement | undefined;

function ensureDialog(): HTMLDialogElement {
  usdaDialog ??= (() => {
    const existing = document.getElementById('usda-dialog') as HTMLDialogElement | null;
    if (existing) return existing;
    const created = document.createElement('dialog');
    created.id = 'usda-dialog';
    created.className = 'usda-dialog';
    document.body.appendChild(created);
    return created;
  })();
  return usdaDialog;
}
