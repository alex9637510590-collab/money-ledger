import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Operation, OperationInput, OperationType, Pocket, PocketId } from '../types';
import { isValidISODate, todayISO } from '../lib/dates';
import { formatRub, kopecksToInput, parseAmountToKopecks } from '../lib/money';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

export type OperationSheetState =
  | { kind: 'new'; type: OperationType }
  | { kind: 'edit'; operation: Operation };

interface OperationSheetProps {
  state: OperationSheetState;
  pockets: Pocket[];
  onClose: () => void;
  onSave: (input: OperationInput, editingId?: string) => void;
  onDelete: (id: string) => void;
}

const TYPE_OPTIONS: Array<{ value: OperationType; label: string }> = [
  { value: 'income', label: 'Доход' },
  { value: 'expense', label: 'Расход' },
  { value: 'transfer', label: 'Перевод' },
];

const CATEGORY_PRESETS: Record<'income' | 'expense', readonly string[]> = {
  expense: ['Материалы', 'Печать', 'Доставка', 'Еда', 'Транспорт', 'Связь', 'Дом', 'Здоровье', 'Прочее'],
  income: ['Заказ', 'Оплата', 'Возврат', 'Подарок', 'Прочее'],
};

interface FormErrors {
  amount?: string;
  general?: string;
}

export function OperationSheet({
  state,
  pockets,
  onClose,
  onSave,
  onDelete,
}: OperationSheetProps) {
  const editing = state.kind === 'edit' ? state.operation : null;
  const initialType: OperationType = state.kind === 'edit' ? state.operation.type : state.type;
  const initialPocket: PocketId = editing?.pocketId ?? pockets[0]?.id ?? 'printer';
  const initialTarget: PocketId =
    editing?.toPocketId ??
    pockets.find((pocket) => pocket.id !== initialPocket)?.id ??
    initialPocket;
  const canTransfer = pockets.length >= 2;

  const formId = useId();
  const amountInputRef = useRef<HTMLInputElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deleteLinkRef = useRef<HTMLButtonElement>(null);
  const restoreDeleteFocus = useRef(false);

  const [type, setType] = useState<OperationType>(initialType);
  const [amountRaw, setAmountRaw] = useState(editing ? kopecksToInput(editing.amount) : '');
  const [date, setDate] = useState(editing?.date ?? todayISO());
  const [pocketId, setPocketId] = useState<PocketId>(initialPocket);
  const [toPocketId, setToPocketId] = useState<PocketId>(initialTarget);
  const [category, setCategory] = useState(
    editing && editing.category !== 'Перевод' ? editing.category : '',
  );
  const [note, setNote] = useState(editing?.note ?? '');
  const [errors, setErrors] = useState<FormErrors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (confirmDelete) {
      restoreDeleteFocus.current = true;
      cancelDeleteRef.current?.focus();
    } else if (restoreDeleteFocus.current) {
      restoreDeleteFocus.current = false;
      deleteLinkRef.current?.focus();
    }
  }, [confirmDelete]);

  function clearError(key: keyof FormErrors) {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleTypeChange(next: OperationType) {
    if (next === type) return;
    if (next === 'transfer' && !canTransfer) return;
    setType(next);
    setErrors({});
    if (next === 'transfer' && toPocketId === pocketId) {
      const fallback = pockets.find((pocket) => pocket.id !== pocketId);
      if (fallback) setToPocketId(fallback.id);
    }
  }

  function chooseSource(id: PocketId) {
    if (id === toPocketId) setToPocketId(pocketId);
    setPocketId(id);
  }

  function chooseTarget(id: PocketId) {
    if (id === pocketId) setPocketId(toPocketId);
    setToPocketId(id);
  }

  function handleAmountChange(value: string) {
    const cleaned = value
      .replace(/[^\d.,\s]/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 18);
    setAmountRaw(cleaned);
    clearError('amount');
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const amount = parseAmountToKopecks(amountRaw);
    if (amount === null) {
      setErrors({
        amount: amountRaw.trim()
          ? 'Проверьте сумму: число больше нуля, не более 2 знаков после запятой.'
          : 'Введите сумму.',
      });
      amountInputRef.current?.focus();
      return;
    }

    if (!isValidISODate(date)) {
      setErrors({ general: 'Укажите корректную дату.' });
      return;
    }

    if (type === 'transfer' && pocketId === toPocketId) {
      setErrors({ general: 'Выберите разные карманы для перевода.' });
      return;
    }

    const input: OperationInput = {
      type,
      amount,
      date,
      pocketId,
      ...(type === 'transfer' ? { toPocketId } : {}),
      category: type === 'transfer' ? 'Перевод' : category.trim() || 'Прочее',
      note: note.trim(),
    };

    onSave(input, editing?.id);
  }

  const title = confirmDelete
    ? 'Удалить операцию?'
    : editing
      ? 'Редактировать операцию'
      : type === 'income'
        ? 'Новый доход'
        : type === 'expense'
          ? 'Новый расход'
          : 'Перевод между карманами';

  const footer = confirmDelete ? (
    <div className="dialog-actions">
      <button
        ref={cancelDeleteRef}
        type="button"
        className="button button-secondary"
        onClick={() => setConfirmDelete(false)}
      >
        Оставить
      </button>
      <button
        type="button"
        className="button button-danger"
        onClick={() => editing && onDelete(editing.id)}
      >
        Удалить
      </button>
    </div>
  ) : (
    <button
      type="submit"
      form={formId}
      className="button button-primary button-save"
      disabled={!editing && type === 'transfer' && !canTransfer}
    >
      {editing
        ? 'Сохранить изменения'
        : type === 'income'
          ? 'Добавить доход'
          : type === 'expense'
            ? 'Добавить расход'
            : 'Перевести'}
    </button>
  );

  return (
    <Sheet open onClose={onClose} title={title} footer={footer}>
      {confirmDelete && editing ? (
        <div className="delete-confirm">
          <div className="confirm-icon tone-danger" aria-hidden="true">
            <Icon name="trash" size={24} />
          </div>
          <p>
            {editing.type === 'transfer'
              ? `Перевод на сумму ${formatRub(editing.amount)} будет удалён, а баланс карманов пересчитается.`
              : `Операция «${editing.category}» на сумму ${formatRub(editing.amount)} будет удалена, а баланс карманов пересчитается.`}
          </p>
          <p className="muted">После подтверждения отменить удаление нельзя.</p>
        </div>
      ) : (
        <form id={formId} className="op-form" onSubmit={handleSubmit} noValidate>
          <div className="type-toggle" role="group" aria-label="Тип операции">
            {TYPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`type-toggle-btn ${type === option.value ? 'is-active' : ''}`}
                data-type={option.value}
                aria-pressed={type === option.value}
                disabled={option.value === 'transfer' && !canTransfer}
                onClick={() => handleTypeChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>

          {!canTransfer && (
            <p className="form-hint">
              Для перевода нужно минимум два кармана. Добавьте ещё один карман на главном экране.
            </p>
          )}

          <div className="field">
            <label className="field-label" htmlFor={`${formId}-amount`}>
              Сумма
            </label>
            <div className={`amount-input ${errors.amount ? 'has-error' : ''}`}>
              <input
                ref={amountInputRef}
                id={`${formId}-amount`}
                name="amount"
                value={amountRaw}
                onChange={(event) => handleAmountChange(event.target.value)}
                placeholder="0"
                inputMode="decimal"
                autoComplete="off"
                enterKeyHint="next"
                data-autofocus="true"
                data-select-on-focus={editing ? 'true' : undefined}
                aria-invalid={Boolean(errors.amount)}
                aria-describedby={errors.amount ? `${formId}-amount-error` : undefined}
              />
              <span className="amount-currency" aria-hidden="true">
                ₽
              </span>
            </div>
            {errors.amount && (
              <p className="field-error" id={`${formId}-amount-error`} role="alert">
                {errors.amount}
              </p>
            )}
          </div>

          <div className="field">
            <label className="field-label" htmlFor={`${formId}-date`}>
              Дата
            </label>
            <div className="date-input-wrap">
              <Icon name="calendar" size={18} />
              <input
                id={`${formId}-date`}
                name="date"
                type="date"
                className="input date-input"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  clearError('general');
                }}
              />
            </div>
          </div>

          {type === 'transfer' ? (
            canTransfer && (
              <>
                <div className="field">
                  <span className="field-label">Откуда</span>
                  <div className="choice-row">
                    {pockets.map((pocket) => (
                      <button
                        key={pocket.id}
                        type="button"
                        className={`choice-chip tone-${pocket.tone} ${pocketId === pocket.id ? 'is-selected' : ''}`}
                        aria-pressed={pocketId === pocket.id}
                        onClick={() => chooseSource(pocket.id)}
                      >
                        {pocket.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <span className="field-label">Куда</span>
                  <div className="choice-row">
                    {pockets.map((pocket) => (
                      <button
                        key={pocket.id}
                        type="button"
                        className={`choice-chip tone-${pocket.tone} ${toPocketId === pocket.id ? 'is-selected' : ''}`}
                        aria-pressed={toPocketId === pocket.id}
                        onClick={() => chooseTarget(pocket.id)}
                      >
                        {pocket.name}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )
          ) : (
            <div className="field">
              <span className="field-label">Карман</span>
              <div className="choice-row">
                {pockets.map((pocket) => (
                  <button
                    key={pocket.id}
                    type="button"
                    className={`choice-chip tone-${pocket.tone} ${pocketId === pocket.id ? 'is-selected' : ''}`}
                    aria-pressed={pocketId === pocket.id}
                    onClick={() => setPocketId(pocket.id)}
                  >
                    {pocket.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {type !== 'transfer' && (
            <div className="field">
              <label className="field-label" htmlFor={`${formId}-category`}>
                Тег / категория
              </label>
              <input
                id={`${formId}-category`}
                name="category"
                className="input"
                value={category}
                onChange={(event) => setCategory(event.target.value.slice(0, 60))}
                placeholder="Прочее (по умолчанию)"
                maxLength={60}
                autoComplete="off"
                enterKeyHint="next"
              />
              <div className="chip-row" aria-label="Быстрые категории">
                {CATEGORY_PRESETS[type].map((preset) => {
                  const active = category.trim().toLowerCase() === preset.toLowerCase();
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={`tag-chip ${active ? 'is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => setCategory(active ? '' : preset)}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor={`${formId}-note`}>
              Заметка
            </label>
            <input
              id={`${formId}-note`}
              name="note"
              className="input"
              value={note}
              onChange={(event) => setNote(event.target.value.slice(0, 300))}
              placeholder="Комментарий (необязательно)"
              maxLength={300}
              autoComplete="off"
              enterKeyHint="done"
            />
          </div>

          {errors.general && (
            <p className="field-error" role="alert">
              {errors.general}
            </p>
          )}

          {editing && (
            <button
              ref={deleteLinkRef}
              type="button"
              className="delete-link"
              onClick={() => setConfirmDelete(true)}
            >
              <Icon name="trash" size={17} />
              Удалить операцию
            </button>
          )}
        </form>
      )}
    </Sheet>
  );
}
