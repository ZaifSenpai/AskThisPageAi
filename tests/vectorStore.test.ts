import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const persisted = new Map<string, unknown>();
let setGate: Promise<void> | null = null;
let setStarted: (() => void) | null = null;
let deleteError: Error | null = null;
let setError: Error | null = null;

mock.module('idb-keyval', {
  namedExports: {
    get: async (key: string) => structuredClone(persisted.get(key)),
    set: async (key: string, value: unknown) => {
      setStarted?.();
      if (setGate) await setGate;
      if (setError) throw setError;
      persisted.set(key, structuredClone(value));
    },
    del: async (key: string) => {
      if (deleteError) throw deleteError;
      persisted.delete(key);
    },
  },
});

const { clearVectorDB, isPageIndexed, saveEmbeddingsToDB, searchVectorDB } = await import('../utils/vectorStore.ts');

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

test('checking and re-indexing one page preserves other indexed pages', async () => {
  const secondUrl = 'https://example.com/other';
  const second = {
    ...record,
    id: JSON.stringify([secondUrl, 0]),
    text: 'Pear details',
    metadata: { url: secondUrl, chunkIndex: 0 },
  };
  await saveEmbeddingsToDB([
    record,
    {
      ...record,
      id: 'https://example.com/#chunk-1',
      text: 'Obsolete chunk',
      metadata: { url: record.metadata.url, chunkIndex: 1 },
    },
  ]);
  await saveEmbeddingsToDB([second]);
  assert.equal(await isPageIndexed(record.metadata.url), true);
  assert.equal(await isPageIndexed(secondUrl), true);
  assert.equal(await isPageIndexed('https://example.com/missing'), false);

  await saveEmbeddingsToDB([{ ...record, text: 'Updated banana details' }]);
  assert.equal((await searchVectorDB('pear', embedding)).some((item) => item.text === 'Pear details'), true);
  assert.equal((await searchVectorDB('banana', embedding)).some((item) => item.text === 'Updated banana details'), true);
  assert.equal((await searchVectorDB('obsolete', embedding)).some((item) => item.text === 'Obsolete chunk'), false);

  const reloaded: typeof import('../utils/vectorStore.ts') =
    await import(new URL('../utils/vectorStore.ts?reload', import.meta.url).href);
  assert.equal(await reloaded.isPageIndexed(record.metadata.url), true);
  assert.equal(await reloaded.isPageIndexed(secondUrl), true);
  await clearVectorDB();
  assert.equal(await isPageIndexed(record.metadata.url), false);
});

test('a failed index write does not mark unpersisted pages as indexed', async () => {
  await saveEmbeddingsToDB([record]);
  const newUrl = 'https://example.com/failed';
  setError = new Error('Storage unavailable');
  await assert.rejects(saveEmbeddingsToDB([{
    ...record,
    id: JSON.stringify([newUrl, 0]),
    metadata: { url: newUrl, chunkIndex: 0 },
  }]), /Storage unavailable/);
  setError = null;
  assert.equal(await isPageIndexed(newUrl), false);
  assert.equal(await isPageIndexed(record.metadata.url), true);
  await clearVectorDB();
});
