import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

mock.module('idb-keyval', {
  namedExports: {
    get: async () => undefined,
    set: async () => {},
  },
});

const { saveEmbeddingsToDB, searchVectorDB } = await import('../utils/vectorStore.ts');

test('search results include the indexed chunk ID', async () => {
  const embedding = Array.from({ length: 384 }, (_, index) =>
    index === 0 ? 1 : 0,
  );
  await saveEmbeddingsToDB([
    {
      id: 'https://example.com/#chunk-0',
      text: 'Banana details',
      embedding,
      metadata: { url: 'https://example.com/', chunkIndex: 0 },
    },
  ]);

  const results = await searchVectorDB('banana', embedding);
  assert.equal(results[0]?.id, 'https://example.com/#chunk-0');
  assert.equal(results[0]?.text, 'Banana details');
});
