import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Ledger } from '../types';
import {
  createDefaultLedger,
  ledgerEquals,
  mergeLedgers,
  normalizeLedger,
} from './ledger';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

/**
 * Облако включается только если при сборке заданы обе env-переменные.
 * Ключи не захардкожены; используется только публичный anon key.
 */
export const cloudConfigured = Boolean(
  supabaseUrl && supabaseAnonKey && /^https?:\/\//i.test(supabaseUrl),
);

export const supabase: SupabaseClient | null = cloudConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'money-ledger:auth',
      },
    })
  : null;

export interface RemoteLedger {
  ledger: Ledger;
  updatedAt: number;
}

interface LedgerRow {
  data: unknown;
  updated_at: number | string;
}

export async function fetchRemoteLedger(
  client: SupabaseClient,
  userId: string,
): Promise<RemoteLedger | null> {
  const { data, error } = await client
    .from('ledgers')
    .select('data, updated_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const row = data as LedgerRow;
  const ledger = normalizeLedger(row.data);
  const updatedAt = Number(row.updated_at);
  if (!ledger || !Number.isFinite(updatedAt)) {
    throw new Error('REMOTE_CORRUPT');
  }
  return { ledger, updatedAt };
}

const MAX_SYNC_ATTEMPTS = 6;

export interface SyncResult {
  ledger: Ledger;
  updatedAt: number;
}

/**
 * Один цикл синхронизации: прочитать облако → объединить с локальной копией →
 * записать, только если объединённая версия отличается от облачной.
 * Оптимистичная блокировка по updated_at защищает от параллельной перезаписи.
 */
export async function pushPullOnce(
  client: SupabaseClient,
  userId: string,
  localInput: Ledger,
): Promise<SyncResult> {
  const local = normalizeLedger(localInput) ?? createDefaultLedger();
  if (local.ownerId && local.ownerId !== userId) {
    throw new Error('OWNER_MISMATCH');
  }

  for (let attempt = 0; attempt < MAX_SYNC_ATTEMPTS; attempt += 1) {
    const remote = await fetchRemoteLedger(client, userId);

    if (!remote) {
      const ledger: Ledger = { ...local, ownerId: userId };
      const updatedAt = Date.now();
      const { error } = await client.from('ledgers').insert({
        user_id: userId,
        data: ledger,
        updated_at: updatedAt,
      });
      if (error) {
        if ((error as { code?: string }).code === '23505') continue; // параллельная вставка
        throw error;
      }
      return { ledger, updatedAt };
    }

    const merged: Ledger = { ...mergeLedgers(local, remote.ledger), ownerId: userId };

    if (ledgerEquals(merged, remote.ledger)) {
      return { ledger: merged, updatedAt: remote.updatedAt };
    }

    const updatedAt = Math.max(Date.now(), remote.updatedAt + 1);
    const { data, error } = await client
      .from('ledgers')
      .update({ data: merged, updated_at: updatedAt })
      .eq('user_id', userId)
      .eq('updated_at', remote.updatedAt)
      .select('updated_at')
      .maybeSingle();

    if (error) throw error;
    if (!data) continue; // кто-то записал одновременно — читаем заново и объединяем

    return { ledger: merged, updatedAt };
  }

  throw new Error('CONFLICT_RETRY');
}

interface ErrorLike {
  message?: string;
  code?: string;
  error_description?: string;
  name?: string;
}

/** Переводит ошибки Supabase/сети в понятные сообщения на русском. */
export function describeCloudError(error: unknown): string {
  const value = (error ?? {}) as ErrorLike;
  const raw = value.message || value.error_description || (typeof error === 'string' ? error : '');
  const code = value.code ?? '';
  const message = raw.toLowerCase();

  if (message.includes('remote_corrupt')) {
    return 'В облаке повреждены данные. Локальная копия не изменена — сделайте экспорт JSON.';
  }
  if (message.includes('owner_mismatch')) {
    return 'Этот браузер уже синхронизирован с другим аккаунтом. Выберите, какие данные использовать.';
  }
  if (message.includes('conflict_retry')) {
    return 'Не удалось записать из-за одновременных изменений. Попробуйте синхронизировать ещё раз.';
  }

  if (
    code === 'invalid_credentials' ||
    message.includes('invalid login credentials')
  ) {
    return 'Неверный email или пароль.';
  }
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return 'Email не подтверждён. Перейдите по ссылке из письма или отключите Confirm email в Supabase.';
  }
  if (
    code === 'user_already_exists' ||
    code === 'user_already_registered' ||
    message.includes('user already registered') ||
    message.includes('already been registered')
  ) {
    return 'Этот email уже зарегистрирован. Войдите в аккаунт.';
  }
  if (code === 'weak_password' || message.includes('password should be at least')) {
    return 'Пароль слишком короткий — минимум 6 символов.';
  }
  if (code === 'email_address_invalid' || message.includes('unable to validate email') || message.includes('invalid email')) {
    return 'Проверьте правильность email.';
  }
  if (
    code === 'over_email_send_rate_limit' ||
    code === 'over_request_rate_limit' ||
    message.includes('rate limit') ||
    message.includes('too many requests')
  ) {
    return 'Слишком много попыток. Подождите минуту и повторите.';
  }
  if (code === 'signup_disabled' || message.includes('signups not allowed')) {
    return 'Регистрация отключена в настройках Supabase.';
  }

  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    (message.includes('ledgers') && (message.includes('schema cache') || message.includes('does not exist')))
  ) {
    return 'В Supabase нет таблицы public.ledgers. Выполните SQL из файла supabase/schema.sql.';
  }
  if (code === '42501' || message.includes('row-level security')) {
    return 'Доступ запрещён политиками RLS. Проверьте SQL из файла supabase/schema.sql.';
  }
  if (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('load failed') ||
    message.includes('fetch failed') ||
    message.includes('network request failed')
  ) {
    return 'Нет связи с облаком. Проверьте интернет — изменения сохранены на устройстве.';
  }

  return raw || 'Неизвестная ошибка облака.';
}
