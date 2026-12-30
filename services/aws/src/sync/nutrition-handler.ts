import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { catalogIdKeyFor, isNutritionSyncRequest, nutritionSyncRequestError, type CatalogFood, type LogEntry, type NutritionSyncRequest, type PlanEntry, type Profile, type Recipe } from '@food-expiry/core';
import { constantTimeEqual, getSyncSecret } from '../shared/sync-auth.js';

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const tableName = process.env.NUTRITION_TABLE_NAME ?? '';
const overlap = 2 * 60 * 1000;
const retentionMonths = Number(process.env.LOG_RETENTION_MONTHS ?? '0');
const planRetentionMonths = Number(process.env.PLAN_RETENTION_MONTHS ?? '0');
type Stored = (Profile | CatalogFood | LogEntry | Recipe | PlanEntry) & { pk: string; sk: string; serverUpdatedAt: string; expiresAt?: number };
class FoodIdentityError extends Error {}

export async function nutritionHandler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  if (event.requestContext.http.method === 'OPTIONS') return reply(204, '');
  if (event.requestContext.http.method !== 'POST') return reply(404, { error: 'Not found' });
  try {
    const secret = await getSyncSecret(); const supplied = header(event, 'x-api-key');
    if (!secret || !supplied || !constantTimeEqual(secret, supplied)) return reply(401, { error: 'Unauthorized' });
    let body: unknown; try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString() : event.body ?? ''); } catch { return reply(400, { error: 'Request body must be valid JSON.' }); }
    const invalid = nutritionSyncRequestError(body); if (invalid) return reply(400, { error: invalid });
    if (!isNutritionSyncRequest(body)) throw new Error('Validation inconsistency');
    const changed = { profiles: [] as Profile[], foods: [] as CatalogFood[], logs: [] as LogEntry[], recipes: [] as Recipe[], planEntries: [] as PlanEntry[] };
    await saveAll(body.changes.profiles, 'PROFILE', (record) => record.id, changed.profiles);
    await saveAll(body.changes.foods, 'FOOD', (record) => record.id, changed.foods, foodIdentityError);
    await saveAll(body.changes.recipes ?? [], 'RECIPE', (record) => record.id, changed.recipes);
    await saveAll(body.changes.planEntries ?? [], 'PLAN', (record) => `${record.date}#${record.id}`, changed.planEntries);
    for (const record of body.changes.logs) await saveLog(record, changed.logs);
    const purges = Object.fromEntries(await Promise.all((body.purgeProfileIds ?? []).map(async (profileId) => [profileId, await purgeLogs(profileId)] as const)));
    const profilesPull = await pull('PROFILE', body.cursors.profiles, changed.profiles);
    const foodsPull = await pull('FOOD', body.cursors.foods, changed.foods);
    const recipesPull = await pull('RECIPE', body.cursors.recipes, changed.recipes);
    const planPull = await pull('PLAN', body.cursors.planEntries, changed.planEntries);
    const logsMore: Record<string, boolean> = {};
    const logCursors: Record<string, string> = {};
    for (const profileId of body.pullLogsFor) {
      const pulled = await pull(`LOG#${profileId}`, body.cursors.logs?.[profileId], changed.logs);
      logsMore[profileId] = pulled.hasMore;
      logCursors[profileId] = pulled.cursor;
    }
    const now = new Date().toISOString();
    return reply(200, { changes: changed, cursors: { profiles: profilesPull.cursor, foods: foodsPull.cursor, logs: logCursors, recipes: recipesPull.cursor, planEntries: planPull.cursor }, hasMore: { profiles: profilesPull.hasMore, foods: foodsPull.hasMore, logs: logsMore, recipes: recipesPull.hasMore, planEntries: planPull.hasMore }, purges });
  } catch (error) {
    if (error instanceof FoodIdentityError) return reply(400, { error: error.message });
    console.error('Nutrition sync failed', error); return reply(500, { error: 'Internal server error' });
  }
}

function foodIdentityError(record: CatalogFood, current: Stored | undefined): string | undefined {
  if (!current) return undefined;
  const incomingKey = record.idKey ?? catalogIdKeyFor(record);
  const stored = current as CatalogFood;
  const currentKey = stored.idKey ?? catalogIdKeyFor(stored);
  if (incomingKey && currentKey && incomingKey !== currentKey) {
    return `Food id ${record.id} already belongs to a different catalog identity.`;
  }
  return undefined;
}

async function saveAll<T extends Profile | CatalogFood | LogEntry | Recipe | PlanEntry>(records: T[], pk: string, sk: (record: T) => string, accepted: T[], validate?: (record: T, current: Stored | undefined) => string | undefined): Promise<void> {
  for (const record of records) {
    const key = { pk, sk: sk(record) }; const current = (await client.send(new GetCommand({ TableName: tableName, Key: key }))).Item as Stored | undefined;
    if (current && current.updatedAt >= record.updatedAt) { accepted.push(strip(current) as T); continue; }
    const identityError = validate?.(record, current); if (identityError) throw new FoodIdentityError(identityError);
    const expiry = expiryFor(record);
    const saved: Stored = { ...record, ...key, serverUpdatedAt: new Date().toISOString(), ...(expiry ? { expiresAt: expiry } : {}) };
    try { await client.send(new PutCommand({ TableName: tableName, Item: saved, ConditionExpression: 'attribute_not_exists(pk) OR updatedAt < :updatedAt', ExpressionAttributeValues: { ':updatedAt': record.updatedAt } })); accepted.push(strip(saved) as T); }
    catch (error) { if (!(error instanceof Error) || error.name !== 'ConditionalCheckFailedException') throw error; const latest = (await client.send(new GetCommand({ TableName: tableName, Key: key }))).Item as Stored; accepted.push(strip(latest) as T); }
  }
}
function expiryFor(record: Profile | CatalogFood | LogEntry | Recipe | PlanEntry): number | undefined {
  // Catalog food tombstones are kept permanently; other tombstones expire after 90 days.
  if ('deletedAt' in record && record.deletedAt && !('nutrition' in record)) return Math.floor((Date.parse(record.deletedAt) + 90 * 86_400_000) / 1000);
  if (retentionMonths > 0 && 'profileId' in record) {
    const date = new Date(record.date + 'T00:00:00.000Z');
    if (!Number.isFinite(date.getTime())) date.setTime(Date.now());
    date.setUTCMonth(date.getUTCMonth() + retentionMonths);
    return Math.floor(date.getTime() / 1000);
  }
  if (planRetentionMonths > 0 && 'slot' in record) {
    const date = new Date(record.date + 'T00:00:00.000Z');
    if (!Number.isFinite(date.getTime())) date.setTime(Date.now());
    date.setUTCMonth(date.getUTCMonth() + planRetentionMonths);
    return Math.floor(date.getTime() / 1000);
  }
  return undefined;
}
async function saveLog(record: LogEntry, accepted: LogEntry[]): Promise<void> {
  const pk = `LOG#${record.profileId}`; const sk = `${record.date}#${record.id}`;
  await saveAll([record], pk, () => sk, accepted);
}
/** Deletes one WCU-safe page; callers retry until `true`. */
async function purgeLogs(profileId: string): Promise<boolean> {
  const result = await client.send(new QueryCommand({ TableName: tableName, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': `LOG#${profileId}` }, Limit: 20 }));
  const items = result.Items ?? [];
  if (items.length) await client.send(new BatchWriteCommand({ RequestItems: { [tableName]: items.map((item) => ({ DeleteRequest: { Key: { pk: item.pk, sk: item.sk } } })) } }));
  return !result.LastEvaluatedKey && items.length < 20;
}
async function pull<T extends Profile | CatalogFood | LogEntry | Recipe | PlanEntry>(pk: string, cursor: string | undefined, output: T[]): Promise<{ hasMore: boolean; cursor: string }> {
  const floor = new Date(Math.max(0, (cursor ? Date.parse(cursor) : 0) - overlap)).toISOString();
  const result = await client.send(new QueryCommand({ TableName: tableName, IndexName: 'ByUpdated', KeyConditionExpression: 'pk = :pk AND serverUpdatedAt > :floor', ExpressionAttributeValues: { ':pk': pk, ':floor': floor }, Limit: 200 }));
  const records = result.Items ?? [];
  for (const record of records) output.push(strip(record as Stored) as T);
  const newest = records.map((record) => record.serverUpdatedAt).filter((value): value is string => typeof value === 'string').sort().at(-1);
  return { hasMore: Boolean(result.LastEvaluatedKey), cursor: newest ?? cursor ?? new Date(0).toISOString() };
}
function strip({ pk: _pk, sk: _sk, expiresAt: _expiresAt, ...record }: Stored): Profile | CatalogFood | LogEntry | Recipe | PlanEntry { return record; }
function header(event: LambdaFunctionURLEvent, name: string): string | undefined { return Object.entries(event.headers).find(([key]) => key.toLowerCase() === name)?.[1]; }
function reply(statusCode: number, body: object | string): LambdaFunctionURLResult { return { statusCode, headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }; }
