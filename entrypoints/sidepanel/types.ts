export type StatusIndicatorState = 'idle' | 'loading' | 'ready' | 'error';

export interface SettingsDraft {
  geminiApiKey: string;
  geminiModel: string;
  chatFontSize: number;
}
