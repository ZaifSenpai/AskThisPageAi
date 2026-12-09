import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, mock, test } from 'node:test';

type SearchResult = { id: string; text: string; url: string; score: number };

const prompts: string[] = [];
const searches: { text: string; limit?: number }[] = [];
let responses: string[] = [];
let searchResults: Record<string, SearchResult[]> = {};

mock.module('@google/genai', {
  namedExports: {
    GoogleGenAI: class {
      models = {
        generateContent: async ({ contents }: { contents: string }) => {
          prompts.push(contents);
          return { text: responses.shift(), modelVersion: 'test-model' };
        },
      };
    },
  },
});

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === './constants' &&
      context.parentURL?.endsWith('/sidepanel/chatService.ts')
    ) {
      return nextResolve('./constants.ts', context);
    }
    return nextResolve(specifier, context);
  },
});

Object.defineProperty(globalThis, 'browser', {
  configurable: true,
  value: {
    storage: {
      local: { get: async () => ({ geminiApiKey: 'test-key' }) },
    },
    runtime: {
      sendMessage: async ({ text, limit }: { text: string; limit?: number }) => {
        searches.push({ text, limit });
        return { ok: true, results: (searchResults[text] ?? []).slice(0, limit) };
      },
    },
  },
});

const { sendAgentMessage } = await import('../entrypoints/sidepanel/chatService.ts');
const chunk = (id: string, text: string): SearchResult => ({
  id,
  text,
  url: 'https://example.com/',
  score: 1,
});
const contextOf = (prompt: string) =>
  prompt.match(/- CONTEXT:\n```\n([\s\S]*?)\n```/)?.[1] ?? '';

beforeEach(() => {
  prompts.length = 0;
  searches.length = 0;
  responses = [];
  searchResults = {};
});

test('allows three follow-ups and includes each retrieved chunk only once', async () => {
  const a = chunk('a', 'FIRST CHUNK');
  const duplicate = chunk('b', 'FIRST CHUNK');
  const c = chunk('c', 'SECOND CHUNK');
  const d = chunk('d', 'THIRD CHUNK');
  const e = chunk('e', 'FOURTH CHUNK');
  searchResults = {
    question: [a, duplicate],
    next: [a, duplicate, c, d, e],
  };
  responses = [
    'more_context_keywords:next',
    'more_context_keywords:next',
    'more_context_keywords:next',
    'Final answer',
  ];

  assert.deepEqual(await sendAgentMessage('question'), {
    message: 'Final answer',
    model: 'test-model',
  });
  assert.equal(prompts.length, 4);
  assert.equal(searches.filter((search) => search.text === 'next').length, 3);

  const contexts = prompts.map(contextOf);
  for (const context of contexts) {
    for (const text of ['FIRST CHUNK', 'SECOND CHUNK', 'THIRD CHUNK', 'FOURTH CHUNK']) {
      assert.ok(context.split(text).length <= 2);
    }
  }
  assert.match(contexts[3]!, /ctx_source_4 \(https:\/\/example.com\/\):\nFOURTH CHUNK/);
  assert.ok(contexts.slice(0, 3).every((context) => !context.endsWith('no more context')));
  assert.ok(contexts[3]!.endsWith('no more context'));
});

test('allows different keywords when a search returns only duplicate content', async () => {
  const a = chunk('a', 'FIRST CHUNK');
  searchResults = {
    question: [a],
    next: [a, chunk('b', a.text)],
    different: [chunk('c', 'SECOND CHUNK')],
  };
  responses = [
    'more_context_keywords:next',
    'more_context_keywords:different',
    'Final answer',
  ];

  assert.equal((await sendAgentMessage('question')).message, 'Final answer');
  assert.equal(prompts.length, 3);
  assert.match(prompts[1]!, /last keyword search found no new page content/);
  assert.match(contextOf(prompts[2]!), /SECOND CHUNK/);
  assert.equal(contextOf(prompts[2]!).split('FIRST CHUNK').length, 2);
});

test('does not expose another context request after the limit', async () => {
  searchResults = { question: [chunk('a', 'FIRST CHUNK')] };
  responses = Array(4).fill('more_context_keywords:missing');

  const result = await sendAgentMessage('question');
  assert.match(result.error ?? '', /requested more page content/);
  assert.equal(prompts.length, 4);
  assert.ok(contextOf(prompts[3]!).endsWith('no more context'));
});
