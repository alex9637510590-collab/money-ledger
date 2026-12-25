import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  POCKET_TONES,
  type Pocket,
  type PocketId,
  type PocketInput,
  type PocketTone,
} from '../types';
import {
  MAX_POCKET_NAME_LENGTH,
  pickPocketTone,
  validatePocketName,
  type PocketUsage,
} from '../lib/ledger';
import { formatRub } from '../lib/money';
import { operationsWord } from '../lib/text';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

export type PocketSheetState =
  | { kind: 'new' }
  | { kind: 'edit'; pocketId: PocketId };

interface PocketSheetProps {
  state: PocketSheetState;
  /** Активные (не удалённые) карманы. */
  pockets: readonly Pocket[];
  /** Редактируемый карман (для state.kind === 'edit'). */
  pocket?: Pocket;
  /** Баланс и число операций редактируемого кармана. */
  usage?: PocketUsage;
  onClose: () => void;
  onSave: (input: PocketInput, pocketId?: PocketId) => void;
  onDelete: (pocketId: PocketId, destinationId?: PocketId) => void;
}

const TONE_LABELS: Record<PocketTone, string> = {
  lime: 'Лаймовый',
  violet: 'Фиолетовый',
  sky: 'Голубой',
  amber: 'Янтарный',
  rose: 'Розовый',
  teal: 'Бирюзовый',
};

export function PocketSheet({
  state,
  pockets,
  pocket,
  usage,
  onClose,
  onSave,
  onDelete,
}: PocketSheetProps) {
  const editing = state.kind === 'edit' && pocket ? pocket : null;
  const balance = usage?.balance ?? 0;
  const operationsCount = usage?.operationsCount ?? 0;
  const nonEmpty = operationsCount > 0 || balance !== 0;

  const formId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deleteLinkRef = useRef<HTMLButtonElement>(null);
  const restoreDeleteFocus = useRef(false);

  const [name, setName] = useState(editing ? editing.name : '');
  const [tone, setTone] = useState<PocketTone>(editing ? editing.tone : pickPocketTone(pockets));
  const [nameError, setNameError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const otherPockets = pockets.filter((item) => item.id !== editing?.id);
  const [destinationId, setDestinationId] = useState(() => otherPockets[0]?.id ?? '');
  const effectiveDestination = otherPockets.some((item) => item.id === destinationId)
    ? destinationId
    : (otherPockets[0]?.id ?? '');
  const canDelete = Boolean(editing) && otherPockets.length > 0;

  useEffect(() => {
    if (confirmDelete) {
      restoreDeleteFocus.current = true;
      cancelDeleteRef.current?.focus();
    } else if (restoreDeleteFocus.current) {
      restoreDeleteFocus.current = false;
      deleteLinkRef.current?.focus();
    }
  }, [confirmDelete]);

  if (state.kind === 'edit' && !pocket) return null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validatePocketName(name, pockets, editing?.id);
    if (!validation.ok) {
      setNameError(validation.error);
      nameInputRef.current?.focus();
      return;
    }
    onSave({ name: validation.name, tone }, editing?.id);
  }

  const details: string[] = [];
  if (operationsCount > 0) {
    details.push(`${operationsCount} ${operationsWord(operationsCount)}`);
  }
  if (balance !== 0) {
    details.push(`баланс ${formatRub(balance)}`);
  }

  const title = confirmDelete
    ? 'Удалить карман?'
    : editing
      ? 'Изменить карман'
      : 'Новый карман';

  const subtitle = confirmDelete
    ? undefined
    : editing
      ? 'Название и цвет'
      : 'Название и цвет — баланс начнётся с 0 ₽';

  const footer = confirmDelete && editing ? (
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
        disabled={nonEmpty && !effectiveDestination}
        onClick={() => onDelete(editing.id, nonEmpty ? effectiveDestination : undefined)}
      >
        Удалить
      </button>
    </div>
  ) : (
    <button type="submit" form={formId} className="button button-primary button-save">
      {editing ? 'Сохранить изменения' : 'Добавить карман'}
    </button>
  );

  return (
    <Sheet open onClose={onClose} title={title} subtitle={subtitle} footer={footer}>
      {confirmDelete && editing ? (
        <div className="delete-confirm">
          <div className="confirm-icon tone-danger" aria-hidden="true">
            <Icon name="trash" size={24} />
          </div>
          {nonEmpty ? (
            <>
              <p>
                Карман «{editing.name}» не пустой: {details.join(', ')}. При удалении всё это
                перейдёт в выбранный карман.
              </p>
              <div className="field">
                <label className="field-label" htmlFor={`${formId}-destination`}>
                  Перенести в карман
                </label>
                <div className="select-wrap select-wrap-lg">
                  <select
                    id={`${formId}-destination`}
                    value={effectiveDestination}
                    onChange={(event) => setDestinationId(event.target.value)}
                  >
                    {otherPockets.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" size={16} />
                </div>
              </div>
              <p className="muted">
                Общий баланс не изменится. После подтверждения отменить удаление нельзя.
              </p>
            </>
          ) : (
            <>
              <p>Карман «{editing.name}» пуст — он будет удалён.</p>
              <p className="muted">После подтверждения отменить удаление нельзя.</p>
            </>
          )}
        </div>
      ) : (
        <form id={formId} className="op-form pocket-form" onSubmit={handleSubmit} noValidate>
          {editing && (
            <div className={`pocket-summary tone-${editing.tone}`}>
              <span className="pocket-summary-dot" aria-hidden="true" />
              <span className="pocket-summary-text">
                <span className="pocket-summary-label">Сейчас на кармане</span>
                <strong
                  className={`pocket-summary-balance ${balance < 0 ? 'is-negative' : ''}`}
                >
                  {formatRub(balance)}
                </strong>
              </span>
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor={`${formId}-name`}>
              Название
            </label>
            <input
              ref={nameInputRef}
              id={`${formId}-name`}
              name="pocket-name"
              className={`input ${nameError ? 'has-error' : ''}`}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError) setNameError(null);
              }}
              placeholder="Например, «Карта» или «Наличные»"
              maxLength={MAX_POCKET_NAME_LENGTH}
              autoComplete="off"
              enterKeyHint="done"
              data-autofocus="true"
              data-select-on-focus={editing ? 'true' : undefined}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? `${formId}-name-error` : undefined}
            />
            {nameError && (
              <p className="field-error" id={`${formId}-name-error`} role="alert">
                {nameError}
              </p>
            )}
          </div>

          <div className="field">
            <span className="field-label" id={`${formId}-tone-label`}>
              Цвет
            </span>
            <div className="tone-row" role="group" aria-labelledby={`${formId}-tone-label`}>
              {POCKET_TONES.map((option) => {
                const selected = tone === option;
                return (
                  <button
                    key={option}
                    type="button"
                    className={`tone-swatch tone-${option} ${selected ? 'is-selected' : ''}`}
                    aria-label={TONE_LABELS[option]}
                    aria-pressed={selected}
                    title={TONE_LABELS[option]}
                    onClick={() => setTone(option)}
                  >
                    <span className="tone-swatch-dot" aria-hidden="true">
                      {selected && <Icon name="check" size={14} strokeWidth={2.8} />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {!editing && (
            <p className="form-hint">
              Новый карман начнёт с 0 ₽. Пополнить его можно доходом или переводом.
            </p>
          )}

          {editing && !canDelete && (
            <p className="form-hint">
              Это единственный карман — его нельзя удалить. Добавьте другой карман, чтобы удалить
              этот.
            </p>
          )}

          {editing && canDelete && (
            <button
              ref={deleteLinkRef}
              type="button"
              className="delete-link"
              onClick={() => setConfirmDelete(true)}
            >
              <Icon name="trash" size={17} />
              Удалить карман
            </button>
          )}
        </form>
      )}
    </Sheet>
  );
}
