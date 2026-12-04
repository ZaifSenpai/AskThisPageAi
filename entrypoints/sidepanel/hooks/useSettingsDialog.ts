import { useCallback, useState, type FormEvent } from 'react';

import type { SettingsDraft } from '../types';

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
  });

  const openSettings = useCallback(async () => {
    setSettingsDraft({ geminiApiKey: '', geminiModel: '' });
    setSettingsLoadError(null);
    setSettingsSaveError(null);
    setIsLoadingSettings(true);
    setIsSettingsOpen(true);

    try {
      const savedSettings = await browser.storage.local.get([
        'geminiApiKey',
        'geminiModel',
      ]);
      setSettingsDraft({
        geminiApiKey:
          typeof savedSettings.geminiApiKey === 'string'
            ? savedSettings.geminiApiKey
            : '',
        geminiModel:
          typeof savedSettings.geminiModel === 'string'
            ? savedSettings.geminiModel
            : '',
      });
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
    if (isSavingSettings) return;

    setSettingsLoadError(null);
    setSettingsSaveError(null);
    setIsSettingsOpen(false);
  }, [isSavingSettings]);

  const saveSettings = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (isLoadingSettings || settingsLoadError || isSavingSettings) return;

      setIsSavingSettings(true);
      setSettingsSaveError(null);

      try {
        await browser.storage.local.set({
          geminiApiKey: settingsDraft.geminiApiKey.trim(),
          geminiModel: settingsDraft.geminiModel.trim(),
        });
        setIsSettingsOpen(false);
      } catch (error) {
        console.error('Failed to save settings:', error);
        setSettingsSaveError(
          `Could not save settings. ${getErrorMessage(error)}`,
        );
      } finally {
        setIsSavingSettings(false);
      }
    },
    [isLoadingSettings, isSavingSettings, settingsDraft, settingsLoadError],
  );

  return {
    isSettingsOpen,
    isLoadingSettings,
    isSavingSettings,
    settingsLoadError,
    settingsSaveError,
    settingsDraft,
    setSettingsDraft,
    openSettings,
    closeSettings,
    saveSettings,
  };
}
