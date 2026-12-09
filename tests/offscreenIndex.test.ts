import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === '../utils/vectorStore' &&
      context.parentURL?.endsWith('/entrypoints/offscreen.ts')
    ) {
      return nextResolve('../utils/vectorStore.ts', context);
    }
    return nextResolve(specifier, context);
  },
});

const persisted = new Map<string, unknown>();
mock.module('idb-keyval', {
  namedExports: {
    get: async (key: string) => persisted.get(key),
    set: async (key: string, value: unknown) => { persisted.set(key, value); },
    del: async (key: string) => { persisted.delete(key); },
  },
});

let listener: (message: unknown, sender: unknown, respond: (value: unknown) => void) => boolean;
let finishEmbedding: (() => void) | null = null;
let embeddingStarted: (() => void) | null = null;
const statuses: string[] = [];

let startOffscreen: () => void = () => { throw new Error('Offscreen script was not registered.'); };
Object.defineProperty(globalThis, 'defineUnlistedScript', {
  configurable: true,
  value: (callback: () => void) => {
    startOffscreen = callback;
    return callback;
  },
});
Object.defineProperty(globalThis, 'browser', { configurable: true, value: {
  runtime: {
    getURL: (path: string) => `https://extension.invalid${path}`,
    sendMessage: async (message: { status?: string }) => {
      if (message.status) statuses.push(message.status);
    },
    onMessage: {
      addListener: (callback: typeof listener) => { listener = callback; },
    },
  },
} });

Object.defineProperty(globalThis, 'Worker', { configurable: true, value: class {
  private onMessage: ((event: { data: unknown }) => void) | null = null;

  addEventListener(type: string, callback: (event: { data: unknown }) => void) {
    if (type === 'message') this.onMessage = callback;
  }

  postMessage(message: { id: number; type: string }) {
    if (message.type === 'init') {
      queueMicrotask(() => this.onMessage?.({ data: { id: message.id, ok: true } }));
      return;
    }
    finishEmbedding = () => this.onMessage?.({
      data: { id: message.id, ok: true, dims: [1, 384], data: new Float32Array(384) },
    });
    embeddingStarted?.();
  }

  terminate() {}
} });

await import('../entrypoints/offscreen.ts');
startOffscreen();

function request(message: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve) => {
    assert.equal(listener({ target: 'offscreen', ...message }, null, resolve), true);
  });
}

test('clearing cancels a page embedding already in progress', async () => {
  const started = new Promise<void>((resolve) => { embeddingStarted = resolve; });
  const embedding = request({
    type: 'embed',
    text: 'Example page content',
    pageUrl: 'https://example.com/',
  });
  await started;
  assert.deepEqual(await request({ type: 'clear_index' }), { ok: true });
  assert.ok(finishEmbedding);
  finishEmbedding();
  const result = await embedding;
  assert.deepEqual(result, {
    ok: false,
    error: 'Indexing was cancelled because the page index was cleared.',
  });
  assert.equal(persisted.has('rag_vector_index'), false);
  assert.ok(statuses.includes('index_cleared'));
  assert.equal(statuses.includes('complete'), false);

  const restarted = new Promise<void>((resolve) => { embeddingStarted = resolve; });
  const newEmbedding = request({
    type: 'embed',
    text: 'New page content',
    pageUrl: 'https://example.com/new',
  });
  await restarted;
  assert.ok(finishEmbedding);
  finishEmbedding();
  assert.deepEqual(await newEmbedding, { ok: true });
  assert.equal(persisted.has('rag_vector_index'), true);
  assert.deepEqual(
    await request({ type: 'page_index_status', pageUrl: 'https://example.com/new' }),
    { ok: true, indexed: true },
  );
  assert.deepEqual(
    await request({ type: 'page_index_status', pageUrl: 'https://example.com/missing' }),
    { ok: true, indexed: false },
  );
  assert.ok(statuses.includes('index_changed'));

  for (const fragment of ['one', 'two']) {
    const fragmentStarted = new Promise<void>((resolve) => { embeddingStarted = resolve; });
    const task = request({
      type: 'embed',
      text: `${fragment} content`,
      pageUrl: `https://example.com/#${fragment}`,
    });
    await fragmentStarted;
    assert.ok(finishEmbedding);
    finishEmbedding();
    assert.deepEqual(await task, { ok: true });
  }
  for (const fragment of ['one', 'two']) {
    assert.deepEqual(
      await request({ type: 'page_index_status', pageUrl: `https://example.com/#${fragment}` }),
      { ok: true, indexed: true },
    );
  }
});
