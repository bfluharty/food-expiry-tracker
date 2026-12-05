import {
  FOOD_CATEGORIES,
  NUTRIENT_REGISTRY,
  formatNutrientValue,
  nutritionState,
  pantryTotals,
  totalsFor,
  type FoodItem,
  type CatalogFood,
  type NutrientKey,
  type NutritionData
} from '@food-expiry/core';

export function escapeNutrition(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character] ?? character);
}

export function nutritionIndicator(item: FoodItem): string {
  const state = nutritionState(item);
  if (state === 'incomplete') return '<button class="nutrition-indicator incomplete" data-action="nutrition-detail" data-id="' + escapeNutrition(item.id) + '" title="Missing servings">Incomplete nutrition</button>';
  if (state === 'pending') return '<button class="nutrition-indicator pending" data-action="nutrition-detail" data-id="' + escapeNutrition(item.id) + '" title="Nutrition lookup pending">Pending nutrition</button>';
  return '';
}

export function nutritionCardHtml(items: FoodItem[]): string {
  const result = pantryTotals(items);
  const protein = result.totals.protein ?? 0;
  const carbs = result.totals.totalCarbs ?? 0;
  const fat = result.totals.totalFat ?? 0;
  const nonzero = NUTRIENT_REGISTRY
    .map((entry) => ({ entry, value: result.totals[entry.key] }))
    .filter((row) => typeof row.value === 'number' && row.value > 0);
  return `
    <section class="card nutrition-card">
      <div class="section-title">
        <div><p class="eyebrow">PANTRY NUTRITION</p><h2>Inventory macros</h2></div>
      </div>
      <div class="nutrition-macro-grid">
        <div><strong>${formatNutrientValue('protein', protein)} g</strong><span>Protein</span></div>
        <div><strong>${formatNutrientValue('totalCarbs', carbs)} g</strong><span>Carbohydrates</span></div>
        <div><strong>${formatNutrientValue('totalFat', fat)} g</strong><span>Fat</span></div>
      </div>
      ${nonzero.length ? `<details class="all-nutrients"><summary>All nutrients</summary><div class="nutrient-list">${nonzero.map(({ entry, value }) =>
        `<div><span>${escapeNutrition(entry.label)}</span><strong>${formatNutrientValue(entry.key, value!)} ${entry.unit}</strong></div>`
      ).join('')}</div></details>` : ''}
    </section>`;
}

export function nutritionDetailHtml(item: FoodItem | CatalogFood, closeAction = 'close-dialog'): string {
  const nutrition = item.nutrition;
  if (!nutrition) {
    const pending = 'nutritionPending' in item && item.nutritionPending;
    return `<section class="nutrition-detail"><p class="settings-copy">${pending ? 'Nutrition lookup is pending.' : 'No nutrition is stored for this item.'}</p></section>`;
  }
  const totals = 'expirationDate' in item
    ? totalsFor(item)
    : nutrition.servingsPerContainer
      ? Object.entries(nutrition.perServing).reduce<Partial<Record<NutrientKey, number>>>((result, [key, value]) => {
        if (value !== undefined) result[key as NutrientKey] = value * nutrition.servingsPerContainer!;
        return result;
      }, {})
      : null;
  const amountWord = nutrition.serving.unit === 'g'
    ? `${nutrition.serving.amount} grams`
    : nutrition.serving.unit === 'ml'
      ? `${nutrition.serving.amount} ml`
      : undefined;
  const servingText = nutrition.serving.text
    ? escapeNutrition(nutrition.serving.text)
    : (amountWord ?? `${nutrition.serving.amount} ${nutrition.serving.unit}`);
  const rows = NUTRIENT_REGISTRY
    .filter((entry) => nutrition.perServing[entry.key] !== undefined)
    .map((entry) => {
      const perServing = nutrition.perServing[entry.key]!;
      const whole = totals?.[entry.key];
      const dv = entry.dailyValue && perServing
        ? `${Math.round(perServing / entry.dailyValue * 100)}% DV`
        : '';
      return `<div class="label-row"><span>${escapeNutrition(entry.label)}</span><strong>${formatNutrientValue(entry.key, perServing)} ${entry.unit}${dv ? ` <small>${dv}</small>` : ''}</strong><em>${whole === undefined ? '—' : `${formatNutrientValue(entry.key, whole)} ${entry.unit} total`}</em></div>`;
    });
  const usdaDetail = nutrition.source === 'usda' && nutrition.sourceId
    ? ` <a href="https://fdc.nal.usda.gov/food-details/${encodeURIComponent(nutrition.sourceId)}/nutrients" target="_blank" rel="noopener noreferrer">USDA record ↗</a>`
    : '';
  const sourceText = nutrition.source === 'off'
    ? '<a href="https://world.openfoodfacts.org/" target="_blank" rel="noopener">Data from Open Food Facts (ODbL)</a>'
    : nutrition.source === 'usda'
      ? `<a href="https://fdc.nal.usda.gov/" target="_blank" rel="noopener">Data from USDA FoodData Central${nutrition.dataType ? ` (${escapeNutrition(nutrition.dataType)})` : ''} (CC0)</a>${usdaDetail}`
      : '';
  return `
    <section class="nutrition-detail">
      <div class="nutrition-label-heading"><div><p class="eyebrow">NUTRITION</p><h2>${escapeNutrition(item.name)}</h2></div><button type="button" class="close-button nutrition-detail-close" data-action="${escapeNutrition(closeAction)}" aria-label="Close">×</button></div>
      <p class="serving-summary">Serving: ${servingText}${nutrition.serving.text && amountWord ? ` · ${amountWord}` : ''}</p>
      ${rows.length ? `<div class="nutrition-label-table">${rows.join('')}</div>` : '<p class="empty-note">No nutrient values are available.</p>'}
      ${item.nutrition ? `<div class="nutrition-source">${nutrition.source === 'manual' ? 'Source: manual correction' : sourceText}</div>` : ''}
    </section>`;
}

function servingFieldsHtml(nutrition?: NutritionData): string {
  return `
      <div class="form-pair">
        <div><label class="field-label" for="nutrition-serving-amount">Serving amount</label><input id="nutrition-serving-amount" class="text-field" type="number" min="0.01" step="0.00001" value="${nutrition?.serving.amount ?? ''}" /></div>
        <div><label class="field-label" for="nutrition-serving-unit">Serving unit</label><select id="nutrition-serving-unit" class="text-field"><option value="g" ${nutrition?.serving.unit === 'g' ? 'selected' : ''}>grams</option><option value="ml" ${nutrition?.serving.unit === 'ml' ? 'selected' : ''}>milliliters</option><option value="other" ${nutrition?.serving.unit === 'other' ? 'selected' : ''}>other</option></select></div>
      </div>
      <label class="field-label" for="nutrition-serving-text">Serving description</label><input id="nutrition-serving-text" class="text-field" value="${escapeNutrition(nutrition?.serving.text ?? '')}" placeholder="e.g. 1 pouch (30 g)" />
      <label class="field-label" for="nutrition-servings">Servings per container</label><input id="nutrition-servings" class="text-field" type="number" min="0.1" step="0.00001" value="${nutrition?.servingsPerContainer ?? ''}" placeholder="How many servings are in this?" />`;
}

function nutrientFieldsHtml(nutrition?: NutritionData): string {
  const groups = ['macro', 'vitamin', 'mineral', 'other'] as const;
  return groups.map((group) => `
        <fieldset class="nutrient-editor-group"><legend>${group === 'macro' ? 'Macros' : group === 'vitamin' ? 'Vitamins' : group === 'mineral' ? 'Minerals' : 'Other'}</legend>
          ${NUTRIENT_REGISTRY.filter((entry) => entry.group === group).map((entry) =>
            `<label class="nutrient-field"><span>${escapeNutrition(entry.label)} <small>${entry.unit}</small></span><input type="number" min="0" step="any" data-nutrient="${entry.key}" value="${nutrition?.perServing[entry.key] ?? ''}" placeholder="Unknown" /></label>`
          ).join('')}
        </fieldset>`).join('');
}

export function nutritionEditorHtml(item?: FoodItem | CatalogFood, draft?: NutritionData, notice?: string): string {
  const nutrition = draft ?? item?.nutrition;
  const title = item ? 'Edit nutrition' : 'Add nutrition';
  return `
    <form id="nutrition-form" class="nutrition-editor">
      <div class="dialog-heading"><div><p class="eyebrow">PER-SERVING VALUES</p><h2>${title}</h2></div><button type="button" class="close-button" data-action="close-dialog" aria-label="Close">×</button></div>
      ${notice ? `<p class="nutrition-ocr-note">${escapeNutrition(notice)}</p>` : ''}
      ${servingFieldsHtml(nutrition)}
      ${nutrientFieldsHtml(nutrition)}
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button primary">Save nutrition</button></div>
    </form>`;
}

export function foodEditorHtml(food: CatalogFood): string {
  const nutrition = food.nutrition;
  const categories = FOOD_CATEGORIES.filter((category) => category !== 'Medicine');
  return `
    <form id="food-form" class="nutrition-editor">
      <div class="dialog-heading"><div><p class="eyebrow">EDIT FOOD</p><h2>Edit food</h2></div><button type="button" class="close-button" data-action="cancel-food-editor" aria-label="Close">×</button></div>
      <label class="field-label" for="food-name">Food name</label>
      <input id="food-name" class="text-field" maxlength="120" value="${escapeNutrition(food.name)}" required />
      <label class="field-label" for="food-category">Category</label>
      <select id="food-category" class="text-field">${categories.map((category) => `<option value="${category}" ${food.category === category ? 'selected' : ''}>${category}</option>`).join('')}</select>
      ${servingFieldsHtml(nutrition)}
      ${nutrientFieldsHtml(nutrition)}
      <button type="button" class="button secondary" data-action="search-usda">Search USDA</button>
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="cancel-food-editor">Cancel</button><button type="submit" class="button primary">Save food</button></div>
    </form>`;
}

export function nutritionKeyLabel(key: NutrientKey): string {
  return NUTRIENT_REGISTRY.find((entry) => entry.key === key)?.label ?? key;
}
