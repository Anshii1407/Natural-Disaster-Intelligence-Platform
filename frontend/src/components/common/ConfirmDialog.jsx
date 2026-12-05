import React, { useEffect, useId, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';

/**
 * Accessible confirmation modal built on native <dialog>.
 * Follows Modern Web Guidance: showModal(), aria-labelledby, autofocus on safe Cancel action,
 * overscroll containment, and pointer fallback for light-dismiss when closedby is unavailable.
 */
export default function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  isBusy = false,
  onConfirm,
  onCancel,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (e) => {
      if (isBusy) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      onCancel?.();
    };

    const handleClose = () => {
      dialog.returnValue = '';
    };

    // Fallback light-dismiss for browsers lacking closedby="any"
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const handlePointerDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e) => {
      if (!isBusy && pressedOutside && isOutside(e)) {
        onCancel?.();
      }
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isBusy, onCancel]);

  const confirmBtnClasses =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-500/40'
      : 'bg-electric hover:bg-electric-hover text-white border-electric/40';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      closedby={isBusy ? 'none' : 'any'}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl bg-navy-surface border border-navy-border text-cool-white p-0 shadow-2xl"
    >
      <div className="p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                variant === 'danger'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                  : 'bg-electric/10 border-electric/30 text-electric'
              }`}
            >
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <h1 id={titleId} className="text-base font-semibold text-cool-white leading-snug">
              {title}
            </h1>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={isBusy}
            aria-label="Close dialog"
            className="p-1.5 rounded-lg text-cool-muted hover:text-cool-white hover:bg-navy-elevated transition-colors disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <p id={descId} className="text-sm text-cool-muted leading-relaxed">
          {message}
        </p>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-navy-border">
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            disabled={isBusy}
            className="px-4 py-2 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-xs sm:text-sm font-medium text-cool-white transition-colors disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isBusy}
            className={`px-4 py-2 rounded-lg border text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer ${confirmBtnClasses}`}
          >
            {isBusy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
