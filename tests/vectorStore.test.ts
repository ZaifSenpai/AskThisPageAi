import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const persisted = new Map<string, unknown>();
let setGate: Promise<void> | null = null;
let setStarted: (() => void) | null = null;
let deleteError: Error | null = null;

mock.module('idb-keyval', {
  namedExports: {
    get: async (key: string) => persisted.get(key),
    set: async (key: string, value: unknown) => {
      setStarted?.();
      if (setGate) await setGate;
      persisted.set(key, value);
    },
    del: async (key: string) => {
      if (deleteError) throw deleteError;
      persisted.delete(key);
    },
  },
});

const { clearVectorDB, saveEmbeddingsToDB, searchVectorDB } = await import('../utils/vectorStore.ts');

const embedding = Array.from({ length: 384 }, (_, index) =>
  index === 0 ? 1 : 0,
);
const record = {
  id: 'https://example.com/#chunk-0',
  text: 'Banana details',
  embedding,
  metadata: { url: 'https://example.com/', chunkIndex: 0 },
};

test('search results include the indexed chunk ID', async () => {
  await saveEmbeddingsToDB([record]);

  const results = await searchVectorDB('banana', embedding);
  assert.equal(results[0]?.id, 'https://example.com/#chunk-0');
  assert.equal(results[0]?.text, 'Banana details');
});

test('clearing waits for pending saves and removes only the index', async () => {
  persisted.set('unrelated', 'preserved');
  let releaseSave: () => void = () => {};
  setGate = new Promise<void>((resolve) => { releaseSave = resolve; });
  const started = new Promise<void>((resolve) => { setStarted = resolve; });
  const saving = saveEmbeddingsToDB([record]);
  await started;
  const clearing = clearVectorDB();
  releaseSave();
  await Promise.all([saving, clearing]);
  setGate = null;
  setStarted = null;

  assert.equal(persisted.has('rag_vector_index'), false);
  assert.equal(persisted.get('unrelated'), 'preserved');
  assert.deepEqual(await searchVectorDB('banana', embedding), []);
});

test('failed deletion is reported and leaves the index searchable', async () => {
  await saveEmbeddingsToDB([record]);
  deleteError = new Error('Deletion failed');
  await assert.rejects(clearVectorDB(), /Deletion failed/);
  deleteError = null;
  assert.equal((await searchVectorDB('banana', embedding))[0]?.text, 'Banana details');
  await clearVectorDB();
});
