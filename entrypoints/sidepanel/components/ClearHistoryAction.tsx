import { useEffect, useRef, useState } from 'react';

interface ClearHistoryActionProps {
  disabled: boolean;
  onClearHistory: () => Promise<void>;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'An unexpected error occurred.';
}

export function ClearHistoryAction({
  disabled,
  onClearHistory,
}: ClearHistoryActionProps) {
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
      await onClearHistory();
      dialogRef.current?.close();
      setIsDialogOpen(false);
    } catch (error) {
      console.error('Failed to clear chat history:', error);
      setErrorMessage(`Could not clear chat history. ${getErrorMessage(error)}`);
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
        Clear chat history
      </button>
      {isDialogOpen && (
        <dialog
          ref={dialogRef}
          className="settings-dialog"
          aria-labelledby="clear-history-dialog-title"
          aria-describedby="clear-history-dialog-description"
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
            <h1 id="clear-history-dialog-title">Clear chat history?</h1>
          </header>
          <p
            id="clear-history-dialog-description"
            className="settings-storage-note"
          >
            This will permanently delete all saved chat history.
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
