import {
  clearVectorDB,
  isPageIndexed,
  saveEmbeddingsToDB,
  searchVectorDB,
  type VectorInputRecord,
  type VectorSearchResult,
} from '../utils/vectorStore';

const EMBEDDING_BATCH_SIZE = 8;
const MAX_CHUNK_CHARACTERS = 1000;
const CHUNK_OVERLAP_CHARACTERS = 100;

interface MarkdownHeading {
  level: number;
  text: string;
}

function splitLongBlock(block: string, maxCharacters: number): string[] {
  const parts: string[] = [];
  let remaining = block;

  while (remaining.length > maxCharacters) {
    const sentenceBoundary = Math.max(
      remaining.lastIndexOf('. ', maxCharacters),
      remaining.lastIndexOf('? ', maxCharacters),
      remaining.lastIndexOf('! ', maxCharacters),
    );
    const wordBoundary = Math.max(
      remaining.lastIndexOf(' ', maxCharacters),
      remaining.lastIndexOf('\n', maxCharacters),
    );
    const boundary =
      sentenceBoundary > maxCharacters / 2
        ? sentenceBoundary + 1
        : wordBoundary;
    const splitAt = boundary > 0 ? boundary : maxCharacters;

    parts.push(remaining.slice(0, splitAt).trim());
    const overlapLength = Math.min(
      CHUNK_OVERLAP_CHARACTERS,
      Math.floor(maxCharacters / 10),
      splitAt - 1,
    );
    const overlapStart = splitAt - overlapLength;
    remaining = remaining.slice(overlapStart).trim();
  }

  if (remaining) parts.push(remaining);
  return parts;
}

function prepareWebpageChunks(rawMarkdown: string): string[] {
  const blocks = rawMarkdown
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  const headings: MarkdownHeading[] = [];
  let currentChunk = '';

  function getHeadingContext(): string {
    const headingTexts = headings.map((heading) => heading.text);
    const context = headingTexts.join(' > ');
    if (context.length <= 300) return context;
    if (headingTexts.length < 2) return `${context.slice(0, 297)}...`;

    const firstHeading = headingTexts[0];
    const lastHeading = headingTexts[headingTexts.length - 1];
    if (!firstHeading || !lastHeading) return `${context.slice(0, 297)}...`;

    return `${firstHeading.slice(0, 120)} > … > ${lastHeading.slice(-120)}`.slice(
      0,
      300,
    );
  }

  function flushChunk(): void {
    const content = currentChunk.trim();
    if (!content) return;

    const headingContext = getHeadingContext();
    chunks.push(headingContext ? `${headingContext}\n\n${content}` : content);
    currentChunk = '';
  }

  for (const block of blocks) {
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(block);
    if (headingMatch) {
      flushChunk();
      const level = headingMatch[1]?.length ?? 0;
      const text = headingMatch[2]?.trim();
      if (level > 0 && text) {
        while (headings.length > 0) {
          const previousHeading = headings[headings.length - 1];
          if (!previousHeading || previousHeading.level < level) break;
          headings.pop();
        }
        headings.push({ level, text });
      }
      continue;
    }

    const headingContext = getHeadingContext();
    const maxContentCharacters = Math.max(
      100,
      MAX_CHUNK_CHARACTERS - headingContext.length - (headingContext ? 2 : 0),
    );

    for (const part of splitLongBlock(block, maxContentCharacters)) {
      const combined = currentChunk ? `${currentChunk}\n\n${part}` : part;
      if (combined.length <= maxContentCharacters) {
        currentChunk = combined;
      } else {
        flushChunk();
        currentChunk = part;
      }
    }
  }

  flushChunk();
  return chunks;
}

export default defineUnlistedScript(() => {
  // Inference runs in a worker so it never blocks this page's main thread,
  // which shares a process with the side panel.
  const wasmPaths = new URL('wasm/', browser.runtime.getURL('/')).href;
  let worker: Worker | null = null;
  let nextRequestId = 0;
  const pending = new Map<
    number,
    {
      resolve: (value: Record<string, unknown>) => void;
      reject: (error: Error) => void;
    }
  >();

  function failPending(error: Error) {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  function getWorker(): Worker {
    if (worker) return worker;

    const created = new Worker(
      new URL('../utils/embeddingWorker.ts', import.meta.url),
      { type: 'module' },
    );
    created.addEventListener('message', (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (!isRecord(data)) return;

      if (data.type === 'loading') {
        void sendStatus('loading', data.data ? { data: data.data } : {});
        return;
      }

      const id = typeof data.id === 'number' ? data.id : -1;
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (data.ok === true) request.resolve(data);
      else
        request.reject(
          new Error(
            typeof data.error === 'string'
              ? data.error
              : 'The embedding worker failed.',
          ),
        );
    });
    created.addEventListener('error', (event) => {
      worker?.terminate();
      worker = null;
      failPending(new Error(event.message || 'The embedding worker crashed.'));
    });
    worker = created;
    return created;
  }

  function callWorker(
    request: { type: 'init'; wasmPaths: string } | { type: 'embed'; texts: string[] },
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const id = nextRequestId++;
      pending.set(id, { resolve, reject });
      getWorker().postMessage({ id, ...request });
    });
  }

  let modelInitialization: Promise<void> | null = null;

  async function embedTexts(
    texts: string[],
  ): Promise<{ dims: number[]; data: Float32Array }> {
    await initModel();
    const result = await callWorker({ type: 'embed', texts });
    if (
      !Array.isArray(result.dims) ||
      !(result.data instanceof Float32Array)
    ) {
      throw new Error('The embedding worker returned an invalid result.');
    }
    return { dims: result.dims as number[], data: result.data };
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }

  function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    return 'An unexpected offscreen processing error occurred.';
  }

  async function sendStatus(
    status: 'loading' | 'ready' | 'embedding_progress' | 'complete' | 'error' | 'index_cleared' | 'index_changed',
    details: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await browser.runtime.sendMessage({
        target: 'sidepanel',
        status,
        ...details,
      });
    } catch (error) {
      console.error(
        'Failed to send embedding status to the side panel:',
        error,
      );
    }
  }

  let modelReady = false;
  let indexGeneration = 0;
  let isClearingIndex = false;

  async function initModel(): Promise<void> {
    if (modelReady) return;

    if (!modelInitialization) {
      modelInitialization = callWorker({ type: 'init', wasmPaths })
        .then(() => {
          modelReady = true;
        })
        .finally(() => {
          modelInitialization = null;
        });
    }

    return modelInitialization;
  }

  async function createPageEmbeddings(
    rawMarkdown: string,
    pageUrl: string,
    generation: number,
    requestId: string | undefined,
    batchSize = EMBEDDING_BATCH_SIZE,
  ): Promise<VectorInputRecord[]> {
    if (!Number.isInteger(batchSize) || batchSize < 1) {
      throw new Error('Embedding batch size must be a positive integer.');
    }

    const sourceUrl = new URL(pageUrl).href;
    const chunks = prepareWebpageChunks(rawMarkdown);
    if (chunks.length === 0) {
      throw new Error('There is no page content to embed.');
    }

    const records: VectorInputRecord[] = [];

    for (let i = 0; i < chunks.length; i += batchSize) {
      const batchChunks = chunks.slice(i, i + batchSize);
      const output = await embedTexts(batchChunks);
      if (generation !== indexGeneration) {
        throw new Error('Indexing was cancelled because the page index was cleared.');
      }
      const numChunks = output.dims[0] ?? 0;
      const hiddenSize = output.dims[1] ?? 0;

      if (
        output.dims.length !== 2 ||
        numChunks !== batchChunks.length ||
        hiddenSize < 1 ||
        output.data.length !== numChunks * hiddenSize
      ) {
        throw new Error(
          'The embedding model returned an invalid tensor shape.',
        );
      }

      const rawData = Array.from(output.data);
      for (let j = 0; j < numChunks; j += 1) {
        const chunkIndex = i + j;
        const text = batchChunks[j];
        if (text === undefined) {
          throw new Error(
            'An embedding batch did not contain its expected text.',
          );
        }

        const start = j * hiddenSize;

        records.push({
          id: JSON.stringify([sourceUrl, chunkIndex]),
          text,
          embedding: rawData.slice(start, start + hiddenSize),
          metadata: {
            url: sourceUrl,
            chunkIndex,
          },
        });
      }

      const completedChunks = i + numChunks;
      const progress = Math.min(
        100,
        Math.round((completedChunks / chunks.length) * 100),
      );
      await sendStatus('embedding_progress', {
        progress,
        completedChunks,
        totalChunks: chunks.length,
        requestId,
      });
    }

    return records;
  }

  async function createQueryEmbedding(query: string): Promise<number[]> {
    const output = await embedTexts([query]);
    const queryCount = output.dims[0] ?? 0;
    const dimensions = output.dims[1] ?? 0;

    if (
      output.dims.length !== 2 ||
      queryCount !== 1 ||
      dimensions !== 384 ||
      output.data.length !== queryCount * dimensions
    ) {
      throw new Error('The query embedding does not match the vector index.');
    }

    return Array.from(output.data);
  }

  async function handleRuntimeMessage(
    message: Record<string, unknown>,
  ): Promise<{ ok: true; results?: VectorSearchResult[]; indexed?: boolean }> {
    switch (message.type) {
      case 'init':
        await initModel();
        await sendStatus('ready');
        return { ok: true };

      case 'embed': {
        if (isClearingIndex) {
          throw new Error('The page index is being cleared. Try processing again.');
        }
        const generation = indexGeneration;
        if (typeof message.text !== 'string' || message.text.trim() === '') {
          throw new Error('Embedding text must be a non-empty string.');
        }
        if (
          typeof message.pageUrl !== 'string' ||
          message.pageUrl.trim() === ''
        ) {
          throw new Error(
            'A page URL is required to create embedding records.',
          );
        }

        const records = await createPageEmbeddings(
          message.text,
          message.pageUrl,
          generation,
          typeof message.requestId === 'string' ? message.requestId : undefined,
        );
        if (generation !== indexGeneration) {
          throw new Error('Indexing was cancelled because the page index was cleared.');
        }
        await saveEmbeddingsToDB(records);
        if (generation === indexGeneration) {
          await sendStatus('index_changed', { pageUrl: new URL(message.pageUrl).href });
          await sendStatus('complete', { requestId: message.requestId });
        }
        return { ok: true };
      }

      case 'page_index_status':
        if (typeof message.pageUrl !== 'string' || !message.pageUrl.trim()) {
          throw new Error('A page URL is required to check its index status.');
        }
        return { ok: true, indexed: await isPageIndexed(message.pageUrl) };

      case 'clear_index': {
        if (isClearingIndex) {
          throw new Error('The page index is already being cleared.');
        }
        isClearingIndex = true;
        indexGeneration += 1;
        try {
          await clearVectorDB();
          await sendStatus('index_cleared');
          return { ok: true };
        } finally {
          isClearingIndex = false;
        }
      }

      case 'search': {
        const query =
          typeof message.text === 'string' ? message.text.trim() : '';

        if (query === '') {
          throw new Error('Search text must be a non-empty string.');
        }

        const queryEmbedding = await createQueryEmbedding(query);
        const results = await searchVectorDB(
          query,
          queryEmbedding,
          message.limit as number | undefined,
        );
        return { ok: true, results };
      }

      default:
        throw new Error(
          `Unsupported offscreen runtime message type: ${String(message.type)}`,
        );
    }
  }

  browser.runtime.onMessage.addListener(
    (message: unknown, _sender, sendResponse) => {
      if (!isRecord(message) || message.target !== 'offscreen') return;

      void handleRuntimeMessage(message)
        .then((response) => {
          sendResponse(response);
        })
        .catch((error: unknown) => {
          const errorText = errorMessage(error);
          console.error('Offscreen runtime message failed:', error);
          if (message.type === 'init') {
            void sendStatus('error', { error: errorText });
          }
          sendResponse({ ok: false, error: errorText });
        });

      return true;
    },
  );
});
