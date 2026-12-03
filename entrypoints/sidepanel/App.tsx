import { useCallback, useEffect, useRef, useState } from 'react';

import { isArticleResponse } from '../../utils/article-messaging';

type EmbeddingServiceState = 'idle' | 'initializing' | 'ready' | 'error';
type EmbeddingResultState = 'idle' | 'loading' | 'ready' | 'error';

interface PageEmbeddingRecord {
  id: string;
  text: string;
  embedding: number[];
  metadata: {
    url: string;
    chunkIndex: number;
    timestamp: number;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNumberArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) => typeof item === 'number' && Number.isFinite(item),
    )
  );
}

function isPageEmbeddingRecord(value: unknown): value is PageEmbeddingRecord {
  if (!isRecord(value) || !isRecord(value.metadata)) return false;

  return (
    typeof value.id === 'string' &&
    typeof value.text === 'string' &&
    isNumberArray(value.embedding) &&
    typeof value.metadata.url === 'string' &&
    typeof value.metadata.chunkIndex === 'number' &&
    typeof value.metadata.timestamp === 'number'
  );
}

function isPageEmbeddingRecordArray(
  value: unknown,
): value is PageEmbeddingRecord[] {
  return Array.isArray(value) && value.every(isPageEmbeddingRecord);
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'The embedding service could not be initialized.';
}

function formatEstimatedTimeRemaining(milliseconds: number): string {
  const totalSeconds = Math.max(1, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) return `about ${hours}h ${minutes}m`;
  if (minutes > 0) return `about ${minutes}m ${seconds}s`;
  return `about ${seconds}s`;
}

function App() {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [status, setStatus] = useState('Waiting for page content…');
  const [embeddingServiceState, setEmbeddingServiceState] =
    useState<EmbeddingServiceState>('idle');
  const [embeddingServiceError, setEmbeddingServiceError] = useState<
    string | null
  >(null);
  const [embeddingResult, setEmbeddingResult] = useState<
    PageEmbeddingRecord[] | null
  >(null);
  const [embeddingResultState, setEmbeddingResultState] =
    useState<EmbeddingResultState>('idle');
  const [embeddingProgress, setEmbeddingProgress] = useState<number | null>(
    null,
  );
  const [estimatedRemainingMs, setEstimatedRemainingMs] = useState<
    number | null
  >(null);
  const [embeddingResultError, setEmbeddingResultError] = useState<
    string | null
  >(null);

  const isMounted = useRef(false);
  const panelWindowId = useRef<number | undefined>(undefined);
  const latestRequest = useRef(0);
  const lastEmbeddingRequestKey = useRef<string | null>(null);
  const embeddingStartedAt = useRef<number | null>(null);

  const initEmbeddingService = useCallback(async () => {
    setEmbeddingServiceState('initializing');
    setEmbeddingServiceError(null);

    try {
      const response: unknown = await browser.runtime.sendMessage({
        target: 'offscreen',
        type: 'init',
      });

      if (isRecord(response) && response.ok === false) {
        throw new Error(
          typeof response.error === 'string'
            ? response.error
            : 'The background could not start the offscreen document.',
        );
      }
    } catch (requestError) {
      console.error(
        'Failed to request embedding service initialization:',
        requestError,
      );
      setEmbeddingServiceState('error');
      setEmbeddingServiceError(getErrorMessage(requestError));
    }
  }, []);

  const loadArticle = useCallback(async (tabId?: number) => {
    const requestId = ++latestRequest.current;
    lastEmbeddingRequestKey.current = null;
    setMarkdown(null);
    setPageUrl(null);
    setEmbeddingResult(null);
    setEmbeddingResultState('idle');
    setEmbeddingProgress(null);
    setEstimatedRemainingMs(null);
    embeddingStartedAt.current = null;
    setEmbeddingResultError(null);
    setError(null);
    setIsLoading(true);
    setStatus('Refreshing page content…');

    try {
      const tab =
        typeof tabId === 'number'
          ? await browser.tabs.get(tabId)
          : (
              await browser.tabs.query({
                active: true,
                currentWindow: true,
              })
            )[0];

      if (typeof tab?.id !== 'number') {
        throw new Error('No active browser tab was found.');
      }

      panelWindowId.current ??= tab.windowId;

      const response: unknown = await browser.tabs.sendMessage(tab.id, {
        type: 'EXTRACT_ARTICLE',
      });

      if (!isArticleResponse(response)) {
        throw new Error('The page returned an invalid article response.');
      }

      if (!isMounted.current || requestId !== latestRequest.current) return;

      if (response.ok) {
        setStatus('Page content extracted successfully.');
        setMarkdown(response.markdown);
        setPageUrl(response.pageUrl);
      } else {
        setStatus('Failed to extract page content.');
        setError(response.error);
      }
      setIsLoading(false);
    } catch (requestError) {
      console.error('Failed to extract the current page:', requestError);
      if (isMounted.current && requestId === latestRequest.current) {
        setStatus('Failed to extract the current page.');
        setError(
          'This page could not be read. Browser pages and other protected pages are not supported.',
        );
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void initEmbeddingService();
    }, 500);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [initEmbeddingService]);

  useEffect(() => {
    if (
      embeddingServiceState !== 'ready' ||
      markdown === null ||
      pageUrl === null
    ) {
      return;
    }

    const requestKey = JSON.stringify([pageUrl, markdown]);
    if (lastEmbeddingRequestKey.current === requestKey) return;

    lastEmbeddingRequestKey.current = requestKey;
    setEmbeddingResult(null);
    setEmbeddingResultState('loading');
    setEmbeddingProgress(0);
    setEstimatedRemainingMs(null);
    embeddingStartedAt.current = performance.now();
    setEmbeddingResultError(null);
    setStatus('Creating embeddings for the extracted content…');

    let isCurrentRequest = true;

    async function requestEmbedding() {
      try {
        const response: unknown = await browser.runtime.sendMessage({
          target: 'offscreen',
          type: 'embed',
          text: markdown,
          pageUrl,
        });

        if (
          isCurrentRequest &&
          isRecord(response) &&
          response.ok === false
        ) {
          throw new Error(
            typeof response.error === 'string'
              ? response.error
              : 'The offscreen document could not process the embedding request.',
          );
        }
      } catch (requestError) {
        if (!isCurrentRequest) return;

        console.error('Failed to request page embeddings:', requestError);
        setEmbeddingResultState('error');
        setEmbeddingResultError(getErrorMessage(requestError));
        setEmbeddingProgress(null);
        setEstimatedRemainingMs(null);
        embeddingStartedAt.current = null;
        setStatus('Failed to generate embeddings.');
      }
    }

    void requestEmbedding();

    return () => {
      isCurrentRequest = false;
    };
  }, [embeddingServiceState, markdown, pageUrl]);

  useEffect(() => {
    isMounted.current = true;

    function handleTabActivated({
      tabId,
      windowId,
    }: {
      tabId: number;
      windowId: number;
    }) {
      if (windowId === panelWindowId.current) {
        void loadArticle(tabId);
      }
    }

    browser.tabs.onActivated.addListener(handleTabActivated);
    void loadArticle();

    return () => {
      isMounted.current = false;
      latestRequest.current += 1;
      browser.tabs.onActivated.removeListener(handleTabActivated);
    };
  }, [loadArticle]);

  useEffect(() => {
    function handleEmbeddingStatus(message: unknown) {
      if (!isRecord(message) || message.target !== 'sidepanel') return;

      switch (message.status) {
        case 'loading':
          setEmbeddingServiceState('initializing');
          setEmbeddingServiceError(null);
          break;
        case 'ready':
          setEmbeddingServiceState('ready');
          setEmbeddingServiceError(null);
          break;
        case 'embedding_progress':
          if (
            typeof message.progress === 'number' &&
            Number.isFinite(message.progress)
          ) {
            const progress = Math.min(100, Math.max(0, message.progress));
            const completedChunks = message.completedChunks;
            const totalChunks = message.totalChunks;
            const progressFraction =
              typeof completedChunks === 'number' &&
              typeof totalChunks === 'number' &&
              Number.isFinite(completedChunks) &&
              Number.isFinite(totalChunks) &&
              totalChunks > 0
                ? Math.min(1, Math.max(0, completedChunks / totalChunks))
                : progress / 100;
            const startedAt = embeddingStartedAt.current;
            const elapsedMs =
              startedAt === null ? 0 : performance.now() - startedAt;
            const remainingMs =
              progressFraction > 0 &&
              progressFraction < 1 &&
              elapsedMs > 0
                ? (elapsedMs * (1 - progressFraction)) / progressFraction
                : null;

            setEmbeddingProgress(progress);
            setEstimatedRemainingMs(remainingMs);
            setEmbeddingResultState('loading');
            setStatus(
              remainingMs !== null
                ? `Embedding page chunks: ${progress}% · ${formatEstimatedTimeRemaining(remainingMs)} remaining`
                : progress >= 100
                  ? 'Embedding page chunks: 100% · finalizing…'
                  : `Embedding page chunks: ${progress}% · estimating remaining time…`,
            );
          }
          break;
        case 'complete':
          setEmbeddingServiceState('ready');
          setEmbeddingServiceError(null);
          if (isPageEmbeddingRecordArray(message.records)) {
            setEmbeddingResult(message.records);
            setEmbeddingResultState('ready');
            setEmbeddingResultError(null);
            setEmbeddingProgress(100);
            setEstimatedRemainingMs(null);
            embeddingStartedAt.current = null;
            setStatus('Embeddings generated successfully.');
          } else {
            setEmbeddingResult(null);
            setEmbeddingResultState('error');
            setEmbeddingResultError(
              'The embedding service returned invalid embedding records.',
            );
            setEmbeddingProgress(null);
            setEstimatedRemainingMs(null);
            embeddingStartedAt.current = null;
            setStatus('Failed to generate embeddings.');
          }
          break;
        case 'error': {
          const errorMessage =
            typeof message.error === 'string'
              ? message.error
              : 'The embedding service could not be initialized.';
          setEmbeddingServiceState('error');
          setEmbeddingServiceError(errorMessage);
          setEmbeddingResultState('error');
          setEmbeddingResultError(errorMessage);
          setEmbeddingProgress(null);
          setEstimatedRemainingMs(null);
          embeddingStartedAt.current = null;
          setStatus('Failed to generate embeddings.');
          break;
        }
      }
    }

    browser.runtime.onMessage.addListener(handleEmbeddingStatus);
    return () => {
      browser.runtime.onMessage.removeListener(handleEmbeddingStatus);
    };
  }, []);

  const emptyMessage = isLoading
    ? 'Waiting for page content…'
    : (error ?? 'No article content available.');
  const embeddingServiceMessage =
    embeddingServiceState === 'initializing'
      ? 'Initializing the embedding model…'
      : embeddingServiceState === 'ready'
        ? 'Embedding model is ready.'
        : embeddingServiceState === 'error'
          ? (embeddingServiceError ?? 'Embedding model initialization failed.')
          : 'Embedding model is not initialized.';
  const embeddingResultMessage =
    embeddingResultState === 'loading'
      ? embeddingProgress === null
        ? 'Generating embeddings…'
        : `${Math.round(embeddingProgress)}% complete${
            estimatedRemainingMs === null
              ? embeddingProgress < 100
                ? ' · estimating remaining time'
                : ''
              : ` · ${formatEstimatedTimeRemaining(estimatedRemainingMs)} remaining`
          }`
      : embeddingResultState === 'error'
        ? (embeddingResultError ?? 'Embedding generation failed.')
        : embeddingResultState === 'ready' && embeddingResult !== null
          ? JSON.stringify(embeddingResult, null, 2)
          : markdown === null
            ? emptyMessage
            : embeddingServiceState === 'error'
              ? (embeddingServiceError ?? 'The embedding model is unavailable.')
              : embeddingServiceState !== 'ready'
                ? 'Waiting for the embedding model…'
                : 'Waiting for embedding results…';

  return (
    <main className="reader">
      <header className="reader-header">
        <p className="eyebrow">ASK THIS PAGE AI</p>
        <h1>Page reader</h1>
        <p className="status" aria-live={error ? 'assertive' : 'polite'}>
          {isLoading
            ? 'Converting page to Markdown…'
            : error
              ? error
              : 'Markdown ready.'}
        </p>
      </header>

      <section
        className="content-card embedding-card"
        aria-labelledby="embedding-status-title"
      >
        <div
          className={`embedding-card-content embedding-card-${embeddingServiceState}`}
        >
          <div className="embedding-indicator">
            {embeddingServiceState === 'initializing' ? (
              <progress
                className="embedding-spinner"
                aria-label="Initializing embedding model"
              />
            ) : embeddingServiceState === 'ready' ? (
              <svg
                className="embedding-ready-icon"
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M13 5H5v14h14v-8M8.5 12.5l3 3L21 6" />
              </svg>
            ) : embeddingServiceState === 'error' ? (
              <span className="embedding-error-icon" aria-hidden="true">
                !
              </span>
            ) : (
              <span className="embedding-idle-icon" aria-hidden="true" />
            )}
          </div>
          <div className="embedding-card-copy">
            <h2 id="embedding-status-title">Embedding service</h2>
            <p
              role="status"
              aria-live={
                embeddingServiceState === 'error' ? 'assertive' : 'polite'
              }
            >
              {embeddingServiceMessage}
            </p>
          </div>
        </div>
      </section>

      <section>
        <button
          type="button"
          className="card-button"
          onClick={() => void loadArticle()}
          disabled={isLoading}
        >
          {isLoading ? 'Refreshing…' : 'Refresh'}
        </button>
      </section>

      <section className="content-card" aria-labelledby="status-title">
        <div className="card-heading">
          <div>
            <h2 id="status-title">Status</h2>
            <p aria-live="polite">{status}</p>
          </div>
        </div>
      </section>

      <section className="content-card" aria-labelledby="raw-markdown-title">
        <div className="card-heading">
          <div>
            <h2 id="raw-markdown-title">Raw Markdown</h2>
            <p>Markdown returned by the page extractor</p>
          </div>
          <span className="content-label">MARKDOWN</span>
        </div>
        <pre className="content-box raw-content">
          {markdown ?? emptyMessage}
        </pre>
      </section>

      <section className="content-card" aria-labelledby="embedding-results-title">
        <div className="card-heading">
          <div>
            <h2 id="embedding-results-title">Embedding Results</h2>
            <p>Vector generated from the current page</p>
          </div>
          <span className="content-label">VECTOR</span>
        </div>
        <pre className="content-box raw-content">{embeddingResultMessage}</pre>
      </section>
    </main>
  );
}

export default App;
