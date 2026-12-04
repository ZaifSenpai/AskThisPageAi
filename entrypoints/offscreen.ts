import {
  pipeline,
  env,
  FeatureExtractionPipeline,
} from '@huggingface/transformers';
import {
  saveEmbeddingsToDB,
  searchVectorDB,
  type VectorInputRecord,
  type VectorSearchResult,
} from '../utils/vectorStore';

const EMBEDDING_BATCH_SIZE = 8;
const MAX_CHUNK_CHARACTERS = 1000;

function splitLongBlock(block: string): string[] {
  const parts: string[] = [];
  let remaining = block;

  while (remaining.length > MAX_CHUNK_CHARACTERS) {
    const boundary = Math.max(
      remaining.lastIndexOf(' ', MAX_CHUNK_CHARACTERS),
      remaining.lastIndexOf('\n', MAX_CHUNK_CHARACTERS),
    );
    const splitAt = boundary > 0 ? boundary : MAX_CHUNK_CHARACTERS;

    parts.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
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
  let currentChunk = '';

  for (const block of blocks) {
    for (const part of splitLongBlock(block)) {
      const combined = currentChunk ? `${currentChunk}\n\n${part}` : part;
      if (combined.length <= MAX_CHUNK_CHARACTERS) {
        currentChunk = combined;
      } else {
        if (currentChunk) chunks.push(currentChunk);
        currentChunk = part;
      }
    }
  }

  if (currentChunk) chunks.push(currentChunk);
  return chunks;
}

export default defineUnlistedScript(() => {
  // Point ONNX Runtime to the local WASM files copied by your bundler
  const wasmBackend = env.backends.onnx.wasm;
  const isWasmBackendAvailable = wasmBackend !== undefined;
  if (wasmBackend) {
    wasmBackend.wasmPaths = new URL('wasm/', browser.runtime.getURL('/')).href;
    wasmBackend.numThreads = 1;
  }
  env.useBrowserCache = true;

  let extractor: FeatureExtractionPipeline | null = null;
  let modelInitialization: Promise<FeatureExtractionPipeline> | null = null;

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }

  function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    return 'An unexpected offscreen processing error occurred.';
  }

  async function sendStatus(
    status: 'loading' | 'ready' | 'embedding_progress' | 'complete' | 'error',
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

  async function initModel(): Promise<FeatureExtractionPipeline> {
    if (!isWasmBackendAvailable) {
      throw new Error(
        'ONNX Runtime WASM backend is unavailable. The embedding model cannot be initialized.',
      );
    }

    if (extractor) {
      return extractor;
    }

    if (!modelInitialization) {
      void sendStatus('loading');
      modelInitialization = pipeline(
        'feature-extraction',
        'Xenova/all-MiniLM-L6-v2',
        {
          progress_callback: (data) => {
            void sendStatus('loading', { data });
          },
        },
      )
        .then((model) => {
          extractor = model;
          return model;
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

    const model = await initModel();
    const records: VectorInputRecord[] = [];

    for (let i = 0; i < chunks.length; i += batchSize) {
      const batchChunks = chunks.slice(i, i + batchSize);
      const output = await model(batchChunks, {
        pooling: 'mean',
        normalize: true,
      });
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

        const chunkUrl = new URL(sourceUrl);
        chunkUrl.hash = `chunk-${chunkIndex}`;
        const start = j * hiddenSize;

        records.push({
          id: chunkUrl.href,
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
      });
    }

    return records;
  }

  async function createQueryEmbedding(query: string): Promise<number[]> {
    const model = await initModel();
    const output = await model([query], {
      pooling: 'mean',
      normalize: true,
    });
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
  ): Promise<{ ok: true; results?: VectorSearchResult[] }> {
    switch (message.type) {
      case 'init':
        await initModel();
        await sendStatus('ready');
        return { ok: true };

      case 'embed': {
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
        );
        await saveEmbeddingsToDB(records);
        await sendStatus('complete');
        return { ok: true };
      }

      case 'search': {
        const _message = typeof message.text === 'string' ? message.text.trim() : '';

        if (_message === '') {
          throw new Error('Search text must be a non-empty string.');
        }

        const queryEmbedding = await createQueryEmbedding(_message);
        const results = await searchVectorDB(_message, queryEmbedding);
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
          if (message.type !== 'search') {
            void sendStatus('error', { error: errorText });
          }
          sendResponse({ ok: false, error: errorText });
        });

      return true;
    },
  );
});
