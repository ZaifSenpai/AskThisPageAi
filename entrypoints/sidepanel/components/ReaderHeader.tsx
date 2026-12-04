import { Settings } from 'lucide-react';

interface ReaderHeaderProps {
  onOpenSettings: () => void;
  settingsOpen: boolean;
}

export function ReaderHeader({
  onOpenSettings,
  settingsOpen,
}: ReaderHeaderProps) {
  return (
    <header className="reader-header">
      <div>
        <p className="eyebrow">ASK THIS PAGE AI</p>
        <h1>Page reader</h1>
      </div>
      <button
        type="button"
        className="settings-trigger"
        aria-label="Open settings"
        aria-haspopup="dialog"
        aria-expanded={settingsOpen}
        onClick={onOpenSettings}
      >
        <Settings aria-hidden="true" />
      </button>
    </header>
  );
}
