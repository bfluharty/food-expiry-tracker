import { describe, expect, it, vi } from 'vitest';
import {
  filterRecipes,
  instructionsEnter,
  instructionsError,
  nutritionSyncRequestError,
  parseInstructions,
  recipeCuisine,
  recipeIngredientLine,
  toggleInlineMarker,
  toggleListMarker,
  type CatalogFood,
  type InstructionBlock,
  type Recipe
} from '../packages/core/src/index.js';

const now = '2026-12-29T12:00:00.000Z';
const foodId = '550e8400-e29b-41d4-a716-446655440001';
const recipeId = '550e8400-e29b-41d4-a716-446655440002';

const baseRecipe: Recipe = {
  id: recipeId,
  name: 'Overnight oats',
  servings: 2,
  ingredients: [{ foodId, servings: 1.5 }],
  createdAt: now,
  updatedAt: now
};

function checkRecipe(recipe: unknown) {
  return nutritionSyncRequestError({
    cursors: {},
    pullLogsFor: [],
    changes: { profiles: [], foods: [], logs: [], recipes: [recipe as Recipe] }
  });
}

describe('instructions parser', () => {
  it('parses paragraphs separated by blank lines and single newlines as breaks', () => {
    const blocks = parseInstructions('First line\nsecond line\n\nNew paragraph');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'text', text: 'First line' },
        { kind: 'lineBreak' },
        { kind: 'text', text: 'second line' }
      ]
    });
    expect(blocks[1]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'text', text: 'New paragraph' }]
    });
  });

  it('parses bold, italic, and bold-italic markers', () => {
    const blocks = parseInstructions('**bold** *italic* ***both*** plain');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'bold', children: [{ kind: 'text', text: 'bold' }] },
        { kind: 'text', text: ' ' },
        { kind: 'italic', children: [{ kind: 'text', text: 'italic' }] },
        { kind: 'text', text: ' ' },
        { kind: 'boldItalic', children: [{ kind: 'text', text: 'both' }] },
        { kind: 'text', text: ' plain' }
      ]
    });
  });

  it('nests inline markers inside each other', () => {
    const blocks = parseInstructions('**bold with *italic* inside**');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [{
        kind: 'bold',
        children: [
          { kind: 'text', text: 'bold with ' },
          { kind: 'italic', children: [{ kind: 'text', text: 'italic' }] },
          { kind: 'text', text: ' inside' }
        ]
      }]
    });
  });

  it('renders unclosed markers literally', () => {
    const blocks = parseInstructions('**unclosed *also');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'text', text: '**unclosed *also' }]
    });
  });

  it('parses bulleted and numbered lists and renumbers display order', () => {
    const blocks = parseInstructions('- one\n- two\n\n7. first\n42. second\n- three');
    expect(blocks).toEqual([
      {
        kind: 'bulletList',
        items: [
          [{ kind: 'text', text: 'one' }],
          [{ kind: 'text', text: 'two' }]
        ]
      },
      {
        kind: 'numberedList',
        items: [
          [{ kind: 'text', text: 'first' }],
          [{ kind: 'text', text: 'second' }]
        ]
      },
      {
        kind: 'bulletList',
        items: [[{ kind: 'text', text: 'three' }]]
      }
    ]);
  });

  it('accepts * as a bullet marker and supports inline markers in list items', () => {
    const blocks = parseInstructions('* **bold** item\n* plain');
    expect(blocks[0]).toEqual({
      kind: 'bulletList',
      items: [
        [{ kind: 'bold', children: [{ kind: 'text', text: 'bold' }] }, { kind: 'text', text: ' item' }],
        [{ kind: 'text', text: 'plain' }]
      ]
    });
  });

  it('honors escapes at line start', () => {
    const blocks = parseInstructions('\\- not a list\n\\* also not\n\\1. still not');
    expect(blocks).toEqual([{
      kind: 'paragraph',
      children: [
        { kind: 'text', text: '- not a list' },
        { kind: 'lineBreak' },
        { kind: 'text', text: '* also not' },
        { kind: 'lineBreak' },
        { kind: 'text', text: '1. still not' }
      ]
    }]);
  });

  it('treats HTML and script text as plain text', () => {
    const blocks = parseInstructions('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)> & entities');
    const text = JSON.stringify(blocks);
    expect(text).toContain('<script>alert(1)</script>');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'text', text: '<script>alert(1)</script>' }]
    });
    expect(blocks[1]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'text', text: '<img src=x onerror=alert(1)> & entities' }]
    });
  });

  it('returns an empty list for blank input', () => {
    expect(parseInstructions('')).toEqual([]);
    expect(parseInstructions('   \n\n  ')).toEqual([]);
  });

  it('parses markdown-style links', () => {
    const blocks = parseInstructions('See [the recipe](https://example.com/r) for details');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'text', text: 'See ' },
        {
          kind: 'link',
          url: 'https://example.com/r',
          children: [{ kind: 'text', text: 'the recipe' }]
        },
        { kind: 'text', text: ' for details' }
      ]
    });
  });

  it('auto-links bare http and www URLs', () => {
    const blocks = parseInstructions('Visit https://example.com/a?b=1 or www.example.com today');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'text', text: 'Visit ' },
        { kind: 'link', url: 'https://example.com/a?b=1', children: [{ kind: 'text', text: 'https://example.com/a?b=1' }] },
        { kind: 'text', text: ' or ' },
        { kind: 'link', url: 'https://www.example.com', children: [{ kind: 'text', text: 'www.example.com' }] },
        { kind: 'text', text: ' today' }
      ]
    });
  });

  it('trims trailing punctuation and unbalanced brackets from bare URLs', () => {
    const blocks = parseInstructions('(see https://example.com/a(b)).');
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      children: [
        { kind: 'text', text: '(see ' },
        { kind: 'link', url: 'https://example.com/a(b)', children: [{ kind: 'text', text: 'https://example.com/a(b)' }] },
        { kind: 'text', text: ').' }
      ]
    });
  });

  it('renders unsafe or malformed link targets literally', () => {
    expect(parseInstructions('[x](javascript:alert(1))')[0]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'text', text: '[x](javascript:alert(1))' }]
    });
    expect(parseInstructions('[x](notaurl)')[0]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'text', text: '[x](notaurl)' }]
    });
  });

  it('supports links inside emphasis but not links inside link labels', () => {
    const bold = parseInstructions('**[x](https://a.com)**');
    expect(bold[0]).toEqual({
      kind: 'paragraph',
      children: [{
        kind: 'bold',
        children: [{ kind: 'link', url: 'https://a.com', children: [{ kind: 'text', text: 'x' }] }]
      }]
    });
    const nested = parseInstructions('[see https://a.com](https://b.com)');
    expect(nested[0]).toEqual({
      kind: 'paragraph',
      children: [{
        kind: 'link',
        url: 'https://b.com',
        children: [{ kind: 'text', text: 'see https://a.com' }]
      }]
    });
  });
});

describe('instructions toolbar functions', () => {
  it('wraps a selection with bold markers', () => {
    const edit = toggleInlineMarker('cook the dish now', 9, 13, '**');
    expect(edit.text).toBe('cook the **dish** now');
    expect(edit.text.slice(edit.selectionStart, edit.selectionEnd)).toBe('dish');
  });

  it('unwraps an already wrapped selection', () => {
    const edit = toggleInlineMarker('a **bold** move', 4, 8, '**');
    expect(edit.text).toBe('a bold move');
    expect(edit.text.slice(edit.selectionStart, edit.selectionEnd)).toBe('bold');
  });

  it('inserts marker pairs with an empty selection', () => {
    const edit = toggleInlineMarker('ab', 1, 1, '*');
    expect(edit.text).toBe('a**b');
    expect(edit.selectionStart).toBe(2);
    expect(edit.selectionEnd).toBe(2);
  });

  it('adds bullet markers to every selected line', () => {
    const edit = toggleListMarker('one\ntwo\nthree', 0, 13, 'bullet');
    expect(edit.text).toBe('- one\n- two\n- three');
  });

  it('removes bullet markers when every line already has them', () => {
    const edit = toggleListMarker('- one\n- two', 0, 10, 'bullet');
    expect(edit.text).toBe('one\ntwo');
  });

  it('switches numbered lines to bullets', () => {
    const edit = toggleListMarker('1. one\n2. two', 0, 13, 'bullet');
    expect(edit.text).toBe('- one\n- two');
  });

  it('numbers lines sequentially for numbered lists', () => {
    const edit = toggleListMarker('one\ntwo\nthree', 4, 13, 'numbered');
    expect(edit.text).toBe('one\n1. two\n2. three');
  });

  it('removes numbered markers when every line already has them', () => {
    const edit = toggleListMarker('3. one\n9. two', 0, 13, 'numbered');
    expect(edit.text).toBe('one\ntwo');
  });

  it('continues a bullet list on Enter', () => {
    const text = '- first item';
    const edit = instructionsEnter(text, text.length);
    expect(edit).toBeDefined();
    expect(edit!.text).toBe('- first item\n- ');
    expect(edit!.selectionStart).toBe(edit!.text.length);
  });

  it('increments numbered lists on Enter', () => {
    const text = '1. first\n2. second';
    const edit = instructionsEnter(text, text.length);
    expect(edit!.text).toBe('1. first\n2. second\n3. ');
  });

  it('ends the list on Enter in an empty list item', () => {
    const text = '- done\n- ';
    const edit = instructionsEnter(text, text.length);
    expect(edit!.text).toBe('- done\n');
    expect(edit!.selectionStart).toBe(7);
  });

  it('returns undefined for Enter outside a list', () => {
    expect(instructionsEnter('plain text', 5)).toBeUndefined();
  });
});

describe('instructions limits', () => {
  it('accepts instructions within limits', () => {
    expect(instructionsError('Mix **bold** and\n- lists')).toBeUndefined();
  });

  it('rejects instructions over 8,000 characters', () => {
    expect(instructionsError('x'.repeat(8001))).toMatch(/8,000 characters/);
    expect(instructionsError('x'.repeat(8000))).toBeUndefined();
  });

  it('rejects instructions over 12,000 UTF-8 bytes', () => {
    // 6,001 two-byte characters = 12,002 bytes but only 6,001 characters.
    expect(instructionsError('é'.repeat(6001))).toMatch(/12,000 bytes/);
    expect(instructionsError('é'.repeat(6000))).toBeUndefined();
  });

  it('normalizes CRLF before measuring', () => {
    expect(instructionsError('a\r\nb'.repeat(2000))).toBeUndefined();
    expect(instructionsError('a\r\nb'.repeat(4000))).toMatch(/8,000 characters/);
  });

  it('rejects control characters other than newline and tab', () => {
    expect(instructionsError('line\u0007bell')).toMatch(/control characters/);
    expect(instructionsError('tab\there\nnewline')).toBeUndefined();
  });
});

describe('recipe sync validation with new fields', () => {
  it('accepts cuisine, type, and instructions', () => {
    expect(checkRecipe({
      ...baseRecipe,
      cuisine: 'Italian',
      type: 'Dinner',
      instructions: '**Boil** the pasta.'
    })).toMatch(/invalid type/);
    expect(checkRecipe({
      ...baseRecipe,
      cuisine: 'Italian',
      type: 'Entree',
      instructions: '**Boil** the pasta.'
    })).toBeUndefined();
  });

  it('keeps legacy recipes without the new fields valid', () => {
    expect(checkRecipe(baseRecipe)).toBeUndefined();
  });

  it('rejects unknown cuisine and type values', () => {
    expect(checkRecipe({ ...baseRecipe, cuisine: 'French' })).toMatch(/invalid cuisine/);
    expect(checkRecipe({ ...baseRecipe, type: 'Lunch' })).toMatch(/invalid type/);
  });

  it('rejects oversized or invalid instructions', () => {
    expect(checkRecipe({ ...baseRecipe, instructions: 'x'.repeat(8001) })).toMatch(/8,000 characters/);
    expect(checkRecipe({ ...baseRecipe, instructions: 42 })).toMatch(/invalid instructions/);
  });

  it('round-trips new fields through a JSON backup export/import validation', () => {
    const exported = {
      ...baseRecipe,
      cuisine: 'Mediterranean',
      type: 'Entree',
      instructions: '**Roast** everything.\n\n- one\n- two'
    };
    const backup = JSON.parse(JSON.stringify({ version: 1, recipes: [exported] })) as { recipes: Recipe[] };
    const validation = nutritionSyncRequestError({
      cursors: {},
      pullLogsFor: [],
      changes: { profiles: [], foods: [], logs: [], recipes: backup.recipes }
    });
    expect(validation).toBeUndefined();
    expect(backup.recipes[0].instructions).toContain('**Roast**');
  });

  it('allows recipe records up to 16 KB but not beyond', () => {
    const large = { ...baseRecipe, instructions: 'x'.repeat(5000) };
    expect(JSON.stringify(large).length).toBeGreaterThan(4096);
    expect(checkRecipe(large)).toBeUndefined();
    const huge = { ...baseRecipe, instructions: 'x'.repeat(5000), junk: 'y'.repeat(12000) } as Recipe;
    expect(checkRecipe(huge)).toMatch(/16 KB/);
  });
});

describe('recipe filter and sort helpers', () => {
  const recipes: Recipe[] = [
    { ...baseRecipe, id: 'r1', name: 'Pancakes', cuisine: 'American', type: 'Breakfast', createdAt: '2026-01-02T00:00:00.000Z' },
    { ...baseRecipe, id: 'r2', name: 'pasta 10', cuisine: 'Italian', type: 'Entree', createdAt: '2026-01-03T00:00:00.000Z' },
    { ...baseRecipe, id: 'r3', name: 'Pasta bake', cuisine: 'Italian', createdAt: '2026-01-03T00:00:00.000Z' },
    { ...baseRecipe, id: 'r4', name: 'Soup', createdAt: '2026-01-01T00:00:00.000Z' },
    { ...baseRecipe, id: 'r5', name: 'Deleted', deletedAt: now, cuisine: 'Asian' }
  ];

  it('treats missing cuisine as Misc', () => {
    expect(recipeCuisine(recipes[3])).toBe('Misc');
    expect(recipeCuisine(recipes[0])).toBe('American');
  });

  it('filters by cuisine, treating missing cuisine as Misc', () => {
    expect(filterRecipes(recipes, { cuisine: 'Misc' }).map((r) => r.id)).toEqual(['r4']);
    expect(filterRecipes(recipes, { cuisine: 'Italian' }).map((r) => r.id)).toEqual(['r2', 'r3']);
    expect(filterRecipes(recipes, {}).map((r) => r.id)).not.toContain('r5');
  });

  it('filters by type including Not set', () => {
    expect(filterRecipes(recipes, { type: 'Breakfast' }).map((r) => r.id)).toEqual(['r1']);
    expect(filterRecipes(recipes, { type: 'not-set' }).map((r) => r.id)).toEqual(['r3', 'r4']);
  });

  it('combines search, cuisine, and type with AND', () => {
    expect(filterRecipes(recipes, { search: 'pasta', cuisine: 'Italian', type: 'Entree' }).map((r) => r.id)).toEqual(['r2']);
    expect(filterRecipes(recipes, { search: 'PASTA', cuisine: 'Italian' }).map((r) => r.id)).toEqual(['r2', 'r3']);
  });

  it('sorts A-Z and Z-A with a numeric-aware collator', () => {
    expect(filterRecipes(recipes, { sort: 'az' }).map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(filterRecipes(recipes, { sort: 'za' }).map((r) => r.id)).toEqual(['r4', 'r3', 'r2', 'r1']);
  });

  it('sorts newest and oldest by createdAt with name tie-breaks', () => {
    expect(filterRecipes(recipes, { sort: 'newest' }).map((r) => r.id)).toEqual(['r2', 'r3', 'r1', 'r4']);
    expect(filterRecipes(recipes, { sort: 'oldest' }).map((r) => r.id)).toEqual(['r4', 'r1', 'r2', 'r3']);
  });
});

describe('recipe ingredient lines', () => {
  const milk: CatalogFood = {
    id: foodId,
    name: 'Whole milk',
    nutrition: {
      v: 1,
      source: 'manual',
      fetchedAt: now,
      serving: { amount: 240, unit: 'ml', text: '1 cup (240 ml)' },
      perServing: { calories: 120 }
    },
    createdAt: now,
    updatedAt: now
  };
  const foods = new Map([[foodId, milk]]);

  it('formats servings x serving text', () => {
    expect(recipeIngredientLine({ foodId, servings: 2.5 }, foods)).toBe('Whole milk: 2.5 x 1 cup (240 ml)');
  });

  it('falls back to amount and unit without serving text', () => {
    const food: CatalogFood = {
      ...milk,
      nutrition: { ...milk.nutrition, serving: { amount: 30, unit: 'g' } }
    };
    expect(recipeIngredientLine({ foodId, servings: 2 }, new Map([[foodId, food]]))).toBe('Whole milk: 2 x 30 g');
  });

  it('omits the unit for other servings', () => {
    const food: CatalogFood = {
      ...milk,
      nutrition: { ...milk.nutrition, serving: { amount: 1, unit: 'other' } }
    };
    expect(recipeIngredientLine({ foodId, servings: 1 }, new Map([[foodId, food]]))).toBe('Whole milk: 1 x 1');
  });

  it('shows placeholders for unresolved foods and recipes', () => {
    expect(recipeIngredientLine({ foodId: 'missing', servings: 1 }, foods)).toBe('Food not synced yet');
    expect(recipeIngredientLine({ recipeId: 'missing', servings: 1 }, foods)).toBe('Recipe not synced yet');
  });

  it('still displays deleted catalog foods', () => {
    const deleted: CatalogFood = { ...milk, deletedAt: now };
    expect(recipeIngredientLine({ foodId, servings: 1 }, new Map([[foodId, deleted]]))).toBe('Whole milk: 1 x 1 cup (240 ml)');
  });
});

describe('/nutrition-sync recipe validation handler', () => {
  it('accepts recipes with the new fields and rejects bad cuisine with 400', async () => {
    const store = new Map<string, Record<string, unknown>>();
    const sendMock = vi.fn(async (command: { input: Record<string, unknown> }) => {
      const name = command.constructor.name;
      if (name === 'GetCommand') {
        const key = command.input.Key as { pk: string; sk: string };
        return { Item: store.get(`${key.pk}#${key.sk}`) };
      }
      if (name === 'PutCommand') {
        const item = command.input.Item as { pk: string; sk: string; updatedAt: string };
        const existing = store.get(`${item.pk}#${item.sk}`);
        if (existing && (existing.updatedAt as string) >= item.updatedAt) {
          const err = new Error('Condition failed');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        store.set(`${item.pk}#${item.sk}`, item);
        return {};
      }
      if (name === 'QueryCommand') {
        const vals = command.input.ExpressionAttributeValues as { ':pk': string; ':floor'?: string };
        const items = [...store.values()].filter((item) =>
          item.pk === vals[':pk'] && (!vals[':floor'] || (item.serverUpdatedAt as string) > vals[':floor']));
        return { Items: items };
      }
      return {};
    });

    vi.resetModules();
    vi.doMock('@aws-sdk/lib-dynamodb', () => ({
      DynamoDBDocumentClient: { from: () => ({ send: sendMock }) },
      GetCommand: class GetCommand { constructor(public input: Record<string, unknown>) {} },
      PutCommand: class PutCommand { constructor(public input: Record<string, unknown>) {} },
      QueryCommand: class QueryCommand { constructor(public input: Record<string, unknown>) {} },
      BatchWriteCommand: class BatchWriteCommand { constructor(public input: Record<string, unknown>) {} }
    }));
    vi.doMock('../services/aws/src/shared/sync-auth.js', () => ({
      constantTimeEqual: (a: string, b: string) => a === b,
      getSyncSecret: async () => 'secret-123'
    }));

    const { nutritionHandler } = await import('../services/aws/src/sync/nutrition-handler.js');
    const post = (body: unknown) => nutritionHandler({
      headers: { 'x-api-key': 'secret-123' },
      requestContext: { http: { method: 'POST' } },
      isBase64Encoded: false,
      body: JSON.stringify(body)
    } as never) as Promise<{ statusCode: number; body: string }>;

    const good = await post({
      cursors: {},
      changes: {
        profiles: [], foods: [], logs: [],
        recipes: [{ ...baseRecipe, cuisine: 'Asian', type: 'Snack', instructions: '- **Toast** it\n- Eat' }]
      },
      pullLogsFor: []
    });
    expect(good.statusCode).toBe(200);
    expect((JSON.parse(good.body).changes as { recipes: Recipe[] }).recipes[0].cuisine).toBe('Asian');

    const bad = await post({
      cursors: {},
      changes: { profiles: [], foods: [], logs: [], recipes: [{ ...baseRecipe, cuisine: 'French' }] },
      pullLogsFor: []
    });
    expect(bad.statusCode).toBe(400);
  });
});
