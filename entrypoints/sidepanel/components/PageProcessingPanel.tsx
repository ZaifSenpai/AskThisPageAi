import { Check, X } from 'lucide-react';

import type { StatusIndicatorState } from '../types';

interface StatusRowProps {
  label: string;
  message: string;
  state: StatusIndicatorState;
}

interface PageProcessingPanelProps {
  embeddingServiceMessage: string;
  embeddingServiceIndicator: StatusIndicatorState;
  pageMessage: string;
  pageIndicator: StatusIndicatorState;
  embeddingMessage: string;
  embeddingIndicator: StatusIndicatorState;
  isProcessing: boolean;
  onProcess: () => void;
}

function StatusRow({ label, message, state }: StatusRowProps) {
  return (
    <li className={`status-row status-row-${state}`}>
      <span className={`status-indicator status-indicator-${state}`}>
        {state === 'loading' ? (
          <progress
            className="embedding-spinner"
            aria-label={`${label}: ${message}`}
          />
        ) : state === 'ready' ? (
          <Check aria-hidden="true" />
        ) : (
          <X aria-hidden="true" />
        )}
      </span>
      <span className="status-row-copy">
        <span className="status-row-label">{label}</span>
        <span className="status-row-message" aria-live="polite">
          {message}
        </span>
      </span>
    </li>
  );
}

export function PageProcessingPanel({
  embeddingServiceMessage,
  embeddingServiceIndicator,
  pageMessage,
  pageIndicator,
  embeddingMessage,
  embeddingIndicator,
  isProcessing,
  onProcess,
}: PageProcessingPanelProps) {
  return (
    <>
      <section className="content-card" aria-labelledby="status-title">
        <div className="card-heading">
          <h2 id="status-title">Status</h2>
        </div>
        <ul className="processing-status-list">
          <StatusRow
            label="Embedding service"
            message={embeddingServiceMessage}
            state={embeddingServiceIndicator}
          />
          <StatusRow
            label="Web page"
            message={pageMessage}
            state={pageIndicator}
          />
          <StatusRow
            label="Embeddings"
            message={embeddingMessage}
            state={embeddingIndicator}
          />
        </ul>
      </section>

      <button
        type="button"
        className="card-button"
        onClick={onProcess}
        disabled={isProcessing}
      >
        {isProcessing ? 'Processing…' : 'Process'}
      </button>
    </>
  );
}
