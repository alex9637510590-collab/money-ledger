-- «Кошелёк» — схема облачной синхронизации для Supabase.
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run.
-- Скрипт идемпотентен: его можно безопасно запускать повторно.

create table if not exists public.ledgers (
  -- Один кошелёк на пользователя. При удалении аккаунта запись удаляется каскадно.
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Весь документ кошелька (карманы, операции, epoch) одним JSON.
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  -- Время последнего изменения (мс), использует клиент для оптимистичной блокировки.
  updated_at bigint not null check (updated_at >= 0),
  created_at timestamptz not null default now()
);

comment on table public.ledgers is
  'Личный кошелёк «Кошелёк»: один JSON-документ на пользователя; доступ ограничен RLS.';

-- Доступ к таблице нужен только вошедшим пользователям.
-- Анонимная роль (anon key без входа) не должна читать или менять записи.
revoke all on table public.ledgers from anon;
grant select, insert, update on table public.ledgers to authenticated;

alter table public.ledgers enable row level security;

-- Пользователь видит только свою строку.
drop policy if exists "ledgers_select_own" on public.ledgers;
create policy "ledgers_select_own"
  on public.ledgers
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Пользователь может создать строку только для себя.
drop policy if exists "ledgers_insert_own" on public.ledgers;
create policy "ledgers_insert_own"
  on public.ledgers
  for insert
  to authenticated
  with check (auth.uid() = user_id);

-- Пользователь может обновлять только свою строку и не может «переписать» её на другого.
drop policy if exists "ledgers_update_own" on public.ledgers;
create policy "ledgers_update_own"
  on public.ledgers
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Политика на delete намеренно не создаётся: приложение никогда не удаляет строки.
-- Удалить запись можно только через удаление пользователя (on delete cascade) или из SQL Editor.

-- Проверка после применения (выполните отдельно, если хотите убедиться):
--   select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename = 'ledgers';
--   select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'ledgers';
-- Ожидается rowsecurity = true и три политики: SELECT, INSERT, UPDATE.
