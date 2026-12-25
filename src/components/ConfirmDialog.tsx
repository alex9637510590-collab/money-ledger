import { Sheet } from './Sheet';
import { Icon, type IconName } from './Icon';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  icon?: IconName;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Отмена',
  tone = 'primary',
  icon = 'info',
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <Sheet
      variant="dialog"
      open={open}
      onClose={onClose}
      title={title}
      hideClose
      footer={
        <div className="dialog-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`button ${tone === 'danger' ? 'button-danger' : 'button-primary'}`}
            onClick={onConfirm}
            data-autofocus
          >
            {confirmLabel}
          </button>
        </div>
      }
    >
      <div className={`confirm-body tone-${tone}`}>
        <div className="confirm-icon" aria-hidden="true">
          <Icon name={icon} size={24} />
        </div>
        <p>{description}</p>
      </div>
    </Sheet>
  );
}
