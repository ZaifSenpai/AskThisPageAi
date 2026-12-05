import type {
  FormEventHandler,
  KeyboardEventHandler,
  RefObject,
} from 'react';
import { Send } from 'lucide-react';

import type {
  ChatHistoryMessage,
  ChatHistoryPair,
} from '../../../utils/chatHistoryStore';

type ChatMessageRole = 'user' | 'assistant';

interface ChatMessageItemProps {
  message: ChatHistoryMessage;
  role: ChatMessageRole;
}

interface ChatPanelProps {
  pairs: ChatHistoryPair[];
  pendingUserMessage: ChatHistoryMessage | null;
  isLoadingChatHistory: boolean;
  isLoadingOlderMessages: boolean;
  hasOlderMessages: boolean;
  chatHistoryError: string | null;
  chatInput: string;
  isSendingMessage: boolean;
  chatMessageListRef: RefObject<HTMLOListElement | null>;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onInputChange: (value: string) => void;
  onInputKeyDown: KeyboardEventHandler<HTMLInputElement>;
  onLoadOlderMessages: () => void;
  fontSizePixels: number;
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

export function ChatPanel({
  pairs,
  pendingUserMessage,
  isLoadingChatHistory,
  isLoadingOlderMessages,
  hasOlderMessages,
  chatHistoryError,
  chatInput,
  isSendingMessage,
  chatMessageListRef,
  onSubmit,
  onInputChange,
  onInputKeyDown,
  onLoadOlderMessages,
  fontSizePixels,
}: ChatPanelProps) {
  return (
    <section
      className="content-card chat-section"
      aria-labelledby="chat-title"
      style={{ '--chat-font-size': `${fontSizePixels}px` } as React.CSSProperties}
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
              onClick={onLoadOlderMessages}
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
        onSubmit={onSubmit}
      >
        <label className="visually-hidden" htmlFor="chat-input">
          Message
        </label>
        <input
          id="chat-input"
          name="message"
          onChange={(event) => onInputChange(event.currentTarget.value)}
          onKeyDown={onInputKeyDown}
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
  );
}
