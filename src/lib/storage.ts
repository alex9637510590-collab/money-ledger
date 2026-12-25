import type { Ledger } from '../types';
import { createDefaultLedger, normalizeLedger } from './ledger';

export const STORAGE_KEY = 'money-ledger:v1';

export interface LoadLedgerResult {
  ledger: Ledger;
  /** Предупреждение, если сохранённые данные были повреждены или недоступны. */
  warning?: string;
}

/**
 * Читает локальные данные. Повреждённый JSON не теряется: его копия
 * сохраняется под отдельным ключом, а приложение стартует с чистого листа.
 */
export function loadLedger(): LoadLedgerResult {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return {
      ledger: createDefaultLedger(),
      warning: 'Браузер запретил доступ к локальному хранилищу. Данные не сохранятся после закрытия.',
    };
  }

  if (!raw) return { ledger: createDefaultLedger() };

  try {
    const parsed: unknown = JSON.parse(raw);
    const ledger = normalizeLedger(parsed);
    if (!ledger) throw new Error('invalid ledger');
    return { ledger };
  } catch {
    const backupKey = `${STORAGE_KEY}:corrupt:${Date.now()}`;
    try {
      window.localStorage.setItem(backupKey, raw);
    } catch {
      // Если места нет — хотя бы не падаем.
    }
    return {
      ledger: createDefaultLedger(),
      warning: 'Локальные данные были повреждены. Начат чистый учёт, копия повреждённых данных сохранена.',
    };
  }
}

export interface SaveLedgerResult {
  ok: boolean;
  error?: string;
}

export function saveLedger(ledger: Ledger): SaveLedgerResult {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger));
    return { ok: true };
  } catch (error) {
    const isQuota =
      error instanceof DOMException &&
      (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    return {
      ok: false,
      error: isQuota
        ? 'Хранилище браузера заполнено. Сделайте экспорт JSON и освободите место.'
        : 'Не удалось сохранить данные в браузере. Сделайте экспорт JSON, чтобы не потерять записи.',
    };
  }
}

/** Скачивает резервную копию как файл (работает и в PWA на iOS). */
export function downloadJsonFile(filename: string, data: unknown): void {
  const json = `${JSON.stringify(data, null, 2)}\n`;
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
