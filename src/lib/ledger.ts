import {
  POCKET_IDS,
  type Ledger,
  type Operation,
  type OperationInput,
  type OperationType,
  type Pocket,
  type PocketId,
  type PocketTone,
} from '../types';
import { isValidISODate } from './dates';

/** 62 500 ₽ в копейках. */
export const START_BALANCE = 6_250_000;
export const DEFAULT_EPOCH = 'default';
export const MAX_IMPORT_BYTES = 2_000_000;
const MAX_OPERATIONS = 50_000;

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

export function isPocketId(value: unknown): value is PocketId {
  return typeof value === 'string' && (POCKET_IDS as readonly string[]).includes(value);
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

export function pocketName(id: PocketId | string): string {
  const found = DEFAULT_POCKETS.find((pocket) => pocket.id === id);
  return found?.name ?? 'Карман';
}

function defaultPockets(): Pocket[] {
  return DEFAULT_POCKETS.map((pocket) => ({ ...pocket }));
}

function clonePockets(pockets: readonly Pocket[]): Pocket[] {
  return pockets.map((pocket) => ({ ...pocket }));
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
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

function normalizeOperation(raw: unknown): Operation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;

  const type = value.type;
  if (type !== 'income' && type !== 'expense' && type !== 'transfer') return null;

  const amount = value.amount;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return null;

  const date = value.date;
  if (typeof date !== 'string' || !isValidISODate(date)) return null;

  const pocketId = value.pocketId;
  if (!isPocketId(pocketId)) return null;

  let toPocketId: PocketId | undefined;
  if (type === 'transfer') {
    if (!isPocketId(value.toPocketId) || value.toPocketId === pocketId) return null;
    toPocketId = value.toPocketId;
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
 * отбрасывает битые операции, фиксирует порядок карманов и операций.
 */
export function normalizeLedger(raw: unknown): Ledger | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;

  if (value.schemaVersion !== undefined && value.schemaVersion !== 1) return null;
  if (!Array.isArray(value.pockets) || !Array.isArray(value.operations)) return null;

  const importedBalances = new Map<PocketId, number>();
  for (const rawPocket of value.pockets) {
    if (!rawPocket || typeof rawPocket !== 'object') continue;
    const pocket = rawPocket as Record<string, unknown>;
    if (
      isPocketId(pocket.id) &&
      typeof pocket.initialBalance === 'number' &&
      Number.isSafeInteger(pocket.initialBalance) &&
      pocket.initialBalance >= 0
    ) {
      importedBalances.set(pocket.id, pocket.initialBalance);
    }
  }

  const pockets: Pocket[] = DEFAULT_POCKETS.map((definition) => ({
    ...definition,
    initialBalance: importedBalances.get(definition.id) ?? definition.initialBalance,
  }));

  const byId = new Map<string, Operation>();
  for (const rawOperation of value.operations) {
    const operation = normalizeOperation(rawOperation);
    if (!operation) continue;
    const existing = byId.get(operation.id);
    if (!existing || isNewerOperation(operation, existing)) {
      byId.set(operation.id, operation);
    }
  }

  const operations = [...byId.values()].sort(compareById);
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

/** Свежий нетронутый набор данных (ни одной операции, включая удалённые). */
export function isPristine(ledger: Ledger): boolean {
  return (
    ledger.epoch === DEFAULT_EPOCH &&
    ledger.operations.length === 0 &&
    ledger.pockets.every((pocket) => {
      const definition = DEFAULT_POCKETS.find((item) => item.id === pocket.id);
      return !definition || definition.initialBalance === pocket.initialBalance;
    })
  );
}

/**
 * Детерминированное объединение двух копий (local + облако).
 * - Обычные операции объединяются по id, побеждает более поздняя версия (updatedAt).
 * - Удаления — это «надгробия» (deletedAt), поэтому не воскресают.
 * - Импорт/сброс создаёт новый epoch и полностью заменяет старые данные.
 * - Свежее устройство без операций всегда принимает данные из облака.
 */
export function mergeLedgers(first: Ledger, second: Ledger): Ledger {
  const a = normalizeLedger(first) ?? createDefaultLedger();
  const b = normalizeLedger(second) ?? createDefaultLedger();
  const aPristine = isPristine(a);
  const bPristine = isPristine(b);

  if (aPristine && !bPristine) return { ...b, ...(a.ownerId && !b.ownerId ? { ownerId: a.ownerId } : {}) };
  if (bPristine && !aPristine) return { ...a, ...(b.ownerId && !a.ownerId ? { ownerId: b.ownerId } : {}) };

  if (a.epoch !== b.epoch) {
    if (a.epoch === DEFAULT_EPOCH) return { ...b };
    if (b.epoch === DEFAULT_EPOCH) return { ...a };
    if (a.epochAt !== b.epochAt) return { ...(a.epochAt > b.epochAt ? a : b) };
    return { ...(a.epoch > b.epoch ? a : b) };
  }

  const byId = new Map<string, Operation>();
  for (const operation of [...a.operations, ...b.operations]) {
    const existing = byId.get(operation.id);
    if (!existing || isNewerOperation(operation, existing)) {
      byId.set(operation.id, operation);
    }
  }

  const operations = [...byId.values()].sort(compareById);
  const pocketsSource = a.epochAt >= b.epochAt ? a : b;

  return {
    schemaVersion: 1,
    epoch: a.epoch,
    epochAt: Math.max(a.epochAt, b.epochAt),
    pockets: clonePockets(pocketsSource.pockets),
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
  const balances = {} as Record<PocketId, number>;
  for (const pocket of ledger.pockets) balances[pocket.id] = pocket.initialBalance;

  for (const operation of ledger.operations) {
    if (operation.deletedAt) continue;
    if (operation.type === 'income') {
      balances[operation.pocketId] = (balances[operation.pocketId] ?? 0) + operation.amount;
    } else if (operation.type === 'expense') {
      balances[operation.pocketId] = (balances[operation.pocketId] ?? 0) - operation.amount;
    } else if (operation.type === 'transfer') {
      balances[operation.pocketId] = (balances[operation.pocketId] ?? 0) - operation.amount;
      if (operation.toPocketId) {
        balances[operation.toPocketId] = (balances[operation.toPocketId] ?? 0) + operation.amount;
      }
    }
  }

  return balances;
}

export function getTotalBalance(balances: Record<PocketId, number>): number {
  return POCKET_IDS.reduce((total, id) => total + (balances[id] ?? 0), 0);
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

/* ───────────────────────── Экспорт / импорт JSON ───────────────────────── */

export interface ExportFile {
  app: 'money-ledger';
  version: 1;
  exportedAt: string;
  currency: 'RUB';
  amountUnit: 'kopecks';
  pockets: Array<{ id: PocketId; name: string; initialBalance: number }>;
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

/** Чистая резервная копия: без «надгробий», ownerId и внутреннего epoch. */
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
    pockets: ledger.pockets.map(({ id, name, initialBalance }) => ({ id, name, initialBalance })),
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

  const rawPockets = file.pockets as unknown[];
  const pockets: Pocket[] = DEFAULT_POCKETS.map((definition) => {
    const found = rawPockets.find(
      (item): item is Record<string, unknown> =>
        !!item && typeof item === 'object' && (item as Record<string, unknown>).id === definition.id,
    );
    const balance = found?.initialBalance;
    return {
      ...definition,
      initialBalance:
        typeof balance === 'number' && Number.isSafeInteger(balance) && balance >= 0
          ? balance
          : definition.initialBalance,
    };
  });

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

  const normalized = normalizeLedger({
    schemaVersion: 1,
    epoch: newEpoch(),
    epochAt: Date.now(),
    pockets,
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
