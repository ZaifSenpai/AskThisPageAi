import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { X } from 'lucide-react';

import type { SettingsDraft } from '../types';
import { DEFAULT_GEMINI_MODEL } from '../constants';
import { getAvailableModels } from '../chatService';
import { formatStorageUsage } from '../storageUsage';
import { ClearHistoryAction } from './ClearHistoryAction';

interface SettingsDialogProps {
  isOpen: boolean;
  isLoadingSettings: boolean;
  isSavingSettings: boolean;
  settingsLoadError: string | null;
  settingsSaveError: string | null;
  settingsDraft: SettingsDraft;
  canClearHistory: boolean;
  canClearIndex: boolean;
  onSettingsChange: (changes: Partial<SettingsDraft>) => void;
  onRetrySave: () => void;
  onClose: () => void;
  onClearHistory: () => Promise<void>;
  onClearIndex: () => Promise<void>;
}

export function SettingsDialog({
  isOpen,
  isLoadingSettings,
  isSavingSettings,
  settingsLoadError,
  settingsSaveError,
  settingsDraft,
  canClearHistory,
  canClearIndex,
  onSettingsChange,
  onRetrySave,
  onClose,
  onClearHistory,
  onClearIndex,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const geminiApiKeyInputRef = useRef<HTMLInputElement>(null);
  const shouldFocusGeminiApiKeyRef = useRef(false);
  const [modelRequest, setModelRequest] = useState<{
    apiKey: string;
    models: string[];
    status: 'loading' | 'ready' | 'error';
  } | null>(null);
  const [modelRetry, setModelRetry] = useState(0);
  const [storageUsage, setStorageUsage] = useState('Checking…');
  const [storageRefresh, setStorageRefresh] = useState(0);
  const apiKey = settingsDraft.geminiApiKey.trim();

  useEffect(() => {
    if (!isOpen) return;

    let active = true;
    setStorageUsage('Checking…');
    const loadStorageUsage = async () => {
      try {
        if (!navigator.storage?.estimate) {
          if (active) setStorageUsage('Unavailable');
          return;
        }
        const estimate = await navigator.storage.estimate();
        const details = 'usageDetails' in estimate ? estimate.usageDetails : null;
        const bytes =
          typeof details === 'object' && details !== null && 'indexedDB' in details
            ? details.indexedDB
            : undefined;
        if (active) {
          setStorageUsage(
            typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0
              ? formatStorageUsage(bytes)
              : 'Unavailable',
          );
        }
      } catch (error) {
        console.error('Failed to estimate IndexedDB usage:', error);
        if (active) setStorageUsage('Could not estimate storage usage.');
      }
    };
    void loadStorageUsage();
    return () => {
      active = false;
    };
  }, [isOpen, storageRefresh]);

  useEffect(() => {
    if (!isOpen || isLoadingSettings || settingsLoadError || !apiKey) {
      setModelRequest(null);
      return;
    }

    let active = true;
    setModelRequest({ apiKey, models: [], status: 'loading' });
    const timer = window.setTimeout(async () => {
      try {
        const models = await getAvailableModels(apiKey);
        if (active) setModelRequest({ apiKey, models, status: 'ready' });
      } catch (error) {
        if (!active) return;
        console.error('Failed to load Gemini models:', error);
        setModelRequest({ apiKey, models: [], status: 'error' });
      }
    }, 500);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [apiKey, isOpen, isLoadingSettings, settingsLoadError, modelRetry]);

  const currentModelRequest =
    isOpen && apiKey && modelRequest?.apiKey === apiKey ? modelRequest : null;
  const models = currentModelRequest?.models ?? [];
  const modelStatus = apiKey ? currentModelRequest?.status ?? 'loading' : 'empty';
  const selectedModel = settingsDraft.geminiModel.trim() || DEFAULT_GEMINI_MODEL;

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
      if (!settingsLoadError && !settingsDraft.geminiApiKey) {
        geminiApiKeyInputRef.current?.focus();
      }
    }
  }, [
    isLoadingSettings,
    isOpen,
    isSavingSettings,
    settingsLoadError,
    settingsDraft.geminiApiKey,
  ]);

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
      aria-busy={isLoadingSettings}
      onClick={handleDialogClick}
      onClose={onClose}
      onCancel={(event) => {
        if (isSavingSettings) event.preventDefault();
      }}
    >
      <header className="settings-dialog-header settings-dialog-header-main">
        <div>
          <p className="eyebrow">CONFIGURATION</p>
          <h1 id="settings-dialog-title">Settings</h1>
        </div>
        <button
          aria-label="Close settings"
          className="settings-close"
          disabled={isSavingSettings}
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" />
        </button>
      </header>

      <form
        className="settings-form"
        aria-labelledby="settings-dialog-title"
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="settings-field">
          <label htmlFor="gemini-api-key">Gemini API key</label>
          <input
            ref={geminiApiKeyInputRef}
            autoComplete="new-password"
            autoFocus
            disabled={
              isLoadingSettings ||
              settingsLoadError !== null
            }
            id="gemini-api-key"
            name="geminiApiKey"
            autoCapitalize="none"
            onChange={(event) => {
              const geminiApiKey = event.currentTarget.value;
              onSettingsChange({ geminiApiKey });
            }}
            spellCheck={false}
            type="password"
            value={settingsDraft.geminiApiKey}
          />
          <p className="settings-api-link">
            Get you Free Gemini API key from{' '}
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
          <select
            aria-describedby="gemini-model-hint"
            disabled={
              isLoadingSettings ||
              settingsLoadError !== null ||
              modelStatus !== 'ready' ||
              models.length === 0
            }
            id="gemini-model"
            name="geminiModel"
            onChange={(event) => {
              const geminiModel = event.currentTarget.value;
              onSettingsChange({ geminiModel });
            }}
            value={modelStatus === 'ready' && models.length > 0 ? selectedModel : ''}
          >
            {modelStatus !== 'ready' || models.length === 0 ? (
              <option value="">
                {modelStatus === 'empty'
                  ? 'Enter an API key first'
                  : modelStatus === 'loading'
                    ? 'Loading models…'
                    : modelStatus === 'error'
                      ? 'Could not load models'
                      : 'No models available'}
              </option>
            ) : (
              <>
                {!models.includes(selectedModel) && (
                  <option value={selectedModel} disabled>
                    {selectedModel} (not available)
                  </option>
                )}
                {models.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </>
            )}
          </select>
          <p
            className={modelStatus === 'error' ? 'settings-message settings-message-error' : 'settings-field-hint'}
            id="gemini-model-hint"
            role={modelStatus === 'error' ? 'alert' : 'status'}
          >
            {modelStatus === 'error'
              ? 'Could not load models. Check your API key and try again.'
              : modelStatus === 'ready' && models.length === 0
                ? 'No models were returned for this API key.'
                : modelStatus === 'ready' && !models.includes(selectedModel)
                  ? 'The selected model is not available for this API key. Choose another model.'
                  : ''}
          </p>
          {modelStatus === 'error' && (
            <button
              className="settings-button settings-button-secondary"
              disabled={isSavingSettings}
              onClick={() => setModelRetry((retry) => retry + 1)}
              type="button"
            >
              Retry loading models
            </button>
          )}
        </div>

        <div className="settings-field">
          <label htmlFor="chat-font-size">Chat font size</label>
          <select
            aria-describedby="chat-font-size-hint"
            disabled={
              isLoadingSettings ||
              settingsLoadError !== null
            }
            id="chat-font-size"
            name="chatFontSize"
            value={settingsDraft.chatFontSize}
            onChange={(event) => {
              const chatFontSize = Number(event.currentTarget.value);
              onSettingsChange({ chatFontSize });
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

        <div className="settings-field settings-storage-section">
          <strong>Local database size: <span role="status">{storageUsage}</span></strong>
          <p className="settings-field-hint">
            Includes the page index and chat history.
          </p>
          {!canClearIndex && (
            <p className="settings-field-hint">
              Wait for page processing to finish before clearing the index.
            </p>
          )}
          <div className="settings-storage-actions">
            <ClearHistoryAction
              disabled={!canClearIndex || isSavingSettings}
              kind="index"
              onClear={async () => {
                await onClearIndex();
                setStorageRefresh((current) => current + 1);
              }}
            />
            <ClearHistoryAction
              disabled={!canClearHistory}
              kind="history"
              onClear={async () => {
                await onClearHistory();
                setStorageRefresh((current) => current + 1);
              }}
            />
          </div>
        </div>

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
          <>
            <p className="settings-message settings-message-error" role="alert">
              {settingsSaveError}
            </p>
            <button
              className="settings-button settings-button-secondary"
              onClick={onRetrySave}
              type="button"
            >
              Retry saving
            </button>
          </>
        )}
        {isSavingSettings && (
          <p className="settings-message" role="status">
            Saving settings…
          </p>
        )}

      </form>
    </dialog>
  );
}
