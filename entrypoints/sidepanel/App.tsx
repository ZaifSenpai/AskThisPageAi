import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isArticleResponse } from '../../utils/article-messaging';

const allowedTags = [
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'dd',
  'del',
  'div',
  'dl',
  'dt',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'li',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
];

type EmbeddingServiceState = 'idle' | 'initializing' | 'ready' | 'error';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'The embedding service could not be initialized.';
}

function App() {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [status, setStatus] = useState('Waiting for page content…');
  const [embeddingServiceState, setEmbeddingServiceState] =
    useState<EmbeddingServiceState>('idle');
  const [embeddingServiceError, setEmbeddingServiceError] = useState<
    string | null
  >(null);

  const isMounted = useRef(false);
  const panelWindowId = useRef<number | undefined>(undefined);
  const latestRequest = useRef(0);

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
    setMarkdown(null);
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

        setStatus('Generating embeddings for the extracted content…');
        debugger;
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
    setTimeout(() => {
      initEmbeddingService();
    }, 500);
  }, [initEmbeddingService]);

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
        case 'complete':
          setEmbeddingServiceState('ready');
          setEmbeddingServiceError(null);
          break;
        case 'error':
          setEmbeddingServiceState('error');
          setEmbeddingServiceError(
            typeof message.error === 'string'
              ? message.error
              : 'The embedding service could not be initialized.',
          );
          break;
      }
    }

    browser.runtime.onMessage.addListener(handleEmbeddingStatus);
    return () => {
      browser.runtime.onMessage.removeListener(handleEmbeddingStatus);
    };
  }, []);

  const safeContent = useMemo(
    () =>
      markdown !== null
        ? DOMPurify.sanitize(marked.parse(markdown, { async: false }), {
            ALLOWED_TAGS: allowedTags,
            ALLOWED_ATTR: ['href', 'title', 'colspan', 'rowspan', 'scope'],
          })
        : '',
    [markdown],
  );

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

  return (
    <main className="reader">
      <header className="reader-header">
        <p className="eyebrow">ASK THIS PAGE</p>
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

      <section
        className="content-card"
        aria-labelledby="rendered-markdown-title"
      >
        <div className="card-heading">
          <div>
            <h2 id="rendered-markdown-title">Rendered Markdown</h2>
            <p>Formatted article preview</p>
          </div>
          <span className="content-label">PREVIEW</span>
        </div>
        <div className="content-box rendered-content">
          {markdown !== null ? (
            <article
              className="article-content"
              dangerouslySetInnerHTML={{ __html: safeContent }}
            />
          ) : (
            <p className="empty-message">{emptyMessage}</p>
          )}
        </div>
      </section>
    </main>
  );
}

export default App;
