import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import { X } from 'lucide-react';
import type { FormEventHandler, ReactNode } from 'react';

export const fieldClass =
  'min-w-0 w-full rounded-xl border border-vane-outline-variant bg-vane-surface-container-low px-3 py-2.5 text-[13px] text-vane-on-surface placeholder:text-vane-on-surface-muted focus:border-vane-outline transition-colors duration-state-change';

export const selectClass = fieldClass +
  ' pr-10 dark:bg-vane-surface-container-low dark:border-vane-outline-variant dark:text-vane-on-surface lg:text-[13px]';

const buttonClass =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] font-medium transition-colors duration-state-change disabled:cursor-not-allowed disabled:opacity-50';
export const primaryButton = buttonClass +
  ' bg-vane-primary text-vane-on-primary enabled:hover:bg-vane-primary-container enabled:hover:text-vane-on-primary-container';
export const secondaryButton = buttonClass +
  ' border border-vane-outline-variant text-vane-on-surface enabled:hover:bg-vane-surface-container';
export const textButton =
  'inline-flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-medium text-vane-primary hover:bg-vane-primary-tint transition-colors duration-state-change disabled:opacity-50';

type ModelDialogProps = {
  open: boolean;
  title: string;
  closeLabel?: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  submitLabel?: string;
  children: ReactNode;
};

export default function ModelDialog({
  open, title, closeLabel = 'Закрыть', busy, onClose, onSubmit, submitLabel, children,
}: ModelDialogProps) {
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} className="relative z-[60]">
      <div className="fixed inset-0 flex items-center justify-center bg-black/35 p-3 backdrop-blur-sm sm:p-4">
        <DialogPanel className="flex max-h-[calc(100dvh-2rem)] min-w-0 w-full max-w-xl flex-col overflow-hidden rounded-[24px] border border-vane-outline-variant bg-vane-surface-container-lowest font-body text-[13px] leading-5 text-vane-on-surface shadow-omnibox dark:shadow-omnibox-dark">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-vane-outline-variant px-4 py-4 sm:px-6">
            <DialogTitle className="font-headline text-[18px] font-semibold leading-6">
              {title}
            </DialogTitle>
            <button
              type="button"
              aria-label={closeLabel}
              disabled={busy}
              onClick={onClose}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-vane-on-surface-muted transition-colors duration-state-change hover:bg-vane-surface-container hover:text-vane-on-surface"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <form
            className="flex min-h-0 flex-col"
            onSubmit={submitLabel && !busy ? onSubmit : event => event.preventDefault()}
          >
            <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
              {children}
            </div>
            <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-vane-outline-variant px-4 py-4 sm:px-6">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className={submitLabel ? secondaryButton : primaryButton}
              >
                {submitLabel ? 'Отмена' : 'Закрыть'}
              </button>
              {submitLabel && (
                <button type="submit" disabled={busy} className={primaryButton}>
                  {submitLabel}
                </button>
              )}
            </footer>
          </form>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
