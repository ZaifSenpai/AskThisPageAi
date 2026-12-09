import {
  create,
  insertMultiple,
  removeMultiple,
  search,
  save,
  load,
  type Orama,
  type RawData,
  count,
} from '@orama/orama';
import { del, get, set } from 'idb-keyval';

const DB_STORAGE_KEY = 'rag_vector_index';

// Define the schema for the local vector index.
const ragSchema = {
  id: 'string',
  text: 'string',
  embedding: 'vector[384]',
  url: 'string',
  chunkIndex: 'number',
} as const;

type RagDatabase = Orama<typeof ragSchema>;

export interface VectorInputRecord {
  id: string;
  text: string;
  embedding: number[];
  metadata: {
    url: string;
    chunkIndex: number;
  };
}

export interface VectorSearchResult {
  id: string;
  score: number;
  text: string;
  url: string;
}

let dbInstance: RagDatabase | null = null;
let dbInitialization: Promise<RagDatabase> | null = null;
let embeddingSaveQueue: Promise<void> = Promise.resolve();

// 2. Load existing index from IndexedDB or create a fresh instance
export async function getVectorDB(): Promise<RagDatabase> {
  if (dbInstance) return dbInstance;

  if (!dbInitialization) {
    dbInitialization = (async () => {
      const database = await create({ schema: ragSchema });

      const savedIndex = await get<RawData>(DB_STORAGE_KEY);
      if (savedIndex) {
        await load(database, savedIndex);
      }

      dbInstance = database;
      return database;
    })().catch((error: unknown) => {
      dbInitialization = null;
      throw error;
    });
  }

  return dbInitialization;
}

// 3. Save embeddings to Orama and persist to IndexedDB
export function saveEmbeddingsToDB(
  records: VectorInputRecord[],
): Promise<void> {
  if (records.length === 0) return Promise.resolve();

  const saveTask = embeddingSaveQueue.then(async () => {
    try {
      await saveEmbeddings(records);
    } catch (error) {
      dbInstance = null;
      dbInitialization = null;
      throw error;
    }
  });
  embeddingSaveQueue = saveTask.catch(() => {});
  return saveTask;
}

export function clearVectorDB(): Promise<void> {
  const clearTask = embeddingSaveQueue.then(async () => {
    if (dbInitialization) await dbInitialization;
    await del(DB_STORAGE_KEY);
    dbInstance = null;
    dbInitialization = null;
  });
  embeddingSaveQueue = clearTask.catch(() => {});
  return clearTask;
}

export async function isPageIndexed(pageUrl: string): Promise<boolean> {
  const url = new URL(pageUrl).href;
  await embeddingSaveQueue;
  const db = await getVectorDB();
  const documentCount = await count(db);
  if (documentCount === 0) return false;
  const result = await search(db, { where: { url }, limit: documentCount });
  return result.hits.some((hit) => hit.document.url === url);
}

async function saveEmbeddings(records: VectorInputRecord[]): Promise<void> {
  const db = await getVectorDB();
  const targetUrl = records[0]?.metadata.url;
  if (!targetUrl || records.some((record) => record.metadata.url !== targetUrl)) {
    throw new Error('Embedding records must belong to one page URL.');
  }

  const documentCount = await count(db);
  const existing =
    documentCount === 0
      ? null
      : await search(db, {
          where: { url: targetUrl },
          limit: documentCount,
        });

  if (existing && existing.hits.length > 0) {
    const oldIds = existing.hits
      .filter((hit) => hit.document.url === targetUrl)
      .map((hit) => hit.id);
    if (oldIds.length > 0) await removeMultiple(db, oldIds);
  }

  // Insert new records
  const docs = records.map((rec) => ({
    id: rec.id,
    text: rec.text,
    embedding: rec.embedding,
    url: rec.metadata.url,
    chunkIndex: rec.metadata.chunkIndex,
  }));

  await insertMultiple(db, docs);

  // Persist snapshot to IndexedDB
  const exportedIndex = await save(db);
  await set(DB_STORAGE_KEY, exportedIndex);
}

const SEARCH_STOP_WORDS = new Set([
  'what',
  'where',
  'is',
  'was',
  'were',
  'the',
  'a',
  'an',
  'and',
  'of',
  'for',
  'to',
  'in',
  'on',
  'how',
  'tell',
  'me',
  'about',
  'its',
  'their',
  'this',
  'that',
  'find',
  'get',
  'show',
]);

function extractSearchKeywords(rawQuery: string): string {
  return rawQuery
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0 && !SEARCH_STOP_WORDS.has(word))
    .join(' ');
}

// 4. Retrieve top matching chunks for a query vector
export async function searchVectorDB(
  queryText: string,
  queryEmbedding: number[],
  limit: number = 3,
): Promise<VectorSearchResult[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error('Search result limit must be a positive integer.');
  }

  await embeddingSaveQueue;
  const db = await getVectorDB();
  const cleanedTerm = extractSearchKeywords(queryText) || queryText;

  const totalDocs = await count(db);

  if (totalDocs === 0) {
    console.warn('[VectorDB] Database is empty! No chunks were saved.');
    return [];
  }

  const candidateLimit = Math.max(limit * 3, 10);
  const [textResults, vectorResults] = await Promise.all([
    search(db, {
      term: cleanedTerm,
      properties: ['text'],
      limit: candidateLimit,
    }),
    search(db, {
      mode: 'vector',
      vector: {
        value: queryEmbedding,
        property: 'embedding',
      },
      similarity: 0.25,
      limit: candidateLimit,
    }),
  ]);

  const reciprocalRankConstant = 60;
  const rankedResults = new Map<
    string,
    {
      score: number;
      document: (typeof textResults.hits)[number]['document'];
    }
  >();

  for (const hits of [textResults.hits, vectorResults.hits]) {
    hits.forEach((hit, index) => {
      const current = rankedResults.get(hit.id);
      rankedResults.set(hit.id, {
        score:
          (current?.score ?? 0) +
          1 / (reciprocalRankConstant + index + 1),
        document: hit.document,
      });
    });
  }

  return [...rankedResults.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(({ score, document }) => ({
      id: document.id,
      score,
      text: document.text,
      url: document.url,
    }));
}
