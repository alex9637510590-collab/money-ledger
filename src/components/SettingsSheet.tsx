import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { Ledger } from '../types';
import type { CloudController } from '../hooks/useCloudSync';
import {
  MAX_IMPORT_BYTES,
  parseImportFile,
  type ImportResult,
} from '../lib/ledger';
import { operationsWord } from '../lib/text';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

interface SettingsSheetProps {
  onClose: () => void;
  activeOperationsCount: number;
  cloud: CloudController;
  notify: (message: string) => void;
  onExport: () => void;
  onImport: (ledger: Ledger, importedCount: number, skippedCount: number) => void;
  onReset: () => void;
}

type PendingImport = Extract<ImportResult, { ok: true }>;
type AuthMode = 'signin' | 'signup';
type StatusTone = 'ok' | 'busy' | 'warn' | 'error' | 'idle';

function cloudStatusMeta(cloud: CloudController): { label: string; tone: StatusTone } {
  const time = cloud.lastSyncedAt
    ? new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(
        new Date(cloud.lastSyncedAt),
      )
    : null;

  switch (cloud.status) {
    case 'synced':
      return { label: time ? `Синхронизировано в ${time}` : 'Синхронизировано', tone: 'ok' };
    case 'syncing':
      return { label: 'Синхронизация…', tone: 'busy' };
    case 'offline':
      return { label: 'Нет сети — ждём подключения', tone: 'warn' };
    case 'error':
      return { label: 'Ошибка синхронизации', tone: 'error' };
    case 'conflict':
      return { label: 'Нужно выбрать данные', tone: 'error' };
    case 'signed_out':
      return { label: 'Вход не выполнен', tone: 'idle' };
    case 'loading':
      return { label: 'Проверка входа…', tone: 'busy' };
    case 'disabled':
    default:
      return { label: 'Не подключено', tone: 'idle' };
  }
}

export function SettingsSheet({
  onClose,
  activeOperationsCount,
  cloud,
  notify,
  onExport,
  onImport,
  onReset,
}: SettingsSheetProps) {
  const formId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  const [importError, setImportError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  const statusMeta = cloudStatusMeta(cloud);
  const signedIn = Boolean(cloud.email);

  function switchAuthMode(mode: AuthMode) {
    if (mode === authMode) return;
    setAuthMode(mode);
    setFormError(null);
    setAuthInfo(null);
    setPassword('');
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setAuthInfo(null);

    const cleanEmail = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      setFormError('Введите корректный email.');
      return;
    }
    if (password.length < 6) {
      setFormError('Пароль должен быть не короче 6 символов.');
      return;
    }

    setAuthBusy(true);
    const result =
      authMode === 'signin'
        ? await cloud.signIn(cleanEmail, password)
        : await cloud.signUp(cleanEmail, password);
    setAuthBusy(false);

    if (!result.ok) {
      setFormError(result.error ?? 'Не удалось выполнить вход. Попробуйте ещё раз.');
      return;
    }

    if (result.message) {
      setAuthInfo(result.message);
      setAuthMode('signin');
      setPassword('');
      return;
    }

    setPassword('');
    notify(
      authMode === 'signin'
        ? 'Вход выполнен — синхронизирую данные'
        : 'Аккаунт создан — синхронизирую данные',
    );
  }

  async function handleSignOut() {
    setAuthBusy(true);
    const result = await cloud.signOut();
    setAuthBusy(false);
    if (!result.ok) {
      setFormError(result.error ?? 'Не удалось выйти из аккаунта.');
      return;
    }
    setAuthMode('signin');
    setPassword('');
    setFormError(null);
    setAuthInfo(null);
    notify('Вы вышли из облака. Данные остались на устройстве.');
  }

  async function handleResolveConflict(mode: 'remote' | 'local') {
    setAuthBusy(true);
    await cloud.resolveConflict(mode);
    setAuthBusy(false);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    setImportError(null);

    if (file.size > MAX_IMPORT_BYTES) {
      setImportError('Файл слишком большой (максимум 2 МБ).');
      return;
    }

    try {
      const text = await file.text();
      const result = parseImportFile(text);
      if (!result.ok) {
        setImportError(result.error);
        return;
      }
      setPendingImport(result);
    } catch {
      setImportError('Не удалось прочитать файл. Попробуйте ещё раз.');
    }
  }

  function handleConfirmImport() {
    if (!pendingImport) return;
    onImport(pendingImport.ledger, pendingImport.importedCount, pendingImport.skippedCount);
    setPendingImport(null);
  }

  function renderCloudSection() {
    if (!cloud.configured) {
      return (
        <div className="cloud-disabled">
          <div className="cloud-disabled-icon" aria-hidden="true">
            <Icon name="cloud" size={22} />
          </div>
          <div>
            <strong>Синхронизация выключена</strong>
            <p>
              Приложение полностью работает локально. Чтобы включить облако, задайте{' '}
              <code>VITE_SUPABASE_URL</code> и <code>VITE_SUPABASE_ANON_KEY</code> при сборке и
              пересоберите сайт. Пошаговая инструкция — в README.
            </p>
          </div>
        </div>
      );
    }

    if (cloud.status === 'loading' && !signedIn) {
      return (
        <div className="cloud-loading" role="status">
          <span className="spinner" aria-hidden="true" />
          Проверяем вход в облако…
        </div>
      );
    }

    if (signedIn) {
      return (
        <>
          <div className="account-card">
            <div className="account-avatar" aria-hidden="true">
              {cloud.email?.charAt(0).toUpperCase()}
            </div>
            <div className="account-info">
              <span className="account-email">{cloud.email}</span>
              <span className={`sync-status tone-${statusMeta.tone}`}>
                <span className="status-dot" aria-hidden="true" />
                {statusMeta.label}
              </span>
            </div>
          </div>

          {cloud.status === 'conflict' ? (
            <div className="conflict-box">
              <p>
                В этом браузере хранятся данные, привязанные к другому облачному аккаунту.
                Выберите, что использовать:
              </p>
              <div className="conflict-options">
                <button
                  type="button"
                  className="conflict-option"
                  disabled={authBusy}
                  onClick={() => void handleResolveConflict('remote')}
                >
                  <strong>Использовать данные аккаунта</strong>
                  <span>Записи в этом браузере будут заменены тем, что хранится в облаке.</span>
                </button>
                <button
                  type="button"
                  className="conflict-option"
                  disabled={authBusy}
                  onClick={() => void handleResolveConflict('local')}
                >
                  <strong>Загрузить мои данные в аккаунт</strong>
                  <span>Облачные записи аккаунта будут заменены тем, что сейчас в браузере.</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {cloud.error && (
                <p
                  className={`cloud-message ${cloud.status === 'offline' ? 'is-neutral' : 'is-error'}`}
                  role="alert"
                >
                  <Icon name={cloud.status === 'offline' ? 'info' : 'alert'} size={17} />
                  <span>{cloud.error}</span>
                </p>
              )}
              <div className="cloud-actions">
                <button
                  type="button"
                  className="button button-secondary button-small"
                  onClick={() => void cloud.syncNow()}
                  disabled={cloud.status === 'syncing' || authBusy}
                >
                  <Icon
                    name="refresh"
                    size={17}
                    className={cloud.status === 'syncing' ? 'spin' : undefined}
                  />
                  {cloud.status === 'syncing' ? 'Синхронизация…' : 'Синхронизировать'}
                </button>
                <button
                  type="button"
                  className="button button-ghost button-small"
                  onClick={() => void handleSignOut()}
                  disabled={authBusy}
                >
                  <Icon name="logout" size={17} />
                  Выйти
                </button>
              </div>
            </>
          )}

          {cloud.status === 'conflict' && (
            <div className="cloud-actions">
              <button
                type="button"
                className="button button-ghost button-small"
                onClick={() => void handleSignOut()}
                disabled={authBusy}
              >
                <Icon name="logout" size={17} />
                Выйти из аккаунта
              </button>
            </div>
          )}
        </>
      );
    }

    return (
      <>
        <div className="auth-tabs" role="tablist" aria-label="Облачный аккаунт">
          <button
            type="button"
            role="tab"
            aria-selected={authMode === 'signin'}
            className={`auth-tab ${authMode === 'signin' ? 'is-active' : ''}`}
            onClick={() => switchAuthMode('signin')}
          >
            Вход
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authMode === 'signup'}
            className={`auth-tab ${authMode === 'signup' ? 'is-active' : ''}`}
            onClick={() => switchAuthMode('signup')}
          >
            Регистрация
          </button>
        </div>

        <form className="auth-form" onSubmit={handleAuthSubmit} noValidate>
          <div className="field">
            <label className="field-label" htmlFor={`${formId}-email`}>
              Email
            </label>
            <input
              id={`${formId}-email`}
              className="input"
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setFormError(null);
              }}
              placeholder="you@example.com"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor={`${formId}-password`}>
              Пароль
            </label>
            <input
              id={`${formId}-password`}
              className="input"
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setFormError(null);
              }}
              placeholder="Минимум 6 символов"
              autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
              enterKeyHint="go"
            />
          </div>

          {formError && (
            <p className="form-message is-error" role="alert">
              {formError}
            </p>
          )}
          {!formError && !authInfo && cloud.error && (
            <p className="form-message is-error" role="alert">
              {cloud.error}
            </p>
          )}
          {authInfo && (
            <p className="form-message is-info" role="status">
              {authInfo}
            </p>
          )}

          <button
            type="submit"
            className="button button-primary button-small"
            disabled={authBusy}
          >
            {authBusy
              ? 'Подключаюсь…'
              : authMode === 'signin'
                ? 'Войти'
                : 'Создать аккаунт'}
          </button>
        </form>

        <p className="section-hint">
          Один аккаунт — один кошелёк. После входа данные синхронизируются автоматически и
          объединятся с записями с других устройств. Используйте только свой личный аккаунт.
        </p>
      </>
    );
  }

  return (
    <>
      <Sheet open onClose={onClose} title="Настройки" subtitle="Облако, резервные копии и установка">
        <section className="settings-section">
          <div className="settings-section-head">
            <h3>Облако</h3>
            <span className={`status-pill tone-${statusMeta.tone}`}>
              <span className="status-dot" aria-hidden="true" />
              {cloud.configured ? cloud.email ?? 'Supabase' : 'Только это устройство'}
            </span>
          </div>
          {renderCloudSection()}
        </section>

        <section className="settings-section">
          <div className="settings-section-head">
            <h3>Резервная копия</h3>
            <span className="section-count">
              {activeOperationsCount} {operationsWord(activeOperationsCount)}
            </span>
          </div>

          <div className="backup-actions">
            <button type="button" className="backup-button" onClick={onExport}>
              <span className="backup-icon" aria-hidden="true">
                <Icon name="download" size={20} />
              </span>
              <span className="backup-text">
                <strong>Экспорт JSON</strong>
                <small>Скачать копию на устройство</small>
              </span>
            </button>
            <button
              type="button"
              className="backup-button"
              onClick={() => {
                setImportError(null);
                fileInputRef.current?.click();
              }}
            >
              <span className="backup-icon" aria-hidden="true">
                <Icon name="upload" size={20} />
              </span>
              <span className="backup-text">
                <strong>Импорт JSON</strong>
                <small>Заменить данные из файла</small>
              </span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            className="visually-hidden"
            type="file"
            accept=".json,application/json"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => void handleFileChange(event)}
          />

          {importError && (
            <p className="form-message is-error" role="alert">
              {importError}
            </p>
          )}

          <p className="section-hint">
            Записи хранятся в этом браузере (localStorage). Экспорт создаёт читаемый JSON;
            импорт полностью заменяет текущие операции и балансы карманов.
          </p>
        </section>

        <section className="settings-section settings-about">
          <details className="install-details">
            <summary>
              <span className="summary-title">
                <Icon name="wallet" size={19} />
                Установка на iPhone
              </span>
              <Icon name="chevronDown" size={18} className="details-chevron" />
            </summary>
            <div className="install-body">
              <ol>
                <li>Откройте сайт в Safari (именно Safari, не Chrome).</li>
                <li>Нажмите кнопку «Поделиться» в нижней панели.</li>
                <li>Выберите «На экран „Домой“» → «Добавить».</li>
                <li>Открывайте приложение с иконки: оно работает в полноэкранном режиме и офлайн.</li>
              </ol>
              <p className="section-hint">
                Важно: на iPhone у установленного приложения может быть отдельное хранилище от
                вкладки Safari. Если вы уже вносили данные в Safari, сначала сделайте экспорт
                JSON, установите приложение и импортируйте файл (или включите облако).
              </p>
            </div>
          </details>

          <button type="button" className="reset-link" onClick={() => setResetOpen(true)}>
            <Icon name="trash" size={17} />
            Сбросить весь учёт
          </button>

          <p className="settings-footer">
            Кошелёк 1.0 · офлайн-PWA · стартовый баланс 62 500 ₽
          </p>
        </section>
      </Sheet>

      <ConfirmDialog
        open={pendingImport !== null}
        title="Импортировать резервную копию?"
        description={
          pendingImport
            ? `Будут загружены ${pendingImport.importedCount} ${operationsWord(pendingImport.importedCount)}${
                pendingImport.skippedCount > 0
                  ? ` (некорректных записей пропущено: ${pendingImport.skippedCount})`
                  : ''
              }. Текущие данные (${activeOperationsCount} ${operationsWord(activeOperationsCount)}) будут заменены.${
                cloud.email ? ' Если облако подключено, изменения заменят данные и там.' : ''
              }`
            : ''
        }
        confirmLabel="Импортировать"
        icon="upload"
        onConfirm={handleConfirmImport}
        onClose={() => setPendingImport(null)}
      />

      <ConfirmDialog
        open={resetOpen}
        title="Сбросить весь учёт?"
        description={`Все операции, переводы и добавленные карманы будут удалены. Баланс вернётся к старту: 62 500 ₽ на кармане «Принтер и старт», остальные стандартные карманы — 0 ₽.${
          cloud.email
            ? ' Вы вошли в облако, поэтому сброс применится и на других устройствах.'
            : ''
        }`}
        confirmLabel="Сбросить всё"
        tone="danger"
        icon="trash"
        onConfirm={() => {
          onReset();
          setResetOpen(false);
        }}
        onClose={() => setResetOpen(false)}
      />
    </>
  );
}
