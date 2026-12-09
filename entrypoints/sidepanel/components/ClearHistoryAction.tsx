import { useEffect, useRef, useState } from 'react';

interface ClearHistoryActionProps {
  disabled: boolean;
  kind: 'history' | 'index';
  onClear: () => Promise<void>;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'An unexpected error occurred.';
}

export function ClearHistoryAction({
  disabled,
  kind,
  onClear,
}: ClearHistoryActionProps) {
  const isIndex = kind === 'index';
  const itemName = isIndex ? 'page index' : 'chat history';
  const titleId = `clear-${kind}-dialog-title`;
  const descriptionId = `clear-${kind}-dialog-description`;
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (isDialogOpen) {
      if (dialog && !dialog.open) dialog.showModal();
    } else if (dialog?.open) {
      dialog.close();
    }
  }, [isDialogOpen]);

  const closeDialog = () => {
    if (isClearing) return;

    setErrorMessage(null);
    dialogRef.current?.close();
    setIsDialogOpen(false);
  };

  const confirmClearHistory = async () => {
    if (isClearing) return;

    setIsClearing(true);
    setErrorMessage(null);
    try {
      await onClear();
      dialogRef.current?.close();
      setIsDialogOpen(false);
    } catch (error) {
      console.error(`Failed to clear ${itemName}:`, error);
      setErrorMessage(`Could not clear ${itemName}. ${getErrorMessage(error)}`);
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <>
      <button
        className="settings-button settings-button-danger settings-clear-history-button"
        disabled={disabled || isClearing}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isDialogOpen}
        onClick={() => {
          setErrorMessage(null);
          setIsDialogOpen(true);
        }}
      >
        {isIndex ? 'Clear Page Index' : 'Clear Chat History'}
      </button>
      {isDialogOpen && (
        <dialog
          ref={dialogRef}
          className="settings-dialog"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          aria-busy={isClearing}
          onClose={() => {
            setIsDialogOpen(false);
            setErrorMessage(null);
          }}
          onCancel={(event) => {
            if (isClearing) event.preventDefault();
          }}
        >
          <header className="settings-dialog-header">
            <h1 id={titleId}>Clear {itemName}?</h1>
          </header>
          <p
            id={descriptionId}
            className="settings-storage-note"
          >
            {isIndex
              ? 'This will permanently delete all indexed pages. Chat history will be preserved.'
              : 'This will permanently delete all saved chat history.'}
          </p>
          {errorMessage && (
            <p className="settings-message settings-message-error" role="alert">
              {errorMessage}
            </p>
          )}
          <div className="settings-actions">
            <button
              className="settings-button settings-button-secondary"
              disabled={isClearing}
              onClick={closeDialog}
              type="button"
              autoFocus
            >
              Cancel
            </button>
            <button
              className="settings-button settings-button-danger"
              disabled={isClearing}
              onClick={() => void confirmClearHistory()}
              type="button"
            >
              {isClearing ? 'Clearing…' : 'Clear'}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
