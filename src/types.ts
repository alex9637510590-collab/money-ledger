export const POCKET_TONES = ['lime', 'violet', 'sky', 'amber', 'rose', 'teal'] as const;

export type PocketTone = (typeof POCKET_TONES)[number];
export type OperationType = 'income' | 'expense' | 'transfer';

/**
 * Идентификатор кармана. Стандартные: printer, reserve, dad;
 * новые карманы получают id вида pocket-<uuid>.
 */
export type PocketId = string;

export interface Pocket {
  id: PocketId;
  name: string;
  tone: PocketTone;
  /** Начальный остаток кармана в копейках. */
  initialBalance: number;
  /** Метка создания (мс): задаёт порядок карманов, у стандартных — 0. */
  createdAt: number;
  /** Время последнего изменения (мс) — для слияния с облаком. */
  updatedAt: number;
  /** Мягкое удаление: карман остаётся в данных, чтобы не «воскресать» при синхронизации. */
  deletedAt?: number;
  /** Для удалённого кармана: куда перенесены его операции и остаток. */
  mergedInto?: PocketId;
}

export interface Operation {
  id: string;
  type: OperationType;
  /** Положительная сумма в копейках. */
  amount: number;
  /** Локальная дата операции в формате YYYY-MM-DD. */
  date: string;
  /** Для дохода/расхода — карман операции, для перевода — карман-источник. */
  pocketId: PocketId;
  /** Только для перевода — карман-получатель. */
  toPocketId?: PocketId;
  category: string;
  note: string;
  createdAt: number;
  updatedAt: number;
  /** Мягкое удаление: запись остаётся для корректной синхронизации. */
  deletedAt?: number;
}

export interface Ledger {
  schemaVersion: 1;
  /**
   * Поколение данных. 'default' — обычная жизнь; новый уникальный epoch создаётся
   * при импорте/сбросе, чтобы заменить данные и в облаке, и на других устройствах.
   */
  epoch: string;
  epochAt: number;
  pockets: Pocket[];
  operations: Operation[];
  /** id пользователя Supabase, к которому привязан этот локальный набор данных. */
  ownerId?: string;
}

export interface OperationInput {
  type: OperationType;
  amount: number;
  date: string;
  pocketId: PocketId;
  toPocketId?: PocketId;
  category: string;
  note: string;
}

export interface PocketInput {
  name: string;
  tone: PocketTone;
}

export type PeriodFilter = 'all' | 'month' | '30d';
export type TypeFilter = 'all' | OperationType;

export interface Filters {
  query: string;
  type: TypeFilter;
  period: PeriodFilter;
  /** 'all' или id кармана. */
  pocketId: string;
  category: 'all' | string;
}
