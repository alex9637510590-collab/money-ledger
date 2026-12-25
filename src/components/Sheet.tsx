import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

let scrollLocks = 0;
const sheetStack: symbol[] = [];

function lockBodyScroll(): void {
  scrollLocks += 1;
  document.body.classList.add('no-scroll');
}

function unlockBodyScroll(): void {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.classList.remove('no-scroll');
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface SheetProps {
  open?: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** 'sheet' — нижняя шторка на телефоне, 'dialog' — небольшое окно по центру. */
  variant?: 'sheet' | 'dialog';
  hideClose?: boolean;
}

export function Sheet({
  open = true,
  onClose,
  title,
  subtitle,
  children,
  footer,
  variant = 'sheet',
  hideClose = false,
}: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const stackToken = Symbol('sheet');
    sheetStack.push(stackToken);
    lockBodyScroll();

    const focusTimer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const preferred = panel.querySelector<HTMLElement>('[data-autofocus]');
      if (preferred) {
        preferred.focus({ preventScroll: true });
        if (preferred.dataset.selectOnFocus && preferred instanceof HTMLInputElement) {
          preferred.select();
        }
        return;
      }
      const first = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (first ?? panel).focus({ preventScroll: true });
    }, 60);

    const handleKeyDown = (event: KeyboardEvent) => {
      // Реагирует только верхняя открытая шторка (важно для вложенных подтверждений).
      if (sheetStack[sheetStack.length - 1] !== stackToken) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      const stackIndex = sheetStack.lastIndexOf(stackToken);
      if (stackIndex >= 0) sheetStack.splice(stackIndex, 1);
      unlockBodyScroll();
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className={`sheet-overlay ${variant === 'dialog' ? 'is-dialog' : ''}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`sheet-panel ${variant === 'dialog' ? 'is-dialog' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        {variant === 'sheet' && <div className="sheet-grabber" aria-hidden="true" />}
        <header className="sheet-header">
          <div className="sheet-heading">
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {!hideClose && (
            <button
              type="button"
              className="icon-button sheet-close"
              onClick={onClose}
              aria-label="Закрыть"
            >
              <Icon name="close" size={20} />
            </button>
          )}
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
