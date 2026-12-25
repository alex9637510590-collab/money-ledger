import {
  POCKET_TONES,
  type Ledger,
  type Operation,
  type OperationInput,
  type OperationType,
  type Pocket,
  type PocketId,
  type PocketInput,
  type PocketTone,
} from '../types';
import { isValidISODate } from './dates';
import { normalizeSearch } from './text';

/** 62 500 ₽ в копейках. */
export const START_BALANCE = 6_250_000;
export const DEFAULT_EPOCH = 'default';
export const MAX_IMPORT_BYTES = 2_000_000;
export const MAX_POCKET_NAME_LENGTH = 40;
const MAX_OPERATIONS = 50_000;
const POCKET_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

interface PocketDefinition {
  id: PocketId;
  name: string;
  tone: PocketTone;
  initialBalance: number;
}

export const DEFAULT_POCKETS: readonly PocketDefinition[] = [
  { id: 'printer', name: 'Принтер и старт', tone: 'lime', initialBalance: START_BALANCE },
  { id: 'reserve', name: 'Резерв (не трогать)', tone: 'violet', initialBalance: 0 },
  { id: 'dad', name: 'У папы (на хранении)', tone: 'sky', initialBalance: 0 },
];

export function isPocketTone(value: unknown): value is PocketTone {
  return typeof value === 'string' && (POCKET_TONES as readonly string[]).includes(value);
}

export function normalizePocketId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return POCKET_ID_PATTERN.test(trimmed) ? trimmed : null;
}

export function isPocketId(value: unknown): value is PocketId {
  return normalizePocketId(value) !== null;
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function newEpoch(): string {
  return generateId();
}

/** Название кармана по id. Удалённые карманы тоже находятся — для истории операций. */
export function pocketName(
  pockets: readonly Pocket[],
  id: PocketId | string | undefined | null,
): string {
  if (!id) return 'Карман';
  const found = pockets.find((pocket) => pocket.id === id);
  if (found) return found.name;
  return DEFAULT_POCKETS.find((pocket) => pocket.id === id)?.name ?? 'Карман';
}

function defaultPockets(): Pocket[] {
  return DEFAULT_POCKETS.map((pocket) => ({ ...pocket, createdAt: 0, updatedAt: 0 }));
}

function toneByIndex(index: number): PocketTone {
  return POCKET_TONES[index % POCKET_TONES.length] ?? 'lime';
}

/** Подбирает цвет для нового кармана: реже всего используемый в активных карманах. */
export function pickPocketTone(pockets: readonly Pocket[]): PocketTone {
  const counts = new Map<PocketTone, number>();
  for (const pocket of pockets) {
    if (pocket.deletedAt) continue;
    counts.set(pocket.tone, (counts.get(pocket.tone) ?? 0) + 1);
  }
  let best: PocketTone = POCKET_TONES[0] ?? 'lime';
  let bestCount = Number.POSITIVE_INFINITY;
  for (const tone of POCKET_TONES) {
    const count = counts.get(tone) ?? 0;
    if (count < bestCount) {
      best = tone;
      bestCount = count;
    }
  }
  return best;
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function cleanPocketName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_POCKET_NAME_LENGTH);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function compareById(a: Operation, b: Operation): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function isNewerOperation(candidate: Operation, current: Operation): boolean {
  if (candidate.updatedAt !== current.updatedAt) {
    return candidate.updatedAt > current.updatedAt;
  }
  // Детерминированный тай-брейк при совпадении миллисекунды.
  return JSON.stringify(candidate) >= JSON.stringify(current);
}

function isNewerPocket(candidate: Pocket, current: Pocket): boolean {
  if (candidate.updatedAt !== current.updatedAt) {
    return candidate.updatedAt > current.updatedAt;
  }
  return JSON.stringify(candidate) >= JSON.stringify(current);
}

function defaultPocketOrder(id: string): number {
  return DEFAULT_POCKETS.findIndex((pocket) => pocket.id === id);
}

/** Стандартные карманы идут первыми в исходном порядке, новые — по времени создания. */
function sortPockets(pockets: readonly Pocket[]): Pocket[] {
  return [...pockets].sort((a, b) => {
    const aIndex = defaultPocketOrder(a.id);
    const bIndex = defaultPocketOrder(b.id);
    if (aIndex >= 0 && bIndex >= 0) return aIndex - bIndex;
    if (aIndex >= 0) return -1;
    if (bIndex >= 0) return 1;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function normalizePocket(raw: unknown, fallbackIndex: number): Pocket | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;

  const id = normalizePocketId(value.id);
  if (!id) return null;

  const definition = DEFAULT_POCKETS.find((pocket) => pocket.id === id);
  const name = cleanText(value.name, MAX_POCKET_NAME_LENGTH) || definition?.name || 'Карман';
  const tone = isPocketTone(value.tone)
    ? value.tone
    : (definition?.tone ?? toneByIndex(fallbackIndex + DEFAULT_POCKETS.length));
  const initialBalance =
    typeof value.initialBalance === 'number' &&
    Number.isSafeInteger(value.initialBalance) &&
    value.initialBalance >= 0
      ? value.initialBalance
      : (definition?.initialBalance ?? 0);

  const createdAt = isNonNegativeNumber(value.createdAt) ? Math.floor(value.createdAt) : 0;
  const updatedAt = Math.max(
    createdAt,
    isNonNegativeNumber(value.updatedAt) ? Math.floor(value.updatedAt) : 0,
  );
  const deletedAt = isTimestamp(value.deletedAt) ? Math.floor(value.deletedAt) : undefined;
  const mergedInto = normalizePocketId(value.mergedInto) ?? undefined;

  return {
    id,
    name,
    tone,
    initialBalance,
    createdAt,
    updatedAt,
    ...(deletedAt ? { deletedAt } : {}),
    ...(deletedAt && mergedInto && mergedInto !== id ? { mergedInto } : {}),
  };
}

function createPlaceholderPocket(id: PocketId, index: number): Pocket {
  const definition = DEFAULT_POCKETS.find((pocket) => pocket.id === id);
  return {
    id,
    name: definition?.name ?? 'Карман',
    tone: definition?.tone ?? toneByIndex(index + DEFAULT_POCKETS.length),
    initialBalance: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

function finalizePockets(map: ReadonlyMap<string, Pocket>): Pocket[] {
  let pockets = [...map.values()];
  if (!pockets.some((pocket) => !pocket.deletedAt)) {
    // Все карманы удалены (повреждённые данные) — возвращаем стандартный набор.
    pockets = defaultPockets();
  }
  return sortPockets(pockets);
}

/**
 * Чинит операции, ссылающиеся на удалённые карманы (например, после конфликта синхронизации):
 * переносит их в карман, куда был перенесён остаток, а переводы «сам в себя» удаляет.
 * Работает детерминированно и идемпотентно.
 */
function reconcileOperations(
  pockets: readonly Pocket[],
  operations: readonly Operation[],
): Operation[] {
  const active = new Set<PocketId>();
  const removed = new Map<PocketId, Pocket>();
  for (const pocket of pockets) {
    if (pocket.deletedAt) removed.set(pocket.id, pocket);
    else active.add(pocket.id);
  }
  const fallback = pockets.find((pocket) => !pocket.deletedAt)?.id;
  if (!fallback) return [...operations];

  interface Resolved {
    id: PocketId;
    touched: boolean;
    /** Самый поздний момент удаления по цепочке слияний (A → B → C). */
    floor: number;
  }

  const resolve = (id: PocketId): Resolved => {
    if (active.has(id)) return { id, touched: false, floor: 0 };
    let current: PocketId | undefined = id;
    let floor = 0;
    const visited = new Set<PocketId>();
    while (current && !visited.has(current)) {
      visited.add(current);
      const tombstone = removed.get(current);
      if (!tombstone) break;
      floor = Math.max(floor, tombstone.deletedAt ?? 0, tombstone.updatedAt ?? 0);
      const next = tombstone.mergedInto;
      if (next && active.has(next)) return { id: next, touched: true, floor };
      current = next;
    }
    return { id: fallback, touched: true, floor };
  };

  let changed = false;
  const result: Operation[] = [];

  for (const operation of operations) {
    if (operation.deletedAt) {
      result.push(operation);
      continue;
    }

    const source = resolve(operation.pocketId);
    const target =
      operation.type === 'transfer' && operation.toPocketId
        ? resolve(operation.toPocketId)
        : null;

    if (operation.type === 'transfer' && (!target || target.id === source.id)) {
      // Перевод после слияния карманов стал переводом «в себя» — удаляем (нетто 0).
      const floor = Math.max(source.floor, target?.floor ?? 0);
      const deletedAt = Math.max(floor, operation.updatedAt + 1);
      result.push({ ...operation, deletedAt, updatedAt: deletedAt });
      changed = true;
      continue;
    }

    if (!source.touched && !(target && target.touched)) {
      result.push(operation);
      continue;
    }

    const floor = Math.max(source.floor, target?.floor ?? 0);
    const updatedAt = Math.max(operation.updatedAt + 1, floor);

    if (operation.type === 'transfer' && target) {
      result.push({ ...operation, pocketId: source.id, toPocketId: target.id, updatedAt });
    } else {
      result.push({ ...operation, pocketId: source.id, updatedAt });
    }
    changed = true;
  }

  return changed ? result : [...operations];
}

function normalizeOperation(raw: unknown): Operation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;

  const type = value.type;
  if (type !== 'income' && type !== 'expense' && type !== 'transfer') return null;

  const amount = value.amount;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return null;

  const date = value.date;
  if (typeof date !== 'string' || !isValidISODate(date)) return null;

  const pocketId = normalizePocketId(value.pocketId);
  if (!pocketId) return null;

  let toPocketId: PocketId | undefined;
  if (type === 'transfer') {
    const normalizedTarget = normalizePocketId(value.toPocketId);
    if (!normalizedTarget || normalizedTarget === pocketId) return null;
    toPocketId = normalizedTarget;
  }

  const rawId = typeof value.id === 'string' ? value.id.trim().slice(0, 100) : '';
  const createdAt = isTimestamp(value.createdAt) ? Math.floor(value.createdAt) : Date.now();
  const updatedAt = isTimestamp(value.updatedAt)
    ? Math.max(createdAt, Math.floor(value.updatedAt))
    : createdAt;
  const deletedAt = isTimestamp(value.deletedAt) ? Math.floor(value.deletedAt) : undefined;

  const category =
    type === 'transfer' ? 'Перевод' : cleanText(value.category, 60) || 'Прочее';

  const operation: Operation = {
    id: rawId || generateId(),
    type,
    amount,
    date,
    pocketId,
    ...(toPocketId ? { toPocketId } : {}),
    category,
    note: cleanText(value.note, 300),
    createdAt,
    updatedAt,
    ...(deletedAt ? { deletedAt } : {}),
  };

  return operation;
}

/**
 * Приводит любые данные к валидному Ledger: чинит отсутствующие поля,
 * отбрасывает битые операции, восстанавливает пропавшие карманы и фиксирует порядок.
 */
export function normalizeLedger(raw: unknown): Ledger | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;

  if (value.schemaVersion !== undefined && value.schemaVersion !== 1) return null;
  if (!Array.isArray(value.pockets) || !Array.isArray(value.operations)) return null;

  const pocketById = new Map<string, Pocket>();
  let fallbackToneIndex = 0;
  for (const rawPocket of value.pockets) {
    const pocket = normalizePocket(rawPocket, fallbackToneIndex);
    if (!pocket) {
      fallbackToneIndex += 1;
      continue;
    }
    const existing = pocketById.get(pocket.id);
    if (!existing || isNewerPocket(pocket, existing)) pocketById.set(pocket.id, pocket);
  }

  const operationById = new Map<string, Operation>();
  for (const rawOperation of value.operations) {
    const operation = normalizeOperation(rawOperation);
    if (!operation) continue;
    const existing = operationById.get(operation.id);
    if (!existing || isNewerOperation(operation, existing)) {
      operationById.set(operation.id, operation);
    }
  }

  // Операция может ссылаться на карман, которого нет в списке (например, из старой копии).
  for (const operation of operationById.values()) {
    if (!pocketById.has(operation.pocketId)) {
      pocketById.set(
        operation.pocketId,
        createPlaceholderPocket(operation.pocketId, pocketById.size),
      );
    }
    if (operation.toPocketId && !pocketById.has(operation.toPocketId)) {
      pocketById.set(
        operation.toPocketId,
        createPlaceholderPocket(operation.toPocketId, pocketById.size),
      );
    }
  }

  const pockets = finalizePockets(pocketById);
  const operations = reconcileOperations(pockets, [...operationById.values()]).sort(compareById);

  const epoch =
    typeof value.epoch === 'string' && value.epoch.trim()
      ? value.epoch.trim().slice(0, 100)
      : DEFAULT_EPOCH;
  const epochAt =
    typeof value.epochAt === 'number' && Number.isFinite(value.epochAt) && value.epochAt >= 0
      ? Math.floor(value.epochAt)
      : 0;
  const ownerId =
    typeof value.ownerId === 'string' && value.ownerId.trim()
      ? value.ownerId.trim().slice(0, 100)
      : undefined;

  return {
    schemaVersion: 1,
    epoch,
    epochAt,
    pockets,
    operations,
    ...(ownerId ? { ownerId } : {}),
  };
}

export function createDefaultLedger(ownerId?: string): Ledger {
  return {
    schemaVersion: 1,
    epoch: DEFAULT_EPOCH,
    epochAt: 0,
    pockets: defaultPockets(),
    operations: [],
    ...(ownerId ? { ownerId } : {}),
  };
}

/** Чистый старт с новым поколением данных: используется для сброса и импорта. */
export function createFreshLedger(ownerId?: string): Ledger {
  return {
    schemaVersion: 1,
    epoch: newEpoch(),
    epochAt: Date.now(),
    pockets: defaultPockets(),
    operations: [],
    ...(ownerId ? { ownerId } : {}),
  };
}

/** Свежий нетронутый набор данных (ни одной операции и только стандартные карманы). */
export function isPristine(ledger: Ledger): boolean {
  if (ledger.epoch !== DEFAULT_EPOCH || ledger.operations.length > 0) return false;
  if (ledger.pockets.length !== DEFAULT_POCKETS.length) return false;
  return DEFAULT_POCKETS.every((definition) => {
    const pocket = ledger.pockets.find((item) => item.id === definition.id);
    return (
      !!pocket &&
      !pocket.deletedAt &&
      pocket.name === definition.name &&
      pocket.tone === definition.tone &&
      pocket.initialBalance === definition.initialBalance
    );
  });
}

/**
 * Детерминированное объединение двух копий (local + облако).
 * - Операции и карманы объединяются по id, побеждает более поздняя версия (updatedAt).
 * - Удаления — это «надгробия» (deletedAt), поэтому не воскресают.
 * - Импорт/сброс создаёт новый epoch и полностью заменяет старые данные.
 * - Свежее устройство без изменений всегда принимает данные из облака.
 */
export function mergeLedgers(first: Ledger, second: Ledger): Ledger {
  const a = normalizeLedger(first) ?? createDefaultLedger();
  const b = normalizeLedger(second) ?? createDefaultLedger();
  const aPristine = isPristine(a);
  const bPristine = isPristine(b);

  if (aPristine && !bPristine)
    return { ...b, ...(a.ownerId && !b.ownerId ? { ownerId: a.ownerId } : {}) };
  if (bPristine && !aPristine)
    return { ...a, ...(b.ownerId && !a.ownerId ? { ownerId: b.ownerId } : {}) };

  if (a.epoch !== b.epoch) {
    if (a.epoch === DEFAULT_EPOCH) return { ...b };
    if (b.epoch === DEFAULT_EPOCH) return { ...a };
    if (a.epochAt !== b.epochAt) return { ...(a.epochAt > b.epochAt ? a : b) };
    return { ...(a.epoch > b.epoch ? a : b) };
  }

  const pocketById = new Map<string, Pocket>();
  for (const pocket of [...a.pockets, ...b.pockets]) {
    const existing = pocketById.get(pocket.id);
    if (!existing || isNewerPocket(pocket, existing)) pocketById.set(pocket.id, { ...pocket });
  }
  const pockets = finalizePockets(pocketById);

  const byId = new Map<string, Operation>();
  for (const operation of [...a.operations, ...b.operations]) {
    const existing = byId.get(operation.id);
    if (!existing || isNewerOperation(operation, existing)) {
      byId.set(operation.id, operation);
    }
  }

  const operations = reconcileOperations(pockets, [...byId.values()]).sort(compareById);

  return {
    schemaVersion: 1,
    epoch: a.epoch,
    epochAt: Math.max(a.epochAt, b.epochAt),
    pockets,
    operations,
    ...(a.ownerId || b.ownerId ? { ownerId: a.ownerId ?? b.ownerId } : {}),
  };
}

export function ledgerEquals(first: Ledger, second: Ledger): boolean {
  const a = normalizeLedger(first);
  const b = normalizeLedger(second);
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function getActivePockets(ledger: Ledger): Pocket[] {
  return ledger.pockets.filter((pocket) => !pocket.deletedAt);
}

export function getActiveOperations(ledger: Ledger): Operation[] {
  return ledger.operations.filter((operation) => !operation.deletedAt);
}

export function sortOperationsForDisplay(operations: readonly Operation[]): Operation[] {
  return [...operations].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

export function computePocketBalances(ledger: Ledger): Record<PocketId, number> {
  const balances: Record<PocketId, number> = {};
  const activeIds = new Set<PocketId>();
  for (const pocket of ledger.pockets) {
    if (pocket.deletedAt) continue;
    balances[pocket.id] = pocket.initialBalance;
    activeIds.add(pocket.id);
  }

  for (const operation of ledger.operations) {
    if (operation.deletedAt) continue;
    if (activeIds.has(operation.pocketId)) {
      const current = balances[operation.pocketId] ?? 0;
      balances[operation.pocketId] =
        operation.type === 'income' ? current + operation.amount : current - operation.amount;
    }
    if (operation.type === 'transfer' && operation.toPocketId && activeIds.has(operation.toPocketId)) {
      balances[operation.toPocketId] =
        (balances[operation.toPocketId] ?? 0) + operation.amount;
    }
  }

  return balances;
}

export function getTotalBalance(
  balances: Record<PocketId, number>,
  pockets: readonly Pocket[],
): number {
  let total = 0;
  for (const pocket of pockets) {
    if (!pocket.deletedAt) total += balances[pocket.id] ?? 0;
  }
  return total;
}

export function getMonthSummary(
  ledger: Ledger,
  monthPrefix: string,
): { income: number; expense: number } {
  let income = 0;
  let expense = 0;
  for (const operation of ledger.operations) {
    if (operation.deletedAt || !operation.date.startsWith(monthPrefix)) continue;
    if (operation.type === 'income') income += operation.amount;
    if (operation.type === 'expense') expense += operation.amount;
  }
  return { income, expense };
}

function cleanInputCategory(type: OperationType, category: string): string {
  if (type === 'transfer') return 'Перевод';
  return category.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Прочее';
}

export function createOperation(input: OperationInput): Operation {
  const now = Date.now();
  return {
    id: generateId(),
    type: input.type,
    amount: input.amount,
    date: input.date,
    pocketId: input.pocketId,
    ...(input.type === 'transfer' && input.toPocketId ? { toPocketId: input.toPocketId } : {}),
    category: cleanInputCategory(input.type, input.category),
    note: input.note.replace(/\s+/g, ' ').trim().slice(0, 300),
    createdAt: now,
    updatedAt: now,
  };
}

export function updateOperationFromInput(operation: Operation, input: OperationInput): Operation {
  const updatedAt = Math.max(Date.now(), operation.updatedAt + 1);
  return {
    ...operation,
    type: input.type,
    amount: input.amount,
    date: input.date,
    pocketId: input.pocketId,
    toPocketId: input.type === 'transfer' ? input.toPocketId : undefined,
    category: cleanInputCategory(input.type, input.category),
    note: input.note.replace(/\s+/g, ' ').trim().slice(0, 300),
    updatedAt,
  };
}

/* ───────────────────────── Карманы: создание, изменение, удаление ───────────────────────── */

export type PocketNameValidation =
  | { ok: true; name: string }
  | { ok: false; error: string };

export function validatePocketName(
  raw: string,
  pockets: readonly Pocket[],
  excludeId?: PocketId,
): PocketNameValidation {
  const name = cleanPocketName(raw);
  if (!name) return { ok: false, error: 'Введите название кармана.' };
  if (raw.replace(/\s+/g, ' ').trim().length > MAX_POCKET_NAME_LENGTH) {
    return {
      ok: false,
      error: `Название не должно быть длиннее ${MAX_POCKET_NAME_LENGTH} символов.`,
    };
  }
  const normalized = normalizeSearch(name);
  const duplicate = pockets.some(
    (pocket) =>
      !pocket.deletedAt &&
      pocket.id !== excludeId &&
      normalizeSearch(pocket.name) === normalized,
  );
  if (duplicate) return { ok: false, error: 'Карман с таким названием уже есть.' };
  return { ok: true, name };
}

export function addPocket(ledger: Ledger, input: PocketInput): Ledger {
  const now = Date.now();
  const latestCreatedAt = ledger.pockets.reduce(
    (max, pocket) => Math.max(max, pocket.createdAt),
    0,
  );
  const createdAt = Math.max(now, latestCreatedAt + 1);
  const name = cleanPocketName(input.name) || 'Карман';

  const pocket: Pocket = {
    id: `pocket-${generateId()}`,
    name,
    tone: isPocketTone(input.tone) ? input.tone : pickPocketTone(ledger.pockets),
    initialBalance: 0,
    createdAt,
    updatedAt: createdAt,
  };

  return { ...ledger, pockets: sortPockets([...ledger.pockets, pocket]) };
}

export function updatePocket(ledger: Ledger, pocketId: PocketId, input: PocketInput): Ledger {
  const now = Date.now();
  const name = cleanPocketName(input.name);

  return {
    ...ledger,
    pockets: ledger.pockets.map((pocket) =>
      pocket.id === pocketId && !pocket.deletedAt
        ? {
            ...pocket,
            name: name || pocket.name,
            tone: isPocketTone(input.tone) ? input.tone : pocket.tone,
            updatedAt: Math.max(now, pocket.updatedAt + 1),
          }
        : pocket,
    ),
  };
}

export interface PocketUsage {
  /** Число активных операций, где карман — источник или получатель. */
  operationsCount: number;
  /** Текущий баланс кармана в копейках. */
  balance: number;
}

export function getPocketUsage(
  ledger: Ledger,
  pocketId: PocketId,
  balances?: Record<PocketId, number>,
): PocketUsage {
  let operationsCount = 0;
  for (const operation of ledger.operations) {
    if (operation.deletedAt) continue;
    if (operation.pocketId === pocketId || operation.toPocketId === pocketId) {
      operationsCount += 1;
    }
  }
  const computed = balances ?? computePocketBalances(ledger);
  return { operationsCount, balance: computed[pocketId] ?? 0 };
}

export type DeletePocketResult =
  | {
      ok: true;
      ledger: Ledger;
      destinationId?: PocketId;
      movedOperations: number;
    }
  | { ok: false; error: string };

/**
 * Удаляет карман (мягко, надгробием). Если на кармане есть деньги или операции,
 * они переносятся в destinationId: операции меняют карман, начальный остаток
 * прибавляется к остатку получателя, а переводы «в себя» удаляются.
 * Общий баланс при этом не меняется.
 */
export function deletePocket(
  ledger: Ledger,
  pocketId: PocketId,
  destinationId?: PocketId,
): DeletePocketResult {
  const pocket = ledger.pockets.find((item) => item.id === pocketId && !item.deletedAt);
  if (!pocket) return { ok: false, error: 'Карман не найден.' };

  const activePockets = ledger.pockets.filter((item) => !item.deletedAt);
  if (activePockets.length <= 1) {
    return { ok: false, error: 'Нельзя удалить единственный карман.' };
  }

  const usage = getPocketUsage(ledger, pocketId);
  const nonEmpty = usage.operationsCount > 0 || usage.balance !== 0;

  let destination: Pocket | undefined;
  if (nonEmpty) {
    destination = activePockets.find((item) => item.id === destinationId);
    if (!destination) {
      return { ok: false, error: 'Выберите карман, куда перенести остаток и операции.' };
    }
  }

  const now = Date.now();
  const bump = (operation: Operation) => Math.max(now, operation.updatedAt + 1);
  let movedOperations = 0;

  const operations = ledger.operations.map((operation) => {
    if (operation.deletedAt || !destination) return operation;

    const isTransfer = operation.type === 'transfer';
    const hasSource = operation.pocketId === pocketId;
    const hasTarget = isTransfer && operation.toPocketId === pocketId;
    if (!hasSource && !hasTarget) return operation;

    movedOperations += 1;

    if (isTransfer) {
      const other = hasSource ? operation.toPocketId : operation.pocketId;
      if (other === destination.id) {
        // Перевод между удаляемым и целевым карманом после слияния теряет смысл.
        return { ...operation, deletedAt: now, updatedAt: bump(operation) };
      }
      return {
        ...operation,
        pocketId: hasSource ? destination.id : operation.pocketId,
        ...(hasTarget ? { toPocketId: destination.id } : {}),
        updatedAt: bump(operation),
      };
    }

    return { ...operation, pocketId: destination.id, updatedAt: bump(operation) };
  });

  const pockets = ledger.pockets.map((item) => {
    if (item.id === pocketId) {
      return {
        ...item,
        deletedAt: now,
        updatedAt: Math.max(now, item.updatedAt + 1),
        ...(destination ? { mergedInto: destination.id } : {}),
      };
    }
    if (destination && item.id === destination.id && pocket.initialBalance > 0) {
      return {
        ...item,
        initialBalance: item.initialBalance + pocket.initialBalance,
        updatedAt: Math.max(now, item.updatedAt + 1),
      };
    }
    return item;
  });

  return {
    ok: true,
    ledger: { ...ledger, pockets, operations },
    ...(destination ? { destinationId: destination.id } : {}),
    movedOperations,
  };
}

/* ───────────────────────── Экспорт / импорт JSON ───────────────────────── */

export interface ExportFile {
  app: 'money-ledger';
  version: 1;
  exportedAt: string;
  currency: 'RUB';
  amountUnit: 'kopecks';
  pockets: Array<{
    id: PocketId;
    name: string;
    tone: PocketTone;
    initialBalance: number;
    createdAt: number;
    updatedAt: number;
  }>;
  operations: Array<{
    id: string;
    type: OperationType;
    amount: number;
    date: string;
    pocketId: PocketId;
    toPocketId?: PocketId;
    category: string;
    note: string;
    createdAt: number;
    updatedAt: number;
  }>;
}

/** Чистая резервная копия: только активные карманы и операции, без «надгробий» и ownerId. */
export function buildExport(ledger: Ledger, now = new Date()): ExportFile {
  const operations = getActiveOperations(ledger)
    .slice()
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .map((operation) => ({
      id: operation.id,
      type: operation.type,
      amount: operation.amount,
      date: operation.date,
      pocketId: operation.pocketId,
      ...(operation.toPocketId ? { toPocketId: operation.toPocketId } : {}),
      category: operation.category,
      note: operation.note,
      createdAt: operation.createdAt,
      updatedAt: operation.updatedAt,
    }));

  return {
    app: 'money-ledger',
    version: 1,
    exportedAt: now.toISOString(),
    currency: 'RUB',
    amountUnit: 'kopecks',
    pockets: getActivePockets(ledger).map(
      ({ id, name, tone, initialBalance, createdAt, updatedAt }) => ({
        id,
        name,
        tone,
        initialBalance,
        createdAt,
        updatedAt,
      }),
    ),
    operations,
  };
}

export type ImportResult =
  | { ok: true; ledger: Ledger; importedCount: number; skippedCount: number }
  | { ok: false; error: string };

export function parseImportFile(text: string): ImportResult {
  if (text.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: 'Файл слишком большой (максимум 2 МБ).' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Файл не является корректным JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Неверный формат файла резервной копии.' };
  }

  const file = parsed as Record<string, unknown>;
  if (file.app !== 'money-ledger') {
    return { ok: false, error: 'Это не резервная копия приложения «Кошелёк».' };
  }
  if (file.version !== 1) {
    return { ok: false, error: 'Неподдерживаемая версия резервной копии.' };
  }
  if (!Array.isArray(file.pockets) || !Array.isArray(file.operations)) {
    return { ok: false, error: 'В файле нет списка карманов или операций.' };
  }

  const rawOperations = file.operations as unknown[];
  if (rawOperations.length > MAX_OPERATIONS) {
    return { ok: false, error: 'Слишком много операций в файле (максимум 50 000).' };
  }

  const activeRaw: unknown[] = [];
  let skippedCount = 0;
  for (const raw of rawOperations) {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const deletedAt = (raw as Record<string, unknown>).deletedAt;
      if (typeof deletedAt === 'number' && deletedAt > 0) {
        skippedCount += 1;
        continue;
      }
    }
    activeRaw.push(raw);
  }

  // Карманы из файла (включая пользовательские); старый формат без tone/createdAt тоже читается.
  const normalized = normalizeLedger({
    schemaVersion: 1,
    epoch: newEpoch(),
    epochAt: Date.now(),
    pockets: file.pockets,
    operations: activeRaw,
  });

  if (!normalized) {
    return { ok: false, error: 'Не удалось прочитать данные из файла.' };
  }

  skippedCount += activeRaw.length - normalized.operations.length;

  return {
    ok: true,
    ledger: normalized,
    importedCount: normalized.operations.length,
    skippedCount,
  };
}
