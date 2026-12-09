import Tippy from '@tippyjs/react';
import { DatabaseZap, RefreshCw, Settings } from 'lucide-react';
import { useEffect, useState } from 'react';
import 'tippy.js/dist/tippy.css';

interface ReaderHeaderProps {
  onOpenSettings: () => void;
  settingsOpen: boolean;
  isIndexed: boolean;
  isNotIndexed: boolean;
  isIndexing: boolean;
  canIndex: boolean;
  onIndexPage: () => void;
}

export function ReaderHeader({
  onOpenSettings,
  settingsOpen,
  isIndexed,
  isNotIndexed,
  isIndexing,
  canIndex,
  onIndexPage,
}: ReaderHeaderProps) {
  const label = isIndexed ? 'Re-index this page' : 'Index this page';
  const indexStatus = isIndexed ? 'Click the button to re-index this page' : 'Click the button to index this page';
  const [hintDismissed, setHintDismissed] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const showHint = isNotIndexed && !hintDismissed;

  useEffect(() => {
    if (!showHint) return;
    const timeoutId = window.setTimeout(() => setHintDismissed(true), 6000);
    return () => window.clearTimeout(timeoutId);
  }, [showHint]);

  const IndexIcon = isIndexed ? RefreshCw : DatabaseZap;

  return (
    <header className="reader-header">
      <div>
        <p className="eyebrow">ASK THIS PAGE AI</p>
        <h1>Page reader</h1>
      </div>
      <div className="header-actions">
        <Tippy
          content={
            showHint ? 'Click here to add this page to the index' : indexStatus
          }
          placement="left"
          theme={showHint ? 'hint' : undefined}
          visible={showHint || isHovered}
        >
          <span
            className="tooltip-anchor"
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
          >
            <button
              type="button"
              className="index-trigger"
              aria-label={label}
              aria-busy={isIndexing}
              disabled={!canIndex}
              onClick={() => {
                setHintDismissed(true);
                onIndexPage();
              }}
            >
              <IndexIcon aria-hidden="true" />
            </button>
          </span>
        </Tippy>
        <Tippy content="Settings" placement="bottom-end">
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
        </Tippy>
      </div>
    </header>
  );
}
