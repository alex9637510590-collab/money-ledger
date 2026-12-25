import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Ledger } from '../types';
import {
  createDefaultLedger,
  ledgerEquals,
  mergeLedgers,
  newEpoch,
} from '../lib/ledger';
import {
  cloudConfigured,
  describeCloudError,
  fetchRemoteLedger,
  pushPullOnce,
  supabase,
} from '../lib/cloud';

export type CloudStatus =
  | 'disabled'
  | 'loading'
  | 'signed_out'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'error'
  | 'conflict';

export interface AuthResult {
  ok: boolean;
  error?: string;
  message?: string;
}

export interface CloudController {
  configured: boolean;
  status: CloudStatus;
  email: string | null;
  lastSyncedAt: number | null;
  error: string | null;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string) => Promise<AuthResult>;
  signOut: () => Promise<AuthResult>;
  syncNow: () => Promise<void>;
  resolveConflict: (mode: 'remote' | 'local') => Promise<void>;
}

interface UseCloudSyncOptions {
  ledger: Ledger;
  setLedger: Dispatch<SetStateAction<Ledger>>;
  notify: (message: string) => void;
}

interface SyncOptions {
  manual?: boolean;
}

export function useCloudSync({
  ledger,
  setLedger,
  notify,
}: UseCloudSyncOptions): CloudController {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<CloudStatus>(cloudConfigured ? 'loading' : 'disabled');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ledgerRef = useRef(ledger);
  const sessionRef = useRef<Session | null>(null);
  const syncingRef = useRef(false);
  const pendingRef = useRef(false);
  const pendingManualRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    ledgerRef.current = ledger;
  }, [ledger]);

  // Инициализация сессии и подписка на вход/выход.
  useEffect(() => {
    if (!supabase) return;

    let cancelled = false;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) return;
        const next = data.session ?? null;
        sessionRef.current = next;
        setSession(next);
        if (next) {
          setStatus((prev) => (prev === 'conflict' ? prev : 'syncing'));
        } else {
          setStatus('signed_out');
        }
      })
      .catch(() => {
        if (cancelled) return;
        setStatus('error');
        setError('Не удалось проверить вход в облако. Проверьте интернет.');
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (cancelled) return;
      sessionRef.current = nextSession;
      setSession(nextSession);

      if (nextSession) {
        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
          setStatus((prev) => (prev === 'conflict' ? prev : 'syncing'));
          setError(null);
        }
      } else if (event === 'SIGNED_OUT') {
        setStatus('signed_out');
        setError(null);
        setLastSyncedAt(null);
      }
    });

    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, []);

  const runSync = useCallback(
    (options: SyncOptions = {}): Promise<void> => {
      const execute = async (manualRequest: boolean): Promise<void> => {
        if (!supabase) return;

        if (!sessionRef.current?.user) {
          if (manualRequest) notify('Сначала войдите в облачный аккаунт.');
          return;
        }

        if (syncingRef.current) {
          pendingRef.current = true;
          if (manualRequest) pendingManualRef.current = true;
          return;
        }

        syncingRef.current = true;
        let manualFlag = manualRequest;

        try {
          for (;;) {
            pendingRef.current = false;
            const user = sessionRef.current?.user;
            if (!user) break;

            const local = ledgerRef.current;
            if (local.ownerId && local.ownerId !== user.id) {
              setStatus('conflict');
              setError('Этот браузер уже синхронизирован с другим аккаунтом. Выберите, какие данные использовать.');
              break;
            }

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              setStatus('offline');
              setError('Нет сети. Изменения сохранены на устройстве и отправятся в облако позже.');
              break;
            }

            setStatus('syncing');
            setError(null);

            const result = await pushPullOnce(supabase, user.id, local);
            if (!mountedRef.current) return;

            // Объединяем с актуальным локальным состоянием: если пользователь
            // успел что-то добавить во время запроса, это не потеряется.
            setLedger((prev) => {
              if (prev.ownerId && prev.ownerId !== user.id) return prev;
              const next: Ledger = {
                ...mergeLedgers(prev, result.ledger),
                ownerId: user.id,
              };
              return ledgerEquals(next, prev) ? prev : next;
            });

            setLastSyncedAt(Date.now());
            setStatus('synced');
            setError(null);

            if (manualFlag) {
              notify('Синхронизировано');
              manualFlag = false;
            }

            if (!pendingRef.current) break;
          }
        } catch (caught) {
          if (!mountedRef.current) return;
          const message = describeCloudError(caught);
          const isOwnerMismatch =
            caught instanceof Error && caught.message === 'OWNER_MISMATCH';
          setStatus(isOwnerMismatch ? 'conflict' : 'error');
          setError(message);
          if (manualFlag) notify(message);
        } finally {
          syncingRef.current = false;
          if (pendingRef.current && mountedRef.current) {
            const nextManual = pendingManualRef.current;
            pendingManualRef.current = false;
            pendingRef.current = false;
            queueMicrotask(() => {
              void execute(nextManual);
            });
          }
        }
      };

      return execute(Boolean(options.manual));
    },
    [notify, setLedger],
  );

  // Автосинхронизация: после локальных изменений (с небольшой задержкой)
  // и сразу после входа в аккаунт.
  useEffect(() => {
    if (!supabase || !session?.user) return;
    const timer = window.setTimeout(() => {
      void runSync();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [ledger, session?.user?.id, runSync]);

  // Догоняющая синхронизация: возврат в приложение, появление сети, раз в минуту.
  useEffect(() => {
    if (!supabase || !session?.user) return;

    const handleOnline = () => {
      void runSync();
    };
    const handleOffline = () => {
      if (!syncingRef.current && mountedRef.current) {
        setStatus('offline');
        setError('Нет сети. Изменения сохранены на устройстве и отправятся в облако позже.');
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void runSync();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void runSync();
    }, 60_000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(interval);
    };
  }, [session?.user?.id, runSync]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    if (!supabase) return { ok: false, error: 'Облако не настроено.' };
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (authError) return { ok: false, error: describeCloudError(authError) };
      return { ok: true };
    } catch (caught) {
      return { ok: false, error: describeCloudError(caught) };
    }
  }, []);

  const signUp = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    if (!supabase) return { ok: false, error: 'Облако не настроено.' };
    try {
      const { data, error: authError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
      });
      if (authError) return { ok: false, error: describeCloudError(authError) };
      if (!data.session) {
        return {
          ok: true,
          message:
            'Аккаунт создан. Подтвердите email по ссылке из письма, затем войдите. Совет: для личного проекта можно отключить Confirm email в Supabase.',
        };
      }
      return { ok: true };
    } catch (caught) {
      return { ok: false, error: describeCloudError(caught) };
    }
  }, []);

  const signOut = useCallback(async (): Promise<AuthResult> => {
    if (!supabase) return { ok: true };
    try {
      const { error: authError } = await supabase.auth.signOut();
      if (authError) {
        // Нет сети — выходим хотя бы локально, чтобы можно было сменить аккаунт.
        const { error: localError } = await supabase.auth.signOut({ scope: 'local' });
        if (localError) return { ok: false, error: describeCloudError(localError) };
      }
      return { ok: true };
    } catch (caught) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
        return { ok: true };
      } catch {
        return { ok: false, error: describeCloudError(caught) };
      }
    }
  }, []);

  const resolveConflict = useCallback(
    async (mode: 'remote' | 'local'): Promise<void> => {
      if (!supabase) return;
      const user = sessionRef.current?.user;
      if (!user) return;

      setStatus('syncing');
      setError(null);

      try {
        if (mode === 'remote') {
          const remote = await fetchRemoteLedger(supabase, user.id);
          if (!mountedRef.current) return;
          if (remote) {
            setLedger({ ...remote.ledger, ownerId: user.id });
            setLastSyncedAt(Date.now());
            setStatus('synced');
            notify('Загружены данные из облака');
          } else {
            setLedger(createDefaultLedger(user.id));
            setStatus('syncing');
            notify('В облаке пока нет данных — загружаю чистый старт');
          }
        } else {
          // Локальные данные объявляются новым поколением и заменяют облако.
          setLedger((prev) => ({
            ...prev,
            ownerId: user.id,
            epoch: newEpoch(),
            epochAt: Date.now(),
          }));
          setStatus('syncing');
          notify('Локальные данные загружаются в аккаунт');
        }
      } catch (caught) {
        if (!mountedRef.current) return;
        const message = describeCloudError(caught);
        setStatus('error');
        setError(message);
        notify(message);
      }
    },
    [notify, setLedger],
  );

  const syncNow = useCallback(async (): Promise<void> => {
    await runSync({ manual: true });
  }, [runSync]);

  return {
    configured: cloudConfigured,
    status,
    email: session?.user?.email ?? null,
    lastSyncedAt,
    error,
    signIn,
    signUp,
    signOut,
    syncNow,
    resolveConflict,
  };
}
