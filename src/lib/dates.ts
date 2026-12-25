/** Локальная дата в формате YYYY-MM-DD (не UTC — иначе вечером будет «завтра»). */
export function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return false;
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

/** Локальная дата на N дней раньше сегодняшней. */
export function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return toISODate(date);
}

export function currentMonthPrefix(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** «2026-12-25» → «25 декабря» / «25 декабря 2025 г.» */
export function formatDayLabel(iso: string, now = new Date()): string {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return iso;

  const date = new Date(year, month - 1, day);
  const today = toISODate(now);
  const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterday = toISODate(yesterdayDate);

  const base = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
  }).format(date);

  const withYear = year === now.getFullYear() ? base : `${base} ${year} г.`;

  if (iso === today) return `Сегодня, ${withYear}`;
  if (iso === yesterday) return `Вчера, ${withYear}`;
  return withYear;
}

/** Название текущего месяца в предложном падеже: «за декабрь». */
export function currentMonthLabel(now = new Date()): string {
  return new Intl.DateTimeFormat('ru-RU', { month: 'long' }).format(now);
}
