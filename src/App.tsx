import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Filters,
  Ledger,
  Operation,
  OperationInput,
  OperationType,
  Pocket,
  PocketId,
  PocketInput,
  TypeFilter,
} from './types';
import {
  currentMonthLabel,
  currentMonthPrefix,
  formatDayLabel,
  isoDaysAgo,
  todayISO,
} from './lib/dates';
import {
  addPocket,
  buildExport,
  computePocketBalances,
  createFreshLedger,
  createOperation,
  deletePocket,
  getActiveOperations,
  getActivePockets,
  getMonthSummary,
  getPocketUsage,
  getTotalBalance,
  pocketName,
  sortOperationsForDisplay,
  updateOperationFromInput,
  updatePocket,
  type PocketUsage,
} from './lib/ledger';
import { formatAmount, formatRub, formatSignedRub } from './lib/money';
import { downloadJsonFile, loadLedger, saveLedger, STORAGE_KEY } from './lib/storage';
import { normalizeSearch, operationsWord, pocketsWord } from './lib/text';
import { useCloudSync, type CloudStatus } from './hooks/useCloudSync';
import { Icon } from './components/Icon';
import { OperationSheet, type OperationSheetState } from './components/OperationSheet';
import { PocketSheet, type PocketSheetState } from './components/PocketSheet';
import { SettingsSheet } from './components/SettingsSheet';

const EMPTY_FILTERS: Filters = {
  query: '',
  type: 'all',
  period: 'all',
  pocketId: 'all',
  category: 'all',
};

const TYPE_FILTERS: ReadonlyArray<{ value: TypeFilter; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'income', label: 'Доходы' },
  { value: 'expense', label: 'Расходы' },
  { value: 'transfer', label: 'Переводы' },
];

const TYPE_LABELS: Record<OperationType, string> = {
  income: 'Доход',
  expense: 'Расход',
  transfer: 'Перевод',
};

function settingsDotTone(status: CloudStatus): 'ok' | 'busy' | 'warn' | 'error' | 'idle' {
  switch (status) {
    case 'synced':
      return 'ok';
    case 'syncing':
    case 'loading':
      return 'busy';
    case 'offline':
      return 'warn';
    case 'error':
    case 'conflict':
      return 'error';
    default:
      return 'idle';
  }
}

interface OperationRowProps {
  operation: Operation;
  pockets: readonly Pocket[];
  onClick: () => void;
}

function OperationRow({ operation, pockets, onClick }: OperationRowProps) {
  const isTransfer = operation.type === 'transfer';
  const title = isTransfer ? 'Перевод' : operation.category;
  const subtitle = isTransfer
    ? `${pocketName(pockets, operation.pocketId)} → ${pocketName(pockets, operation.toPocketId)}`
    : [pocketName(pockets, operation.pocketId), operation.note].filter(Boolean).join(' · ');
  const sign = operation.type === 'income' ? 'plus' : operation.type === 'expense' ? 'minus' : 'none';
  const tone = isTransfer ? 'transfer' : operation.type;

  return (
    <button
      type="button"
      className="op-row"
      onClick={onClick}
      aria-label={`${title}, ${formatRub(operation.amount)}. Нажмите, чтобы изменить`}
    >
      <span className={`op-icon tone-${tone}`} aria-hidden="true">
        <Icon
          name={isTransfer ? 'swap' : operation.type === 'income' ? 'plus' : 'minus'}
          size={isTransfer ? 18 : 20}
          strokeWidth={2.2}
        />
      </span>
      <span className="op-main">
        <span className="op-title">{title}</span>
        <span className="op-subtitle">{subtitle}</span>
      </span>
      <span className={`op-amount tone-${tone}`}>
        {formatSignedRub(operation.amount, sign)}
      </span>
    </button>
  );
}

export default function App() {
  const [initialLoad] = useState(loadLedger);
  const [ledger, setLedger] = useState<Ledger>(initialLoad.ledger);

  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const toastCounter = useRef(0);

  const notify = useCallback((message: string) => {
    toastCounter.current += 1;
    setToast({ id: toastCounter.current, message });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, 3400);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  // Автосохранение в localStorage после каждого изменения.
  const storageErrorShown = useRef(false);
  useEffect(() => {
    const result = saveLedger(ledger);
    if (!result.ok) {
      if (!storageErrorShown.current) {
        storageErrorShown.current = true;
        notify(result.error ?? 'Не удалось сохранить данные в браузере.');
      }
    } else {
      storageErrorShown.current = false;
    }
  }, [ledger, notify]);

  const warningShown = useRef(false);
  useEffect(() => {
    if (initialLoad.warning && !warningShown.current) {
      warningShown.current = true;
      notify(initialLoad.warning);
    }
  }, [initialLoad.warning, notify]);

  // Синхронизация между открытыми вкладками одного браузера.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const loaded = loadLedger();
      setLedger(loaded.ledger);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const cloud = useCloudSync({ ledger, setLedger, notify });

  const balances = useMemo(() => computePocketBalances(ledger), [ledger]);
  const totalBalance = useMemo(
    () => getTotalBalance(balances, ledger.pockets),
    [balances, ledger.pockets],
  );
  const activePockets = useMemo(() => getActivePockets(ledger), [ledger]);

  const now = new Date();
  const monthPrefix = currentMonthPrefix(now);
  const monthLabel = currentMonthLabel(now);
  const monthSummary = useMemo(
    () => getMonthSummary(ledger, monthPrefix),
    [ledger, monthPrefix],
  );
  const activeOperations = useMemo(() => getActiveOperations(ledger), [ledger]);

  const categories = useMemo(
    () =>
      Array.from(
        new Set(
          activeOperations
            .filter((operation) => operation.type !== 'transfer')
            .map((operation) => operation.category),
        ),
      ).sort((a, b) => a.localeCompare(b, 'ru')),
    [activeOperations],
  );

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [operationSheet, setOperationSheet] = useState<OperationSheetState | null>(null);
  const [pocketSheet, setPocketSheet] = useState<PocketSheetState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const pocketGridRef = useRef<HTMLDivElement>(null);
  const pocketCountRef = useRef(activePockets.length);

  // Если выбранная категория исчезла (удалили/изменили операции) — сбрасываем её.
  useEffect(() => {
    if (filters.category !== 'all' && !categories.includes(filters.category)) {
      setFilters((prev) => ({ ...prev, category: 'all' }));
    }
  }, [categories, filters.category]);

  // Если выбранный карман удалён — показываем все карманы.
  useEffect(() => {
    if (
      filters.pocketId !== 'all' &&
      !activePockets.some((pocket) => pocket.id === filters.pocketId)
    ) {
      setFilters((prev) => ({ ...prev, pocketId: 'all' }));
    }
  }, [activePockets, filters.pocketId]);

  // После добавления кармана прокручиваем горизонтальную ленту к новому карману.
  useEffect(() => {
    if (activePockets.length > pocketCountRef.current) {
      const grid = pocketGridRef.current;
      if (grid) grid.scrollTo({ left: grid.scrollWidth, behavior: 'smooth' });
    }
    pocketCountRef.current = activePockets.length;
  }, [activePockets.length]);

  const filteredOperations = useMemo(() => {
    const query = normalizeSearch(filters.query);
    const tokens = query ? query.split(' ') : [];
    const threshold = filters.period === '30d' ? isoDaysAgo(29) : null;

    const matched = activeOperations.filter((operation) => {
      if (filters.type !== 'all' && operation.type !== filters.type) return false;

      if (filters.period === 'month' && !operation.date.startsWith(monthPrefix)) return false;
      if (threshold !== null && operation.date < threshold) return false;

      if (
        filters.pocketId !== 'all' &&
        operation.pocketId !== filters.pocketId &&
        operation.toPocketId !== filters.pocketId
      ) {
        return false;
      }

      if (filters.category !== 'all') {
        if (operation.type === 'transfer' || operation.category !== filters.category) return false;
      }

      if (tokens.length > 0) {
        const haystack = normalizeSearch(
          [
            operation.category,
            operation.note,
            TYPE_LABELS[operation.type],
            pocketName(ledger.pockets, operation.pocketId),
            operation.toPocketId ? pocketName(ledger.pockets, operation.toPocketId) : '',
            operation.date,
            formatRub(operation.amount),
            formatAmount(operation.amount),
            String(operation.amount / 100),
          ].join(' '),
        );
        if (!tokens.every((token) => haystack.includes(token))) return false;
      }

      return true;
    });

    return sortOperationsForDisplay(matched);
  }, [activeOperations, filters, ledger.pockets, monthPrefix]);

  const operationGroups = useMemo(() => {
    const groups: Array<{ date: string; items: Operation[] }> = [];
    for (const operation of filteredOperations) {
      const last = groups[groups.length - 1];
      if (last && last.date === operation.date) {
        last.items.push(operation);
      } else {
        groups.push({ date: operation.date, items: [operation] });
      }
    }
    return groups;
  }, [filteredOperations]);

  const extraFilterCount =
    (filters.period !== 'all' ? 1 : 0) +
    (filters.pocketId !== 'all' ? 1 : 0) +
    (filters.category !== 'all' ? 1 : 0);
  const hasActiveFilters =
    filters.query.trim() !== '' || filters.type !== 'all' || extraFilterCount > 0;

  const resetFilters = useCallback(() => {
    setFilters(EMPTY_FILTERS);
    setFiltersOpen(false);
  }, []);

  const handleSaveOperation = useCallback(
    (input: OperationInput, editingId?: string) => {
      if (editingId) {
        setLedger((prev) => ({
          ...prev,
          operations: prev.operations.map((operation) =>
            operation.id === editingId
              ? updateOperationFromInput(operation, input)
              : operation,
          ),
        }));
        notify('Операция обновлена');
      } else {
        const operation = createOperation(input);
        setLedger((prev) => ({
          ...prev,
          operations: [...prev.operations, operation],
        }));
        notify(
          input.type === 'income'
            ? 'Доход добавлен'
            : input.type === 'expense'
              ? 'Расход добавлен'
              : 'Перевод выполнен',
        );
      }
      setOperationSheet(null);
    },
    [notify],
  );

  const handleDeleteOperation = useCallback(
    (id: string) => {
      const timestamp = Date.now();
      setLedger((prev) => ({
        ...prev,
        operations: prev.operations.map((operation) =>
          operation.id === id
            ? {
                ...operation,
                deletedAt: timestamp,
                updatedAt: Math.max(timestamp, operation.updatedAt + 1),
              }
            : operation,
        ),
      }));
      setOperationSheet(null);
      notify('Операция удалена');
    },
    [notify],
  );

  const handleSavePocket = useCallback(
    (input: PocketInput, pocketId?: PocketId) => {
      if (pocketId) {
        setLedger((prev) => updatePocket(prev, pocketId, input));
        notify('Карман обновлён');
      } else {
        setLedger((prev) => addPocket(prev, input));
        notify(`Карман «${input.name}» добавлен`);
      }
      setPocketSheet(null);
    },
    [notify],
  );

  const handleDeletePocket = useCallback(
    (pocketId: PocketId, destinationId?: PocketId) => {
      const preview = deletePocket(ledger, pocketId, destinationId);
      if (!preview.ok) {
        notify(preview.error);
        return;
      }
      setLedger((prev) => {
        const result = deletePocket(prev, pocketId, destinationId);
        return result.ok ? result.ledger : prev;
      });
      setPocketSheet(null);
      const removedName = pocketName(ledger.pockets, pocketId);
      const destinationName = preview.destinationId
        ? pocketName(ledger.pockets, preview.destinationId)
        : null;
      notify(
        destinationName
          ? `Карман «${removedName}» удалён, перенесено в «${destinationName}»`
          : `Карман «${removedName}» удалён`,
      );
    },
    [ledger, notify],
  );

  const editedPocket =
    pocketSheet?.kind === 'edit'
      ? (activePockets.find((pocket) => pocket.id === pocketSheet.pocketId) ?? null)
      : null;
  const editedPocketUsage = useMemo<PocketUsage | null>(() => {
    if (!editedPocket) return null;
    return getPocketUsage(ledger, editedPocket.id, balances);
  }, [balances, editedPocket, ledger]);

  const handleExport = useCallback(() => {
    downloadJsonFile(`money-ledger-${todayISO()}.json`, buildExport(ledger));
    notify('Резервная копия сохранена');
  }, [ledger, notify]);

  const handleImport = useCallback(
    (imported: Ledger, importedCount: number, skippedCount: number) => {
      setLedger((prev) => ({
        ...imported,
        ...(prev.ownerId ? { ownerId: prev.ownerId } : {}),
      }));
      setFilters(EMPTY_FILTERS);
      setFiltersOpen(false);
      setPocketSheet(null);
      const skipped = skippedCount > 0 ? `, пропущено: ${skippedCount}` : '';
      notify(`Импортировано: ${importedCount} ${operationsWord(importedCount)}${skipped}`);
    },
    [notify],
  );

  const handleReset = useCallback(() => {
    setLedger((prev) => createFreshLedger(prev.ownerId));
    setFilters(EMPTY_FILTERS);
    setFiltersOpen(false);
    setPocketSheet(null);
    notify('Учёт сброшен: 62 500 ₽ на старте');
  }, [notify]);

  const totalText = formatAmount(totalBalance).replace('-', '−');
  const totalLong = totalText.length > 9;
  const signedInWithCloud = cloud.configured && Boolean(cloud.email);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ₽
          </span>
          <span className="brand-name">Кошелёк</span>
        </div>
        <button
          type="button"
          className="icon-button settings-button"
          onClick={() => setSettingsOpen(true)}
          aria-label="Настройки, облако и резервные копии"
        >
          <Icon name="settings" size={21} />
          {signedInWithCloud && (
            <span
              className={`settings-dot tone-${settingsDotTone(cloud.status)}`}
              aria-hidden="true"
            />
          )}
        </button>
      </header>

      <main>
        <section className="hero" aria-label="Общий баланс">
          <div className="hero-top">
            <span className="eyebrow">Общий баланс</span>
            <span className="month-chip">за {monthLabel}</span>
          </div>
          <h1
            className={`balance ${totalLong ? 'is-long' : ''} ${totalBalance < 0 ? 'is-negative' : ''}`}
          >
            <span className="balance-number">{totalText}</span>
            <span className="balance-currency">₽</span>
          </h1>
          <div className="hero-stats" aria-label="Доходы и расходы за текущий месяц">
            <div className="hero-stat">
              <span className="stat-label">Доходы</span>
              <span className="stat-value is-income">+ {formatAmount(monthSummary.income)} ₽</span>
            </div>
            <span className="stat-divider" aria-hidden="true" />
            <div className="hero-stat">
              <span className="stat-label">Расходы</span>
              <span className="stat-value is-expense">− {formatAmount(monthSummary.expense)} ₽</span>
            </div>
          </div>
        </section>

        <section className="section pockets-section" aria-labelledby="pockets-title">
          <div className="section-head">
            <h2 id="pockets-title">Карманы</h2>
            <div className="pockets-head-actions">
              <span className="section-meta">
                {activePockets.length} {pocketsWord(activePockets.length)}
              </span>
              <button
                type="button"
                className="pocket-add-button"
                onClick={() => setPocketSheet({ kind: 'new' })}
              >
                <Icon name="plus" size={15} strokeWidth={2.4} />
                Добавить
              </button>
            </div>
          </div>
          <div className="pocket-grid" ref={pocketGridRef}>
            {activePockets.map((pocket) => {
              const balance = balances[pocket.id] ?? 0;
              const share =
                totalBalance > 0
                  ? Math.round((Math.max(balance, 0) / totalBalance) * 100)
                  : null;
              return (
                <button
                  key={pocket.id}
                  type="button"
                  className={`pocket-card tone-${pocket.tone}`}
                  onClick={() => setPocketSheet({ kind: 'edit', pocketId: pocket.id })}
                  aria-label={`Изменить карман «${pocket.name}», баланс ${formatRub(balance)}`}
                >
                  <span className="pocket-top">
                    <span className="pocket-dot" aria-hidden="true" />
                    <span className="pocket-card-side">
                      <span className="pocket-share">
                        {share === null ? '—' : `${Math.min(share, 100)}%`}
                      </span>
                      <span className="pocket-edit-mark" aria-hidden="true">
                        <Icon name="edit" size={13} strokeWidth={2} />
                      </span>
                    </span>
                  </span>
                  <span className="pocket-name">{pocket.name}</span>
                  <span className={`pocket-balance ${balance < 0 ? 'is-negative' : ''}`}>
                    {formatRub(balance)}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              className="pocket-card pocket-add-card"
              onClick={() => setPocketSheet({ kind: 'new' })}
              aria-label="Добавить карман"
            >
              <span className="pocket-add-icon" aria-hidden="true">
                <Icon name="plus" size={20} strokeWidth={2.2} />
              </span>
              <span className="pocket-add-text">Добавить карман</span>
            </button>
          </div>
        </section>

        <section className="section operations-section" aria-labelledby="operations-title">
          <div className="section-head">
            <h2 id="operations-title">Операции</h2>
            <span className="section-meta">
              {hasActiveFilters
                ? `${filteredOperations.length} из ${activeOperations.length}`
                : `${activeOperations.length} ${operationsWord(activeOperations.length)}`}
            </span>
          </div>

          <div className="search-row">
            <div className="search-box">
              <Icon name="search" size={19} />
              <input
                type="search"
                value={filters.query}
                onChange={(event) =>
                  setFilters((prev) => ({ ...prev, query: event.target.value }))
                }
                placeholder="Заметка, тег, сумма…"
                aria-label="Поиск по операциям"
                autoComplete="off"
                enterKeyHint="search"
              />
              {filters.query && (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setFilters((prev) => ({ ...prev, query: '' }))}
                  aria-label="Очистить поиск"
                >
                  <Icon name="close" size={15} />
                </button>
              )}
            </div>
            <button
              type="button"
              className={`filter-button ${filtersOpen ? 'is-open' : ''} ${extraFilterCount > 0 ? 'has-active' : ''}`}
              onClick={() => setFiltersOpen((value) => !value)}
              aria-expanded={filtersOpen}
              aria-controls="extra-filters"
            >
              <Icon name="filter" size={17} />
              <span>Фильтры</span>
              {extraFilterCount > 0 && <span className="filter-badge">{extraFilterCount}</span>}
            </button>
          </div>

          <div className="type-chips" role="group" aria-label="Тип операций">
            {TYPE_FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`type-chip ${filters.type === option.value ? 'is-active' : ''}`}
                aria-pressed={filters.type === option.value}
                onClick={() => setFilters((prev) => ({ ...prev, type: option.value }))}
              >
                {option.label}
              </button>
            ))}
          </div>

          {filtersOpen && (
            <div className="extra-filters" id="extra-filters">
              <label className="filter-field">
                <span>Период</span>
                <div className="select-wrap">
                  <select
                    value={filters.period}
                    onChange={(event) =>
                      setFilters((prev) => ({
                        ...prev,
                        period: event.target.value as Filters['period'],
                      }))
                    }
                  >
                    <option value="all">Всё время</option>
                    <option value="month">Этот месяц</option>
                    <option value="30d">Последние 30 дней</option>
                  </select>
                  <Icon name="chevronDown" size={16} />
                </div>
              </label>

              <label className="filter-field">
                <span>Карман</span>
                <div className="select-wrap">
                  <select
                    value={filters.pocketId}
                    onChange={(event) =>
                      setFilters((prev) => ({
                        ...prev,
                        pocketId: event.target.value as Filters['pocketId'],
                      }))
                    }
                  >
                    <option value="all">Все карманы</option>
                    {activePockets.map((pocket) => (
                      <option key={pocket.id} value={pocket.id}>
                        {pocket.name}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" size={16} />
                </div>
              </label>

              <label className="filter-field">
                <span>Категория</span>
                <div className="select-wrap">
                  <select
                    value={filters.category}
                    onChange={(event) =>
                      setFilters((prev) => ({ ...prev, category: event.target.value }))
                    }
                  >
                    <option value="all">Все категории</option>
                    {categories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" size={16} />
                </div>
              </label>

              {extraFilterCount > 0 && (
                <button
                  type="button"
                  className="filter-reset"
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      period: 'all',
                      pocketId: 'all',
                      category: 'all',
                    }))
                  }
                >
                  Сбросить фильтры
                </button>
              )}
            </div>
          )}

          {activeOperations.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                <Icon name="wallet" size={26} />
              </div>
              <h3>Пока нет операций</h3>
              <p>
                Нажмите «Доход» или «Расход» внизу, чтобы добавить первую запись. Деньги между
                карманами можно переводить кнопкой «Перевод».
              </p>
            </div>
          ) : filteredOperations.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                <Icon name="search" size={26} />
              </div>
              <h3>Ничего не найдено</h3>
              <p>Попробуйте изменить запрос или сбросить фильтры.</p>
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={resetFilters}
              >
                Сбросить всё
              </button>
            </div>
          ) : (
            <div className="operations-list">
              {operationGroups.map((group) => (
                <section className="day-group" key={group.date} aria-label={group.date}>
                  <h3 className="day-title">{formatDayLabel(group.date, now)}</h3>
                  <div className="day-card">
                    {group.items.map((operation) => (
                      <OperationRow
                        key={operation.id}
                        operation={operation}
                        pockets={ledger.pockets}
                        onClick={() => setOperationSheet({ kind: 'edit', operation })}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </section>
      </main>

      <nav className="dock" aria-label="Добавить операцию">
        <div className="dock-inner">
          <button
            type="button"
            className="dock-button dock-income"
            onClick={() => setOperationSheet({ kind: 'new', type: 'income' })}
            aria-label="Добавить доход"
          >
            <span className="dock-icon" aria-hidden="true">
              <Icon name="plus" size={24} strokeWidth={2.4} />
            </span>
            <span className="dock-label">Доход</span>
          </button>
          <button
            type="button"
            className="dock-button dock-expense"
            onClick={() => setOperationSheet({ kind: 'new', type: 'expense' })}
            aria-label="Добавить расход"
          >
            <span className="dock-icon" aria-hidden="true">
              <Icon name="minus" size={24} strokeWidth={2.4} />
            </span>
            <span className="dock-label">Расход</span>
          </button>
          <button
            type="button"
            className="dock-button dock-transfer"
            onClick={() => setOperationSheet({ kind: 'new', type: 'transfer' })}
            aria-label="Перевод между карманами"
          >
            <span className="dock-icon" aria-hidden="true">
              <Icon name="swap" size={22} strokeWidth={2} />
            </span>
            <span className="dock-label">Перевод</span>
          </button>
        </div>
      </nav>

      {operationSheet && (
        <OperationSheet
          state={operationSheet}
          pockets={activePockets}
          onClose={() => setOperationSheet(null)}
          onSave={handleSaveOperation}
          onDelete={handleDeleteOperation}
        />
      )}

      {pocketSheet && (pocketSheet.kind === 'new' || editedPocket) && (
        <PocketSheet
          state={pocketSheet}
          pockets={activePockets}
          pocket={editedPocket ?? undefined}
          usage={editedPocketUsage ?? undefined}
          onClose={() => setPocketSheet(null)}
          onSave={handleSavePocket}
          onDelete={handleDeletePocket}
        />
      )}

      {settingsOpen && (
        <SettingsSheet
          onClose={() => setSettingsOpen(false)}
          activeOperationsCount={activeOperations.length}
          cloud={cloud}
          notify={notify}
          onExport={handleExport}
          onImport={handleImport}
          onReset={handleReset}
        />
      )}

      {toast && (
        <div key={toast.id} className="toast" role="status" aria-live="polite">
          <span className="toast-mark" aria-hidden="true">
            <Icon name="check" size={15} strokeWidth={2.4} />
          </span>
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
