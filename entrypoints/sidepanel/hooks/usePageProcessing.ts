import { toast } from 'sonner';
import { useCallback, useEffect, useRef, useState } from 'react';

import { isArticleResponse } from '../../../utils/article-messaging';
import { useActivePageIndex } from './useActivePageIndex';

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
  const activePage = useActivePageIndex();
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [processingLocation, setProcessingLocation] = useState<{
    tabId: number;
    pageUrl: string | null;
  } | null>(null);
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
  const embeddingRequestId = useRef<string | null>(null);

  const resetPageIndexStatus = useCallback(() => {
    latestRequest.current += 1;
    lastEmbeddingRequestKey.current = null;
    embeddingStartedAt.current = null;
    embeddingRequestId.current = null;
    setMarkdown(null);
    setPageUrl(null);
    setProcessingLocation(null);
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
    setProcessingLocation(null);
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
      if (!isMounted.current || requestId !== latestRequest.current) return;
      setProcessingLocation({
        tabId: tab.id,
        pageUrl: activePage.tabId === tab.id ? activePage.pageUrl : null,
      });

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
        setProcessingLocation({ tabId: tab.id, pageUrl: response.pageUrl });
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
  }, [
    activePage.pageUrl,
    activePage.tabId,
    embeddingServiceState,
    initEmbeddingService,
  ]);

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
    const requestId = crypto.randomUUID();
    embeddingRequestId.current = requestId;

    let isCurrentRequest = true;

    async function requestEmbedding() {
      try {
        const response: unknown = await browser.runtime.sendMessage({
          target: 'background',
          type: 'embed',
          text: markdown,
          pageUrl,
          requestId,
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
      if (embeddingRequestId.current === requestId) {
        embeddingRequestId.current = null;
      }
    };
  }, [embeddingServiceState, markdown, pageUrl]);

  useEffect(() => {
    if (pageState === 'unsupported') {
      toast.error(pageError ?? 'This page cannot be read by the extension.', {
        id: 'index-page-error',
      });
    }
  }, [pageState, pageError]);

  useEffect(() => {
    if (embeddingResultState === 'error') {
      toast.error(embeddingResultError ?? 'Indexing failed.', {
        id: 'index-embedding-error',
      });
    }
  }, [embeddingResultState, embeddingResultError]);

  useEffect(() => {
    const isCollecting = pageState === 'collecting';
    if (!isCollecting && embeddingResultState !== 'loading') {
      toast.dismiss('index-progress');
      return;
    }

    const message = isCollecting
      ? 'Collecting page content…'
      : `Indexing page • ${Math.round(embeddingProgress ?? 0)}% • ${
          estimatedRemainingMs === null
            ? 'estimating time…'
            : `${formatEstimatedTimeRemaining(estimatedRemainingMs)} remaining`
        }`;
    toast.loading(message, { id: 'index-progress', duration: Infinity });
  }, [pageState, embeddingResultState, embeddingProgress, estimatedRemainingMs]);

  useEffect(() => {
    if (embeddingResultState === 'ready') {
      toast.success('Page indexed successfully.', {
        id: 'index-success',
      });
    }
  }, [embeddingResultState]);

  useEffect(() => {
    if (embeddingServiceState === 'error') {
      toast.error(embeddingServiceError ?? 'Indexing service unavailable.', {
        id: 'index-service-error',
      });
    }
  }, [embeddingServiceState, embeddingServiceError]);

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
          if (!embeddingRequestId.current || message.requestId !== embeddingRequestId.current) break;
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
          if (!embeddingRequestId.current || message.requestId !== embeddingRequestId.current) break;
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

  const showingProcessingPage =
    processingLocation !== null &&
    processingLocation.tabId === activePage.tabId &&
    (processingLocation.pageUrl === null ||
      processingLocation.pageUrl === activePage.pageUrl);
  const waitingForService =
    showingProcessingPage &&
    pageState === 'ready' &&
    (embeddingServiceState === 'idle' || embeddingServiceState === 'initializing');
  const pageIndexMessage =
    activePage.status === 'checking'
      ? 'Checking page index…'
      : activePage.status === 'indexed'
        ? 'Indexed · Click the index button to re-index'
        : activePage.status === 'not-indexed'
          ? 'Not indexed · Click the index button to start'
          : activePage.status === 'unavailable'
            ? 'Page unavailable · Open or refresh a webpage'
            : `Could not check index · ${activePage.error ?? 'Unknown error'}`;
  const embeddingMessage =
    showingProcessingPage && pageState === 'collecting'
      ? 'Collecting data'
      : showingProcessingPage && pageState === 'unsupported'
        ? `Page Not supported${pageError ? ` · ${pageError}` : ''}`
        : showingProcessingPage && embeddingResultState === 'loading'
          ? `In progress • ${Math.round(embeddingProgress ?? 0)}% • ${
              estimatedRemainingMs === null
                ? 'estimating time…'
                : `${formatEstimatedTimeRemaining(estimatedRemainingMs)} remaining`
            }`
          : showingProcessingPage && embeddingResultState === 'error'
            ? `Failed · ${embeddingResultError ?? 'Indexing failed.'}`
            : showingProcessingPage && pageState === 'ready' && embeddingServiceState === 'error'
                ? `Not Ready · ${embeddingServiceError ?? 'Indexing service unavailable.'}`
                : waitingForService
                  ? 'Waiting for indexing service…'
                  : pageIndexMessage;

  return {
    loadArticle,
    clearIndex,
    isProcessing:
      isLoading ||
      embeddingResultState === 'loading' ||
      (markdown !== null &&
        (embeddingServiceState === 'idle' ||
          embeddingServiceState === 'initializing')),
    embeddingMessage,
    isServiceReady: embeddingServiceState === 'ready',
    isIndexed: activePage.status === 'indexed',
    isNotIndexed: activePage.status === 'not-indexed',
  };
}
