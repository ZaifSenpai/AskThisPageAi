import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Check, Send, Settings, X } from 'lucide-react';

import { isArticleResponse } from '../../utils/article-messaging';
import {
  clearChatHistory,
  getChatHistoryPage,
  saveChatHistoryPair,
  type CompleteChatHistoryPair,
  type ChatHistoryMessage,
  type ChatHistoryPair,
} from '../../utils/chatHistoryStore';
import { sendAgentMessage } from './chatService';

type EmbeddingServiceState = 'idle' | 'initializing' | 'ready' | 'error';
type EmbeddingResultState = 'idle' | 'loading' | 'ready' | 'error';
type PageState = 'idle' | 'collecting' | 'ready' | 'unsupported';
type StatusIndicatorState = 'idle' | 'loading' | 'ready' | 'error';
type ChatMessageRole = 'user' | 'assistant';

interface ChatMessageItemProps {
  message: ChatHistoryMessage;
  role: ChatMessageRole;
}

interface StatusRowProps {
  label: string;
  message: string;
  state: StatusIndicatorState;
}

const DEFAULT_MODEL = 'gemini-3.1-flash-lite';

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

function formatChatTimestamp(timestamp: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(timestamp);
}

function ChatMessageItem({ message, role }: ChatMessageItemProps) {
  const errorClass =
    role === 'assistant' && message.isError
      ? ' chat-message-assistant-error'
      : '';

  return (
    <div className={`chat-message chat-message-${role}${errorClass}`}>
      <p className="chat-message-content">{message.content}</p>
      <div className="chat-message-meta">
        <span>{role === 'user' ? 'You' : message.model || 'Gemini'}</span>•
        <time dateTime={message.timestamp.toISOString()}>
          {formatChatTimestamp(message.timestamp)}
        </time>
      </div>
    </div>
  );
}

function App() {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isLoadingSettings, setIsLoadingSettings] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(
    null,
  );
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(
    null,
  );
  const [isClearHistoryDialogOpen, setIsClearHistoryDialogOpen] =
    useState(false);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [clearHistoryError, setClearHistoryError] = useState<string | null>(
    null,
  );
  const [settingsDraft, setSettingsDraft] = useState({
    geminiApiKey: '',
    geminiModel: '',
  });
  const [pairs, setPairs] = useState<ChatHistoryPair[]>([]);
  const [pendingUserMessage, setPendingUserMessage] =
    useState<ChatHistoryMessage | null>(null);
  const [isLoadingChatHistory, setIsLoadingChatHistory] = useState(true);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [chatHistoryError, setChatHistoryError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [isSendingMessage, setIsSendingMessage] = useState(false);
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
  const settingsDialogRef = useRef<HTMLDialogElement>(null);
  const clearHistoryDialogRef = useRef<HTMLDialogElement>(null);
  const geminiApiKeyInputRef = useRef<HTMLInputElement>(null);
  const chatMessageListRef = useRef<HTMLOListElement>(null);
  const previousChatScrollHeight = useRef<number | null>(null);
  const latestRequest = useRef(0);
  const lastEmbeddingRequestKey = useRef<string | null>(null);
  const embeddingStartedAt = useRef<number | null>(null);
  const shouldFocusGeminiApiKeyRef = useRef(false);

  const handleUserInput = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const message = chatInput.trim();
      if (!message || isSendingMessage) return;

      setChatHistoryError(null);
      setIsSendingMessage(true);
      const userMessage: ChatHistoryMessage = {
        content: message,
        timestamp: new Date(),
      };
      setPendingUserMessage(userMessage);
      setChatInput('');

      try {
        let assistantMessage: ChatHistoryMessage;
        try {
          const response = await sendAgentMessage(message);
          const text = response.message || response.error || '';
          assistantMessage = {
            content: text,
            timestamp: new Date(),
            isError: Boolean(response.error),
            model: response.model,
          };
        } catch (error) {
          console.error('Failed to get an AI agent response:', error);
          assistantMessage = {
            content: `Error: ${getErrorMessage(error)}`,
            timestamp: new Date(),
            isError: true,
          };
        }

        const pair: CompleteChatHistoryPair = {
          id: crypto.randomUUID(),
          createdAt: userMessage.timestamp,
          userMessage,
          assistantMessage,
        };
        setPairs((currentPairs) => [...currentPairs, pair]);
        setPendingUserMessage(null);

        try {
          await saveChatHistoryPair(pair);
        } catch (error) {
          console.error('Failed to save the chat exchange:', error);
          setChatHistoryError(
            'The exchange is visible but could not be saved to chat history.',
          );
        }
      } finally {
        setIsSendingMessage(false);
      }
    },
    [chatInput, isSendingMessage],
  );

  const handleChatInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'ArrowUp' || event.currentTarget.value.trim()) return;

      const lastPair = pairs[pairs.length - 1];
      const lastUserMessage = lastPair?.userMessage.content;
      if (!lastUserMessage) return;

      event.preventDefault();
      setChatInput(lastUserMessage);
    },
    [pairs],
  );

  useEffect(() => {
    let cancelled = false;

    async function loadChatHistory() {
      try {
        const page = await getChatHistoryPage();
        if (cancelled) return;
        setPairs(page.pairs);
        setHasOlderMessages(page.hasMore);
      } catch (error) {
        if (cancelled) return;
        console.error('Failed to load chat history:', error);
        setChatHistoryError('Saved chat history could not be loaded.');
      } finally {
        if (!cancelled) setIsLoadingChatHistory(false);
      }
    }

    void loadChatHistory();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLoadOlderMessages = useCallback(async () => {
    const oldestPair = pairs[0];
    if (!oldestPair || isLoadingOlderMessages || !hasOlderMessages) return;

    setIsLoadingOlderMessages(true);
    setChatHistoryError(null);
    try {
      const page = await getChatHistoryPage(oldestPair);
      if (page.pairs.length > 0 && chatMessageListRef.current) {
        previousChatScrollHeight.current =
          chatMessageListRef.current.scrollHeight;
      }
      setPairs((currentPairs) => [...page.pairs, ...currentPairs]);
      setHasOlderMessages(page.hasMore);
    } catch (error) {
      console.error('Failed to load older chat messages:', error);
      setChatHistoryError('Earlier chat messages could not be loaded.');
    } finally {
      setIsLoadingOlderMessages(false);
    }
  }, [hasOlderMessages, isLoadingOlderMessages, pairs]);

  useLayoutEffect(() => {
    const messageList = chatMessageListRef.current;
    if (!messageList) return;

    const previousHeight = previousChatScrollHeight.current;
    if (previousHeight !== null) {
      messageList.scrollTop += messageList.scrollHeight - previousHeight;
      previousChatScrollHeight.current = null;
      return;
    }

    messageList.scrollTop = messageList.scrollHeight;
  }, [pairs, pendingUserMessage]);

  useEffect(() => {
    if (!isSettingsOpen) return;

    const dialog = settingsDialogRef.current;
    if (!dialog) return;

    dialog.setAttribute('closedby', isSavingSettings ? 'none' : 'any');
    if (!dialog.open) dialog.showModal();
    if (!isLoadingSettings && shouldFocusGeminiApiKeyRef.current) {
      shouldFocusGeminiApiKeyRef.current = false;
      if (!settingsLoadError) geminiApiKeyInputRef.current?.focus();
    }
  }, [isLoadingSettings, isSavingSettings, isSettingsOpen, settingsLoadError]);

  useEffect(() => {
    if (!isClearHistoryDialogOpen) return;

    const dialog = clearHistoryDialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, [isClearHistoryDialogOpen]);

  const openSettings = async () => {
    shouldFocusGeminiApiKeyRef.current = true;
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
  };

  const closeSettings = () => {
    if (isSavingSettings) return;

    setSettingsLoadError(null);
    setSettingsSaveError(null);

    const dialog = settingsDialogRef.current;
    if (dialog?.open) {
      dialog.close();
    } else {
      setIsSettingsOpen(false);
    }
  };

  const openClearHistoryDialog = () => {
    setClearHistoryError(null);
    setIsClearHistoryDialogOpen(true);
  };

  const closeClearHistoryDialog = () => {
    if (isClearingHistory) return;

    setClearHistoryError(null);
    setIsClearHistoryDialogOpen(false);
    clearHistoryDialogRef.current?.close();
  };

  const confirmClearHistory = async () => {
    if (
      isClearingHistory ||
      isLoadingChatHistory ||
      isLoadingOlderMessages ||
      isSendingMessage
    ) {
      return;
    }

    setIsClearingHistory(true);
    setClearHistoryError(null);
    try {
      await clearChatHistory();
      setPairs([]);
      setPendingUserMessage(null);
      setHasOlderMessages(false);
      setChatHistoryError(null);
      setIsClearHistoryDialogOpen(false);
      clearHistoryDialogRef.current?.close();
    } catch (error) {
      console.error('Failed to clear chat history:', error);
      setClearHistoryError(
        `Could not clear chat history. ${getErrorMessage(error)}`,
      );
    } finally {
      setIsClearingHistory(false);
    }
  };

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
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
      settingsDialogRef.current?.close();
    } catch (error) {
      console.error('Failed to save settings:', error);
      setSettingsSaveError(
        `Could not save settings. ${getErrorMessage(error)}`,
      );
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    const dialog = event.currentTarget;
    if (
      isSavingSettings ||
      'closedBy' in HTMLDialogElement.prototype ||
      event.target !== dialog
    ) {
      return;
    }

    const bounds = dialog.getBoundingClientRect();
    const clickedInside =
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom;

    if (!clickedInside) closeSettings();
  };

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
    setEmbeddingResultState('loading');
    setEmbeddingProgress(0);
    setEstimatedRemainingMs(null);
    embeddingStartedAt.current = performance.now();
    setEmbeddingResultError(null);

    let isCurrentRequest = true;

    async function requestEmbedding() {
      try {
        const response: unknown = await browser.runtime.sendMessage({
          target: 'offscreen',
          type: 'embed',
          text: markdown,
          pageUrl,
        });

        if (isCurrentRequest && isRecord(response) && response.ok === false) {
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
        case 'error': {
          const errorMessage =
            typeof message.error === 'string'
              ? message.error
              : 'The embedding service could not be initialized.';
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
  }, []);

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
  const pageMessage =
    pageState === 'collecting'
      ? 'Collecting data'
      : pageState === 'ready'
        ? 'Data collected'
        : pageState === 'unsupported'
          ? `Page Not supported${pageError ? ` · ${pageError}` : ''}`
          : 'Click Process button to start';
  const pageIndicator: StatusIndicatorState =
    pageState === 'collecting'
      ? 'loading'
      : pageState === 'ready'
        ? 'ready'
        : pageState === 'unsupported'
          ? 'error'
          : 'idle';
  const embeddingMessage =
    embeddingResultState === 'loading'
      ? `In progress • ${Math.round(embeddingProgress ?? 0)}% • ${
          estimatedRemainingMs === null
            ? 'estimating time…'
            : `${formatEstimatedTimeRemaining(estimatedRemainingMs)} remaining`
        }`
      : embeddingResultState === 'ready'
        ? 'Ready'
        : embeddingResultState === 'error'
          ? `Failed · ${embeddingResultError ?? 'Embedding failed.'}`
          : pageState === 'ready' && embeddingServiceState === 'error'
            ? `Not Ready · ${embeddingServiceError ?? 'Embedding service unavailable.'}`
            : 'Waiting for content';
  const embeddingIndicator: StatusIndicatorState =
    embeddingResultState === 'loading'
      ? 'loading'
      : embeddingResultState === 'ready'
        ? 'ready'
        : embeddingResultState === 'error'
          ? 'error'
          : 'idle';

  return (
    <main className="reader">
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
          aria-expanded={isSettingsOpen}
          onClick={() => void openSettings()}
        >
          <Settings aria-hidden="true" />
        </button>
      </header>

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
        onClick={() => void loadArticle()}
        disabled={isLoading || embeddingResultState === 'loading'}
      >
        {isLoading || embeddingResultState === 'loading'
          ? 'Processing…'
          : 'Process'}
      </button>

      <section
        className="content-card chat-section"
        aria-labelledby="chat-title"
      >
        <div className="card-heading chat-heading">
          <div>
            <h2 id="chat-title">AI chat</h2>
            <p>Ask a question about this page.</p>
          </div>
        </div>

        <ol
          ref={chatMessageListRef}
          className="chat-message-list"
          aria-label="Conversation"
          aria-live="polite"
          aria-busy={
            isLoadingChatHistory || isLoadingOlderMessages || isSendingMessage
          }
          role="list"
        >
          {hasOlderMessages && (
            <li className="chat-history-pagination">
              <button
                type="button"
                onClick={() => void handleLoadOlderMessages()}
                disabled={isLoadingOlderMessages || isSendingMessage}
              >
                {isLoadingOlderMessages
                  ? 'Loading earlier messages…'
                  : 'Load earlier messages'}
              </button>
            </li>
          )}

          {isLoadingChatHistory ? (
            <li className="chat-history-loading" role="status">
              Loading saved conversation…
            </li>
          ) : pairs.length === 0 && !pendingUserMessage ? (
            <li className="chat-empty-state">
              Your conversation will appear here.
            </li>
          ) : (
            <>
              {pairs.map((pair) => (
                <li className="chat-pair" key={pair.id}>
                  <ChatMessageItem message={pair.userMessage} role="user" />
                  {pair.assistantMessage && (
                    <ChatMessageItem
                      message={pair.assistantMessage}
                      role="assistant"
                    />
                  )}
                </li>
              ))}
              {pendingUserMessage && (
                <li className="chat-pair" key="pending-user-message">
                  <ChatMessageItem message={pendingUserMessage} role="user" />
                </li>
              )}
            </>
          )}
        </ol>

        {isSendingMessage && (
          <p className="chat-thinking-indicator" role="status">
            <progress
              className="embedding-spinner"
              aria-label="AI agent is responding"
            />
            <span>AI is thinking…</span>
          </p>
        )}

        {chatHistoryError && (
          <p className="chat-history-error" role="alert">
            {chatHistoryError}
          </p>
        )}

        <form
          className="chat-composer"
          aria-label="Send a message"
          onSubmit={(event) => void handleUserInput(event)}
        >
          <label className="visually-hidden" htmlFor="chat-input">
            Message
          </label>
          <input
            id="chat-input"
            name="message"
            onChange={(event) => setChatInput(event.currentTarget.value)}
            onKeyDown={handleChatInputKeyDown}
            placeholder="Type a message…"
            type="text"
            value={chatInput}
            disabled={
              isLoadingChatHistory || isLoadingOlderMessages || isSendingMessage
            }
          />
          <button
            className="chat-send-button"
            type="submit"
            aria-label={isSendingMessage ? 'Sending message' : 'Send message'}
            disabled={
              isLoadingChatHistory ||
              isLoadingOlderMessages ||
              isSendingMessage ||
              !chatInput.trim()
            }
          >
            <Send aria-hidden="true" size={18} />
          </button>
        </form>
      </section>

      {isSettingsOpen && (
        <dialog
          ref={settingsDialogRef}
          className="settings-dialog"
          aria-labelledby="settings-dialog-title"
          aria-busy={isLoadingSettings || isSavingSettings}
          onClick={handleDialogClick}
          onClose={() => setIsSettingsOpen(false)}
          onCancel={(event) => {
            if (isSavingSettings) event.preventDefault();
          }}
        >
          <header className="settings-dialog-header">
            <p className="eyebrow">CONFIGURATION</p>
            <h1 id="settings-dialog-title">Settings</h1>
          </header>

          <form
            className="settings-form"
            aria-labelledby="settings-dialog-title"
            onSubmit={(event) => void saveSettings(event)}
          >
            <div className="settings-field">
              <label htmlFor="gemini-api-key">Gemini API key</label>
              <input
                ref={geminiApiKeyInputRef}
                autoComplete="new-password"
                autoFocus
                disabled={
                  isLoadingSettings ||
                  isSavingSettings ||
                  settingsLoadError !== null
                }
                id="gemini-api-key"
                name="geminiApiKey"
                autoCapitalize="none"
                onChange={(event) => {
                  const geminiApiKey = event.currentTarget.value;
                  setSettingsDraft((current) => ({
                    ...current,
                    geminiApiKey,
                  }));
                }}
                spellCheck={false}
                type="password"
                value={settingsDraft.geminiApiKey}
              />
              <p className="settings-api-link">
                Get you Gemini API key from{' '}
                <a
                  href="https://aistudio.google.com/api-keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  tabIndex={-1}
                >
                  Google AI Studio
                </a>
                .
              </p>
            </div>

            <div className="settings-field">
              <label htmlFor="gemini-model">Model</label>
              <input
                autoComplete="off"
                disabled={
                  isLoadingSettings ||
                  isSavingSettings ||
                  settingsLoadError !== null
                }
                id="gemini-model"
                name="geminiModel"
                autoCapitalize="none"
                onChange={(event) => {
                  const geminiModel = event.currentTarget.value;
                  setSettingsDraft((current) => ({
                    ...current,
                    geminiModel,
                  }));
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Tab' && !event.currentTarget.value) {
                    event.preventDefault();
                    setSettingsDraft((current) => ({
                      ...current,
                      geminiModel: DEFAULT_MODEL,
                    }));
                  }
                }}
                placeholder={DEFAULT_MODEL}
                spellCheck={false}
                type="text"
                value={settingsDraft.geminiModel}
              />
            </div>

            <p className="settings-storage-note">
              Settings are stored locally in this browser and are not encrypted
              or synced.
            </p>

            {isLoadingSettings && (
              <p className="settings-message" role="status">
                Loading saved settings…
              </p>
            )}
            {settingsLoadError && (
              <p
                className="settings-message settings-message-error"
                role="alert"
              >
                {settingsLoadError}
              </p>
            )}
            {settingsSaveError && (
              <p
                className="settings-message settings-message-error"
                role="alert"
              >
                {settingsSaveError}
              </p>
            )}

            <div className="settings-actions">
              <button
                className="settings-button settings-button-danger settings-clear-history-button"
                disabled={
                  isLoadingChatHistory ||
                  isLoadingOlderMessages ||
                  isSendingMessage ||
                  isClearingHistory
                }
                type="button"
                aria-haspopup="dialog"
                aria-expanded={isClearHistoryDialogOpen}
                onClick={openClearHistoryDialog}
              >
                Clear Chat History
              </button>
              <button
                className="settings-button settings-button-secondary"
                disabled={isSavingSettings}
                onClick={closeSettings}
                type="button"
              >
                Cancel
              </button>
              <button
                className="settings-button settings-button-primary"
                disabled={
                  isLoadingSettings ||
                  isSavingSettings ||
                  settingsLoadError !== null
                }
                type="submit"
              >
                {isSavingSettings ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </dialog>
      )}

      {isClearHistoryDialogOpen && (
        <dialog
          ref={clearHistoryDialogRef}
          className="settings-dialog"
          aria-labelledby="clear-history-dialog-title"
          aria-describedby="clear-history-dialog-description"
          aria-busy={isClearingHistory}
          onClose={() => {
            setIsClearHistoryDialogOpen(false);
            setClearHistoryError(null);
          }}
          onCancel={(event) => {
            if (isClearingHistory) event.preventDefault();
          }}
        >
          <header className="settings-dialog-header">
            <h1 id="clear-history-dialog-title">Clear chat history?</h1>
          </header>
          <p
            id="clear-history-dialog-description"
            className="settings-storage-note"
          >
            This will permanently delete all saved chat history.
          </p>
          {clearHistoryError && (
            <p className="settings-message settings-message-error" role="alert">
              {clearHistoryError}
            </p>
          )}
          <div className="settings-actions">
            <button
              className="settings-button settings-button-secondary"
              disabled={isClearingHistory}
              onClick={closeClearHistoryDialog}
              type="button"
              autoFocus
            >
              Cancel
            </button>
            <button
              className="settings-button settings-button-danger"
              disabled={isClearingHistory}
              onClick={() => void confirmClearHistory()}
              type="button"
            >
              {isClearingHistory ? 'Clearing…' : 'Clear'}
            </button>
          </div>
        </dialog>
      )}
    </main>
  );
}

export default App;
