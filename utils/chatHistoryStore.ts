export interface ChatHistoryMessage {
  content: string;
  timestamp: Date;
  isError?: boolean;
  model?: string;
}

export interface ChatHistoryPair {
  id: string;
  createdAt: Date;
  userMessage: ChatHistoryMessage;
  assistantMessage: ChatHistoryMessage | null;
}

export type CompleteChatHistoryPair = Omit<
  ChatHistoryPair,
  'assistantMessage'
> & {
  assistantMessage: ChatHistoryMessage;
};

export interface ChatHistoryCursor {
  id: string;
  createdAt: Date;
}

export interface ChatHistoryPage {
  pairs: ChatHistoryPair[];
  hasMore: boolean;
}

interface StoredConversationMessage {
  content: string;
  timestamp: string;
  model?: string;
  isError?: boolean;
}

interface StoredChatHistoryPair {
  id: string;
  createdAt: string;
  userMessage: StoredConversationMessage;
  assistantMessage: StoredConversationMessage | null;
}

interface StoredLegacyChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

const DATABASE_NAME = 'ask-this-page-ai-chat';
const DATABASE_VERSION = 2;
const PAIR_STORE_NAME = 'conversation_pairs';
const PAIR_INDEX_NAME = 'created_at_id';
const LEGACY_STORE_NAME = 'messages';
const LEGACY_INDEX_NAME = 'timestamp_id';
const PAGE_SIZE = 12;

let databasePromise: Promise<IDBDatabase> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStoredConversationMessage(
  value: unknown,
): value is StoredConversationMessage {
  return (
    isRecord(value) &&
    typeof value.content === 'string' &&
    typeof value.timestamp === 'string' &&
    Number.isFinite(Date.parse(value.timestamp)) &&
    (!('model' in value) ||
      typeof value.model === 'string' ||
      value.model === undefined) &&
    (!('isError' in value) || typeof value.isError === 'boolean')
  );
}

function isStoredLegacyChatMessage(
  value: unknown,
): value is StoredLegacyChatMessage {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    (value.role === 'user' || value.role === 'assistant') &&
    typeof value.content === 'string' &&
    typeof value.timestamp === 'string' &&
    Number.isFinite(Date.parse(value.timestamp))
  );
}

function isStoredChatHistoryPair(
  value: unknown,
): value is StoredChatHistoryPair {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    isStoredConversationMessage(value.userMessage) &&
    (value.assistantMessage === null ||
      isStoredConversationMessage(value.assistantMessage))
  );
}

function toStoredMessage(message: ChatHistoryMessage): StoredConversationMessage {
  return {
    content: message.content,
    timestamp: message.timestamp.toISOString(),
    ...(message.model === undefined ? {} : { model: message.model }),
    ...(message.isError === undefined ? {} : { isError: message.isError }),
  };
}

function toStoredPair(pair: ChatHistoryPair): StoredChatHistoryPair {
  return {
    id: pair.id,
    createdAt: pair.createdAt.toISOString(),
    userMessage: toStoredMessage(pair.userMessage),
    assistantMessage: pair.assistantMessage
      ? toStoredMessage(pair.assistantMessage)
      : null,
  };
}

function toChatHistoryPair(pair: StoredChatHistoryPair): ChatHistoryPair {
  return {
    id: pair.id,
    createdAt: new Date(pair.createdAt),
    userMessage: {
      content: pair.userMessage.content,
      timestamp: new Date(pair.userMessage.timestamp),
      ...(pair.userMessage.model === undefined
        ? {}
        : { model: pair.userMessage.model }),
      ...(pair.userMessage.isError === undefined
        ? {}
        : { isError: pair.userMessage.isError }),
    },
    assistantMessage: pair.assistantMessage
      ? {
          content: pair.assistantMessage.content,
          timestamp: new Date(pair.assistantMessage.timestamp),
          ...(pair.assistantMessage.model === undefined
            ? {}
            : { model: pair.assistantMessage.model }),
          ...(pair.assistantMessage.isError === undefined
            ? {}
            : { isError: pair.assistantMessage.isError }),
        }
      : null,
  };
}

function makeLegacyPair(
  userMessage: StoredLegacyChatMessage,
  assistantMessage: StoredLegacyChatMessage | null,
): StoredChatHistoryPair {
  return {
    id: userMessage.id,
    createdAt: userMessage.timestamp,
    userMessage: {
      content: userMessage.content,
      timestamp: userMessage.timestamp,
    },
    assistantMessage: assistantMessage
      ? {
          content: assistantMessage.content,
          timestamp: assistantMessage.timestamp,
          isError:
            assistantMessage.content.startsWith('Error:') ||
            assistantMessage.content ===
              'An unknown error occurred while sending the message.',
        }
      : null,
  };
}

function migrateLegacyMessages(
  database: IDBDatabase,
  transaction: IDBTransaction,
  pairStore: IDBObjectStore,
): void {
  if (!database.objectStoreNames.contains(LEGACY_STORE_NAME)) return;

  const legacyStore = transaction.objectStore(LEGACY_STORE_NAME);
  if (!legacyStore.indexNames.contains(LEGACY_INDEX_NAME)) {
    transaction.abort();
    return;
  }

  let pendingUserMessage: StoredLegacyChatMessage | null = null;
  const cursorRequest = legacyStore
    .index(LEGACY_INDEX_NAME)
    .openCursor(undefined, 'next');

  cursorRequest.onerror = () => transaction.abort();
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) {
      if (pendingUserMessage) {
        pairStore.add(makeLegacyPair(pendingUserMessage, null));
      }
      legacyStore.clear();
      return;
    }

    const value: unknown = cursor.value;
    if (!isStoredLegacyChatMessage(value)) {
      transaction.abort();
      return;
    }

    if (value.role === 'user') {
      if (pendingUserMessage) {
        pairStore.add(makeLegacyPair(pendingUserMessage, null));
      }
      pendingUserMessage = value;
    } else if (pendingUserMessage) {
      pairStore.add(makeLegacyPair(pendingUserMessage, value));
      pendingUserMessage = null;
    }

    // Orphan assistant records are ignored so every migrated conversation starts with its user.
    cursor.continue();
  };
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  if (!globalThis.indexedDB) {
    throw new Error('IndexedDB is not available in this browser.');
  }

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = (event) => {
      const database = request.result;
      const transaction = request.transaction;
      if (!transaction) {
        reject(new Error('Could not start the chat history migration.'));
        return;
      }

      const pairStore = database.createObjectStore(PAIR_STORE_NAME, {
        keyPath: 'id',
      });
      pairStore.createIndex(PAIR_INDEX_NAME, ['createdAt', 'id']);

      if (event.oldVersion < 2) {
        migrateLegacyMessages(database, transaction, pairStore);
      }
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        if (databasePromise === opening) databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('Could not open chat history.'));
    };
  });

  databasePromise = opening;
  void opening.catch(() => {
    if (databasePromise === opening) databasePromise = null;
  });
  return opening;
}

function transactionError(transaction: IDBTransaction): Error {
  return transaction.error ?? new Error('Chat history transaction failed.');
}

export async function saveChatHistoryPair(
  pair: CompleteChatHistoryPair,
): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(PAIR_STORE_NAME, 'readwrite');
  const completion = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transactionError(transaction));
    transaction.onabort = () => reject(transactionError(transaction));
  });

  transaction.objectStore(PAIR_STORE_NAME).add(toStoredPair(pair));
  await completion;
}

export async function clearChatHistory(): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(PAIR_STORE_NAME, 'readwrite');
  const completion = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transactionError(transaction));
    transaction.onabort = () => reject(transactionError(transaction));
  });

  transaction.objectStore(PAIR_STORE_NAME).clear();
  await completion;
}

export async function getChatHistoryPage(
  before?: ChatHistoryCursor,
): Promise<ChatHistoryPage> {
  const database = await openDatabase();
  const transaction = database.transaction(PAIR_STORE_NAME, 'readonly');
  const pairs: StoredChatHistoryPair[] = [];
  let hasMore = false;
  const range = before
    ? IDBKeyRange.upperBound([before.createdAt.toISOString(), before.id], true)
    : undefined;

  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve({
        pairs: pairs.reverse().map(toChatHistoryPair),
        hasMore,
      });
    };
    transaction.onerror = () => reject(transactionError(transaction));
    transaction.onabort = () => reject(transactionError(transaction));

    const request = transaction
      .objectStore(PAIR_STORE_NAME)
      .index(PAIR_INDEX_NAME)
      .openCursor(range, 'prev');

    request.onerror = () => {
      reject(request.error ?? new Error('Could not read chat history.'));
    };
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (pairs.length === PAGE_SIZE) {
        hasMore = true;
        return;
      }

      const value: unknown = cursor.value;
      if (!isStoredChatHistoryPair(value)) {
        reject(new Error('Saved chat history contains an invalid pair.'));
        transaction.abort();
        return;
      }

      pairs.push(value);
      cursor.continue();
    };
  });
}
