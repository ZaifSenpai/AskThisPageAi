import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';

import {
  clearChatHistory,
  getChatHistoryPage,
  saveChatHistoryPair,
  type ChatHistoryMessage,
  type ChatHistoryPair,
  type CompleteChatHistoryPair,
} from '../../../utils/chatHistoryStore';
import { sendAgentMessage } from '../chatService';

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'An unexpected error occurred.';
}

export function useChatHistory() {
  const [pairs, setPairs] = useState<ChatHistoryPair[]>([]);
  const [pendingUserMessage, setPendingUserMessage] =
    useState<ChatHistoryMessage | null>(null);
  const [isLoadingChatHistory, setIsLoadingChatHistory] = useState(true);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [chatHistoryError, setChatHistoryError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [isSendingMessage, setIsSendingMessage] = useState(false);

  const chatMessageListRef = useRef<HTMLOListElement>(null);
  const previousChatScrollHeight = useRef<number | null>(null);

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
          const response = await sendAgentMessage(message, pairs);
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
    [chatInput, isSendingMessage, pairs],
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

  const handleChatInputChange = useCallback((value: string) => {
    setChatInput(value);
  }, []);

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

  const clearHistory = useCallback(async () => {
    await clearChatHistory();
    setPairs([]);
    setPendingUserMessage(null);
    setHasOlderMessages(false);
    setChatHistoryError(null);
    previousChatScrollHeight.current = null;
  }, []);

  return {
    pairs,
    pendingUserMessage,
    isLoadingChatHistory,
    isLoadingOlderMessages,
    hasOlderMessages,
    chatHistoryError,
    chatInput,
    isSendingMessage,
    chatMessageListRef,
    handleUserInput,
    handleChatInputKeyDown,
    handleChatInputChange,
    handleLoadOlderMessages,
    clearHistory,
  };
}
