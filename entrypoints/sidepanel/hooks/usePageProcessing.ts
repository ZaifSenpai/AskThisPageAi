import { useCallback, useEffect, useRef, useState } from 'react';

import { isArticleResponse } from '../../../utils/article-messaging';
import type { StatusIndicatorState } from '../types';

type EmbeddingServiceState = 'idle' | 'initializing' | 'ready' | 'error';
type EmbeddingResultState = 'idle' | 'loading' | 'ready' | 'error';
type PageState = 'idle' | 'collecting' | 'ready' | 'unsupported';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'An unexpected error occurred.';
}

function formatEstimatedTimeRemaining(milliseconds: number): string {
  const totalSeconds = Math.max(1, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function usePageProcessing() {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [pageState, setPageState] = useState<PageState>('idle');
  const [pageError, setPageError] = useState<string | null>(null);
  const [embeddingServiceState, setEmbeddingServiceState] =
    useState<EmbeddingServiceState>('idle');
  const [embeddingServiceError, setEmbeddingServiceError] = useState<
    string | null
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
  const latestRequest = useRef(0);
  const lastEmbeddingRequestKey = useRef<string | null>(null);
  const embeddingStartedAt = useRef<number | null>(null);

  const resetPageIndexStatus = useCallback(() => {
    latestRequest.current += 1;
    lastEmbeddingRequestKey.current = null;
    embeddingStartedAt.current = null;
    setMarkdown(null);
    setPageUrl(null);
    setIsLoading(false);
    setPageState('idle');
    setPageError(null);
    setEmbeddingResultState('idle');
    setEmbeddingProgress(null);
    setEstimatedRemainingMs(null);
    setEmbeddingResultError(null);
  }, []);

  const clearIndex = useCallback(async () => {
    const response: unknown = await browser.runtime.sendMessage({
      target: 'background',
      type: 'clear_index',
    });
    if (!isRecord(response) || response.ok !== true) {
      throw new Error(
        isRecord(response) && typeof response.error === 'string'
          ? response.error
          : 'The page index could not be cleared.',
      );
    }
    resetPageIndexStatus();
  }, [resetPageIndexStatus]);

  const initEmbeddingService = useCallback(async () => {
    setEmbeddingServiceState('initializing');
    setEmbeddingServiceError(null);

    try {
      const response: unknown = await browser.runtime.sendMessage({
        target: 'background',
        type: 'init',
      });

      if (!isRecord(response) || response.ok !== true) {
        throw new Error(
          isRecord(response) && typeof response.error === 'string'
            ? response.error
            : 'The background could not start the offscreen document.',
        );
      }

      setEmbeddingServiceState('ready');
      setEmbeddingServiceError(null);
    } catch (requestError) {
      console.error(
        'Failed to request indexing service initialization:',
        requestError,
      );
      setEmbeddingServiceState('error');
      setEmbeddingServiceError(getErrorMessage(requestError));
    }
  }, []);

  const loadArticle = useCallback(async (tabId?: number) => {
    if (embeddingServiceState === 'error') {
      void initEmbeddingService();
    }

    const requestId = ++latestRequest.current;
    lastEmbeddingRequestKey.current = null;
    setPageState('collecting');
    setPageError(null);
    setMarkdown(null);
    setPageUrl(null);
    setEmbeddingResultState('idle');
    setEmbeddingProgress(null);
    setEstimatedRemainingMs(null);
    embeddingStartedAt.current = null;
    setEmbeddingResultError(null);
    setIsLoading(true);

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

      const response: unknown = await browser.tabs.sendMessage(tab.id, {
        type: 'EXTRACT_ARTICLE',
      });

      if (!isArticleResponse(response)) {
        throw new Error('The page returned an invalid article response.');
      }

      if (!isMounted.current || requestId !== latestRequest.current) return;

      if (response.ok) {
        setPageState('ready');
        setMarkdown(response.markdown);
        setPageUrl(response.pageUrl);
      } else {
        setPageState('unsupported');
        setPageError(response.error);
      }
      setIsLoading(false);
    } catch (requestError) {
      console.error('Failed to extract the current page:', requestError);
      if (isMounted.current && requestId === latestRequest.current) {
        setPageState('unsupported');
        setPageError(
          getErrorMessage(requestError) ||
            'This browser page cannot be read by the extension.',
        );
        setIsLoading(false);
      }
    }
  }, [embeddingServiceState, initEmbeddingService]);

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
    setEmbeddingResultState('loading');
    setEmbeddingProgress(0);
    setEstimatedRemainingMs(null);
    embeddingStartedAt.current = performance.now();
    setEmbeddingResultError(null);

    let isCurrentRequest = true;

    async function requestEmbedding() {
      try {
        const response: unknown = await browser.runtime.sendMessage({
          target: 'background',
          type: 'embed',
          text: markdown,
          pageUrl,
        });

        if (isCurrentRequest && (!isRecord(response) || response.ok !== true)) {
          throw new Error(
            isRecord(response) && typeof response.error === 'string'
              ? response.error
              : 'The offscreen document could not process the embedding request.',
          );
        }
        if (isCurrentRequest) {
          setEmbeddingResultState('ready');
          setEmbeddingProgress(100);
          setEstimatedRemainingMs(null);
          embeddingStartedAt.current = null;
        }
      } catch (requestError) {
        if (!isCurrentRequest) return;

        console.error('Failed to request page embeddings:', requestError);
        setEmbeddingResultState('error');
        setEmbeddingResultError(getErrorMessage(requestError));
        setEmbeddingProgress(null);
        setEstimatedRemainingMs(null);
        embeddingStartedAt.current = null;
      }
    }

    void requestEmbedding();

    return () => {
      isCurrentRequest = false;
    };
  }, [embeddingServiceState, markdown, pageUrl]);

  useEffect(() => {
    isMounted.current = true;

    return () => {
      isMounted.current = false;
      latestRequest.current += 1;
    };
  }, []);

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
              progressFraction > 0 && progressFraction < 1 && elapsedMs > 0
                ? (elapsedMs * (1 - progressFraction)) / progressFraction
                : null;

            setEmbeddingProgress(progress);
            setEstimatedRemainingMs(remainingMs);
            setEmbeddingResultState('loading');
          }
          break;
        case 'complete':
          setEmbeddingServiceState('ready');
          setEmbeddingServiceError(null);
          setEmbeddingResultState('ready');
          setEmbeddingResultError(null);
          setEmbeddingProgress(100);
          setEstimatedRemainingMs(null);
          embeddingStartedAt.current = null;
          break;
        case 'index_cleared':
          resetPageIndexStatus();
          break;
        case 'error': {
          const errorMessage =
            typeof message.error === 'string'
              ? message.error
              : 'The indexing service could not be initialized.';
          setEmbeddingServiceState('error');
          setEmbeddingServiceError(errorMessage);
          if (embeddingStartedAt.current !== null) {
            setEmbeddingResultState('error');
            setEmbeddingResultError(errorMessage);
            setEmbeddingProgress(null);
            setEstimatedRemainingMs(null);
            embeddingStartedAt.current = null;
          }
          break;
        }
      }
    }

    browser.runtime.onMessage.addListener(handleEmbeddingStatus);
    return () => {
      browser.runtime.onMessage.removeListener(handleEmbeddingStatus);
    };
  }, [resetPageIndexStatus]);

  const embeddingServiceMessage =
    embeddingServiceState === 'initializing'
      ? 'Not Ready · Initializing…'
      : embeddingServiceState === 'ready'
        ? 'Ready'
        : embeddingServiceState === 'error'
          ? `Not Ready · ${embeddingServiceError ?? 'Initialization failed.'}`
          : 'Not Ready';
  const embeddingServiceIndicator: StatusIndicatorState =
    embeddingServiceState === 'initializing'
      ? 'loading'
      : embeddingServiceState === 'ready'
        ? 'ready'
        : embeddingServiceState === 'error'
          ? 'error'
          : 'idle';
  const embeddingMessage =
    pageState === 'collecting'
      ? 'Collecting data'
      : pageState === 'unsupported'
        ? `Page Not supported${pageError ? ` · ${pageError}` : ''}`
        : embeddingResultState === 'loading'
          ? `In progress • ${Math.round(embeddingProgress ?? 0)}% • ${
              estimatedRemainingMs === null
                ? 'estimating time…'
                : `${formatEstimatedTimeRemaining(estimatedRemainingMs)} remaining`
            }`
          : embeddingResultState === 'ready'
            ? 'Ready'
            : embeddingResultState === 'error'
              ? `Failed · ${embeddingResultError ?? 'Indexing failed.'}`
              : pageState === 'ready' && embeddingServiceState === 'error'
                ? `Not Ready · ${embeddingServiceError ?? 'Indexing service unavailable.'}`
                : pageState === 'idle'
                  ? 'Click Process button to start'
                  : 'Waiting for content';
  const embeddingIndicator: StatusIndicatorState =
    pageState === 'collecting'
      ? 'loading'
      : pageState === 'unsupported'
        ? 'error'
        : embeddingResultState === 'loading'
          ? 'loading'
          : embeddingResultState === 'error'
            ? 'error'
            : embeddingResultState === 'ready'
              ? 'ready'
              : pageState === 'ready' && embeddingServiceState === 'error'
                ? 'error'
                : 'idle';

  return {
    loadArticle,
    clearIndex,
    isProcessing:
      isLoading ||
      embeddingResultState === 'loading' ||
      (markdown !== null &&
        (embeddingServiceState === 'idle' ||
          embeddingServiceState === 'initializing')),
    embeddingServiceMessage,
    embeddingServiceIndicator,
    embeddingMessage,
    embeddingIndicator,
  };
}
