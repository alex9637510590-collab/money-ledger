const numberFormatter = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** 6250000 → «62 500» (без знака валюты). */
export function formatAmount(kopecks: number): string {
  return numberFormatter.format(kopecks / 100);
}

/** 6250000 → «62 500 ₽». Отрицательные значения — с типографским минусом. */
export function formatRub(kopecks: number): string {
  const formatted = formatAmount(kopecks);
  return `${formatted.startsWith('-') ? `−${formatted.slice(1)}` : formatted} ₽`;
}

/** Сумма со знаком для списка операций: «+ 1 000 ₽», «− 350 ₽». */
export function formatSignedRub(kopecks: number, sign: 'plus' | 'minus' | 'none'): string {
  const prefix = sign === 'plus' ? '+' : sign === 'minus' ? '−' : '';
  return `${prefix}${prefix ? ' ' : ''}${formatAmount(kopecks)} ₽`;
}

/**
 * Разбирает введённую сумму в копейки без плавающей арифметики.
 * Понимает «12 500,50», «12500.5», «1 000». Возвращает null для некорректного ввода.
 */
export function parseAmountToKopecks(raw: string): number | null {
  const cleaned = raw
    .replace(/[\s\u00A0\u202F₽]/g, '')
    .replace(',', '.')
    .trim();

  if (!/^\d{1,12}(\.\d{1,2})?$/.test(cleaned)) return null;

  const [whole = '', fraction = ''] = cleaned.split('.');
  const kopecks = Number(whole) * 100 + Number(`${fraction}00`.slice(0, 2));

  if (!Number.isSafeInteger(kopecks) || kopecks <= 0) return null;
  return kopecks;
}

/** 1250050 → «12500,5» — для повторного заполнения поля ввода. */
export function kopecksToInput(kopecks: number): string {
  return (kopecks / 100).toFixed(2).replace(/\.00$/, '').replace('.', ',');
}
