export const POCKET_IDS = ['printer', 'reserve', 'dad'] as const;

export type PocketId = (typeof POCKET_IDS)[number];
export type PocketTone = 'lime' | 'violet' | 'sky';
export type OperationType = 'income' | 'expense' | 'transfer';

export interface Pocket {
  id: PocketId;
  name: string;
  tone: PocketTone;
  /** Начальный остаток кармана в копейках. */
  initialBalance: number;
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

export type PeriodFilter = 'all' | 'month' | '30d';
export type TypeFilter = 'all' | OperationType;

export interface Filters {
  query: string;
  type: TypeFilter;
  period: PeriodFilter;
  pocketId: 'all' | PocketId;
  category: 'all' | string;
}
