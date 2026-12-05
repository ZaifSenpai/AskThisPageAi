import {
  useEffect,
  useRef,
  type Dispatch,
  type FormEventHandler,
  type MouseEvent,
  type SetStateAction,
} from 'react';

import type { SettingsDraft } from '../types';
import { DEFAULT_GEMINI_MODEL } from '../constants';
import { ClearHistoryAction } from './ClearHistoryAction';

interface SettingsDialogProps {
  isOpen: boolean;
  isLoadingSettings: boolean;
  isSavingSettings: boolean;
  settingsLoadError: string | null;
  settingsSaveError: string | null;
  settingsDraft: SettingsDraft;
  canClearHistory: boolean;
  onSettingsChange: Dispatch<SetStateAction<SettingsDraft>>;
  onSave: FormEventHandler<HTMLFormElement>;
  onClose: () => void;
  onClearHistory: () => Promise<void>;
}

export function SettingsDialog({
  isOpen,
  isLoadingSettings,
  isSavingSettings,
  settingsLoadError,
  settingsSaveError,
  settingsDraft,
  canClearHistory,
  onSettingsChange,
  onSave,
  onClose,
  onClearHistory,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const geminiApiKeyInputRef = useRef<HTMLInputElement>(null);
  const shouldFocusGeminiApiKeyRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!isOpen) {
      shouldFocusGeminiApiKeyRef.current = false;
      if (dialog.open) dialog.close();
      return;
    }

    dialog.setAttribute('closedby', isSavingSettings ? 'none' : 'any');
    if (!dialog.open) {
      dialog.showModal();
      shouldFocusGeminiApiKeyRef.current = true;
    }
    if (!isLoadingSettings && shouldFocusGeminiApiKeyRef.current) {
      shouldFocusGeminiApiKeyRef.current = false;
      if (!settingsLoadError) geminiApiKeyInputRef.current?.focus();
    }
  }, [isLoadingSettings, isOpen, isSavingSettings, settingsLoadError]);

  const handleDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    const dialog = event.currentTarget;
    if (
      isSavingSettings ||
      'closedBy' in HTMLDialogElement.prototype ||
      event.target !== dialog
    ) {
      return;
    }

    const bounds = dialog.getBoundingClientRect();
    const clickedInside =
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom;

    if (!clickedInside) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      aria-labelledby="settings-dialog-title"
      aria-busy={isLoadingSettings || isSavingSettings}
      onClick={handleDialogClick}
      onClose={onClose}
      onCancel={(event) => {
        if (isSavingSettings) event.preventDefault();
      }}
    >
      <header className="settings-dialog-header">
        <p className="eyebrow">CONFIGURATION</p>
        <h1 id="settings-dialog-title">Settings</h1>
      </header>

      <form
        className="settings-form"
        aria-labelledby="settings-dialog-title"
        onSubmit={onSave}
      >
        <div className="settings-field">
          <label htmlFor="gemini-api-key">Gemini API key</label>
          <input
            ref={geminiApiKeyInputRef}
            autoComplete="new-password"
            autoFocus
            disabled={
              isLoadingSettings ||
              isSavingSettings ||
              settingsLoadError !== null
            }
            id="gemini-api-key"
            name="geminiApiKey"
            autoCapitalize="none"
            onChange={(event) => {
              const geminiApiKey = event.currentTarget.value;
              onSettingsChange((current) => ({ ...current, geminiApiKey }));
            }}
            spellCheck={false}
            type="password"
            value={settingsDraft.geminiApiKey}
          />
          <p className="settings-api-link">
            Get you Gemini API key from{' '}
            <a
              href="https://aistudio.google.com/api-keys"
              target="_blank"
              rel="noopener noreferrer"
              tabIndex={-1}
            >
              Google AI Studio
            </a>
            .
          </p>
        </div>

        <div className="settings-field">
          <label htmlFor="gemini-model">Model</label>
          <input
            autoComplete="off"
            disabled={
              isLoadingSettings ||
              isSavingSettings ||
              settingsLoadError !== null
            }
            id="gemini-model"
            name="geminiModel"
            autoCapitalize="none"
            onChange={(event) => {
              const geminiModel = event.currentTarget.value;
              onSettingsChange((current) => ({ ...current, geminiModel }));
            }}
            onKeyDown={(event) => {
              if (event.key === 'Tab' && !event.currentTarget.value) {
                event.preventDefault();
                onSettingsChange((current) => ({
                  ...current,
                  geminiModel: DEFAULT_GEMINI_MODEL,
                }));
              }
            }}
            placeholder={DEFAULT_GEMINI_MODEL}
            spellCheck={false}
            type="text"
            value={settingsDraft.geminiModel}
          />
        </div>

        <div className="settings-field">
          <label htmlFor="chat-font-size">Chat font size</label>
          <select
            aria-describedby="chat-font-size-hint"
            disabled={
              isLoadingSettings ||
              isSavingSettings ||
              settingsLoadError !== null
            }
            id="chat-font-size"
            name="chatFontSize"
            value={settingsDraft.chatFontSize}
            onChange={(event) => {
              const chatFontSize = Number(event.currentTarget.value);
              onSettingsChange((current) => ({ ...current, chatFontSize }));
            }}
          >
            {Array.from({ length: 9 }, (_, index) => index + 12).map((size) => (
              <option key={size} value={size}>
                {size}px
              </option>
            ))}
          </select>
          <p className="settings-field-hint" id="chat-font-size-hint">
            Adjust the font size for messages in the chat.
          </p>
        </div>

        <p className="settings-storage-note">
          Settings are stored locally in this browser and are not encrypted or
          synced.
        </p>

        {isLoadingSettings && (
          <p className="settings-message" role="status">
            Loading saved settings…
          </p>
        )}
        {settingsLoadError && (
          <p className="settings-message settings-message-error" role="alert">
            {settingsLoadError}
          </p>
        )}
        {settingsSaveError && (
          <p className="settings-message settings-message-error" role="alert">
            {settingsSaveError}
          </p>
        )}

        <div className="settings-actions">
          <ClearHistoryAction
            disabled={!canClearHistory}
            onClearHistory={onClearHistory}
          />
          <button
            className="settings-button settings-button-secondary"
            disabled={isSavingSettings}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className="settings-button settings-button-primary"
            disabled={
              isLoadingSettings ||
              isSavingSettings ||
              settingsLoadError !== null
            }
            type="submit"
          >
            {isSavingSettings ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
