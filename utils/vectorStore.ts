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
import { get, set } from 'idb-keyval';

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
  score: number;
  text: string;
  url: string;
}

let dbInstance: RagDatabase | null = null;

// 2. Load existing index from IndexedDB or create a fresh instance
export async function getVectorDB(): Promise<RagDatabase> {
  if (dbInstance) return dbInstance;

  dbInstance = await create({ schema: ragSchema });

  const savedIndex = await get<RawData>(DB_STORAGE_KEY);
  if (savedIndex) {
    await load(dbInstance, savedIndex);
  }

  return dbInstance;
}

// 3. Save embeddings to Orama and persist to IndexedDB
export async function saveEmbeddingsToDB(
  records: VectorInputRecord[],
): Promise<void> {
  if (records.length === 0) return;

  const db = await getVectorDB();
  const targetUrl = records[0]?.metadata.url;

  // Remove old chunks for this URL first to prevent duplicates on re-visits
  const existing = await search(db, {
    term: targetUrl,
    properties: ['url'],
    limit: 10000,
  });

  if (existing.hits.length > 0) {
    const oldIds = existing.hits.map((hit) => hit.id);
    await removeMultiple(db, oldIds);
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

// 4. Retrieve top matching chunks for a query vector
export async function searchVectorDB(
  queryEmbedding: number[],
  limit: number = 2,
): Promise<VectorSearchResult[]> {
  const db = await getVectorDB();

  const totalDocs = await count(db);

  if (totalDocs === 0) {
    console.warn('[VectorDB] Database is empty! No chunks were saved.');
    return [];
  }

  const results = await search(db, {
    mode: 'vector',
    vector: {
      value: queryEmbedding,
      property: 'embedding',
    },
    similarity: 0.3,
    limit,
  });

  return results.hits.map((hit) => ({
    score: hit.score,
    text: hit.document.text,
    url: hit.document.url,
  }));
}
