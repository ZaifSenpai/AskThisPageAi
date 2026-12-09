import { useCallback, useRef, useState } from 'react';

import type { SettingsDraft } from '../types';

const DEFAULT_CHAT_FONT_SIZE = 15;
const MIN_CHAT_FONT_SIZE = 12;
const MAX_CHAT_FONT_SIZE = 20;

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'An unexpected error occurred.';
}

export function useSettingsDialog() {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isLoadingSettings, setIsLoadingSettings] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(
    null,
  );
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(
    null,
  );
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft>({
    geminiApiKey: '',
    geminiModel: '',
    chatFontSize: DEFAULT_CHAT_FONT_SIZE,
  });
  const draftRef = useRef(settingsDraft);
  const dirtyFields = useRef(new Set<keyof SettingsDraft>());
  const savingRef = useRef(false);

  const persistChanges = useCallback(async () => {
    if (savingRef.current || dirtyFields.current.size === 0) return;

    savingRef.current = true;
    setIsSavingSettings(true);
    setSettingsSaveError(null);
    try {
      while (dirtyFields.current.size > 0) {
        const snapshot = draftRef.current;
        const fields = [...dirtyFields.current];
        const changes: Partial<SettingsDraft> = {};
        if (fields.includes('geminiApiKey')) {
          changes.geminiApiKey = snapshot.geminiApiKey.trim();
        }
        if (fields.includes('geminiModel')) {
          changes.geminiModel = snapshot.geminiModel.trim();
        }
        if (fields.includes('chatFontSize')) {
          changes.chatFontSize = Math.max(
            MIN_CHAT_FONT_SIZE,
            Math.min(MAX_CHAT_FONT_SIZE, snapshot.chatFontSize),
          );
        }
        await browser.storage.local.set(changes);
        for (const field of fields) {
          if (draftRef.current[field] === snapshot[field]) {
            dirtyFields.current.delete(field);
          }
        }
      }
    } catch (error) {
      console.error('Failed to save settings:', error);
      setSettingsSaveError(
        `Could not save settings. ${getErrorMessage(error)} Retry saving or close to discard unsaved changes.`,
      );
    } finally {
      savingRef.current = false;
      setIsSavingSettings(false);
    }
  }, []);

  const changeSettings = useCallback((changes: Partial<SettingsDraft>) => {
    const updated = { ...draftRef.current, ...changes };
    draftRef.current = updated;
    setSettingsDraft(updated);
    if (changes.geminiApiKey !== undefined) dirtyFields.current.add('geminiApiKey');
    if (changes.geminiModel !== undefined) dirtyFields.current.add('geminiModel');
    if (changes.chatFontSize !== undefined) dirtyFields.current.add('chatFontSize');
    void persistChanges();
  }, [persistChanges]);

  const openSettings = useCallback(async () => {
    const initialDraft = {
      geminiApiKey: '',
      geminiModel: '',
      chatFontSize: DEFAULT_CHAT_FONT_SIZE,
    };
    draftRef.current = initialDraft;
    dirtyFields.current.clear();
    setSettingsDraft(initialDraft);
    setSettingsLoadError(null);
    setSettingsSaveError(null);
    setIsLoadingSettings(true);
    setIsSettingsOpen(true);

    try {
      const savedSettings = await browser.storage.local.get([
        'geminiApiKey',
        'geminiModel',
        'chatFontSize',
      ]);
      const loadedDraft = {
        geminiApiKey:
          typeof savedSettings.geminiApiKey === 'string'
            ? savedSettings.geminiApiKey
            : '',
        geminiModel:
          typeof savedSettings.geminiModel === 'string'
            ? savedSettings.geminiModel
            : '',
        chatFontSize:
          typeof savedSettings.chatFontSize === 'number'
            ? savedSettings.chatFontSize
            : DEFAULT_CHAT_FONT_SIZE,
      };
      draftRef.current = loadedDraft;
      setSettingsDraft(loadedDraft);
    } catch (error) {
      console.error('Failed to load settings:', error);
      setSettingsLoadError(
        'Could not load saved settings. Close the dialog and try again.',
      );
    } finally {
      setIsLoadingSettings(false);
    }
  }, []);

  const closeSettings = useCallback(() => {
    if (savingRef.current) return;

    setSettingsLoadError(null);
    setSettingsSaveError(null);
    setIsSettingsOpen(false);
  }, []);

  return {
    isSettingsOpen,
    isLoadingSettings,
    isSavingSettings,
    settingsLoadError,
    settingsSaveError,
    settingsDraft,
    changeSettings,
    openSettings,
    closeSettings,
    retrySavingSettings: persistChanges,
    DEFAULT_CHAT_FONT_SIZE,
    MIN_CHAT_FONT_SIZE,
    MAX_CHAT_FONT_SIZE,
  };
}
