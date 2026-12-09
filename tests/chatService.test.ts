import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, mock, test } from 'node:test';
import type { ChatHistoryPair } from '../utils/chatHistoryStore.ts';

type SearchResult = { id: string; text: string; url: string; score: number };

const prompts: string[] = [];
const searches: { text: string; limit?: number }[] = [];
let responses: string[] = [];
let searchResults: Record<string, SearchResult[]> = {};
let savedApiKey = 'test-key';
let modelPages: { name?: string }[][] = [];
const modelApiKeys: string[] = [];

mock.module('@google/genai', {
  namedExports: {
    GoogleGenAI: class {
      constructor({ apiKey }: { apiKey: string }) {
        modelApiKeys.push(apiKey);
      }

      models = {
        list: async () => ({
          async *[Symbol.asyncIterator]() {
            for (const page of modelPages) yield* page;
          },
        }),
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
      local: { get: async () => ({ geminiApiKey: savedApiKey }) },
    },
    runtime: {
      sendMessage: async ({ text, limit }: { text: string; limit?: number }) => {
        searches.push({ text, limit });
        return { ok: true, results: (searchResults[text] ?? []).slice(0, limit) };
      },
    },
  },
});

const { getAvailableModels, sendAgentMessage } = await import('../entrypoints/sidepanel/chatService.ts');
const chunk = (id: string, text: string): SearchResult => ({
  id,
  text,
  url: 'https://example.com/',
  score: 1,
});
const contextOf = (prompt: string) =>
  prompt.match(/- CONTEXT:\n```\n([\s\S]*?)\n```/)?.[1] ?? '';
const historyOf = (prompt: string) => {
  const history = prompt.match(/^- CHAT HISTORY:\n```\n([\s\S]*?)\n```/)?.[1];
  assert.ok(history);
  return JSON.parse(history);
};
const pair = (index: number): ChatHistoryPair => ({
  id: `id-${index}`,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  userMessage: { content: `question-${index}`, timestamp: new Date() },
  assistantMessage: {
    content: `answer-${index}`,
    timestamp: new Date(),
    model: 'private-model-metadata',
  },
});

beforeEach(() => {
  prompts.length = 0;
  searches.length = 0;
  responses = [];
  searchResults = {};
  savedApiKey = 'test-key';
  modelPages = [];
  modelApiKeys.length = 0;
});

test('lists all model pages using the unsaved API key', async () => {
  modelPages = [
    [{ name: 'models/gemini-3.1-flash-lite' }, {}],
    [{ name: 'models/gemini-other' }],
  ];

  assert.deepEqual(await getAvailableModels('  draft-key  '), [
    'gemini-3.1-flash-lite',
    'gemini-other',
  ]);
  assert.deepEqual(modelApiKeys, ['draft-key']);
});

test('uses the saved API key only when no key is supplied', async () => {
  await getAvailableModels();
  assert.deepEqual(modelApiKeys, ['test-key']);
  await assert.rejects(getAvailableModels('  '), /API key is not set/);
  assert.deepEqual(modelApiKeys, ['test-key']);
});

test('sends the last three exchanges before page context on every follow-up', async () => {
  searchResults = {
    current: [chunk('a', 'FIRST CHUNK')],
    next: [chunk('b', 'SECOND CHUNK')],
  };
  responses = ['more_context_keywords:next', 'Final answer'];
  const history = [pair(1), pair(2), pair(3), pair(4)];

  assert.equal((await sendAgentMessage('current', history)).message, 'Final answer');
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.deepEqual(historyOf(prompt), [
      { user: 'question-2', assistant: 'answer-2' },
      { user: 'question-3', assistant: 'answer-3' },
      { user: 'question-4', assistant: 'answer-4' },
    ]);
    assert.ok(prompt.indexOf('- CHAT HISTORY:') < prompt.indexOf('- CONTEXT:'));
    assert.ok(prompt.indexOf('- CONTEXT:') < prompt.indexOf('- INSTRUCTIONS:'));
    assert.ok(prompt.indexOf('- INSTRUCTIONS:') < prompt.indexOf('- USER QUERY:'));
    assert.doesNotMatch(prompt, /question-1|answer-1|private-model-metadata|id-4/);
    assert.match(prompt, /- USER QUERY:\n```\ncurrent\n```/);
  }
});

test('handles empty, incomplete, and failed exchanges without sending errors', async () => {
  const incomplete = pair(2);
  incomplete.assistantMessage = null;
  const failed = pair(3);
  failed.assistantMessage!.isError = true;
  responses = ['First answer', 'Second answer'];

  await sendAgentMessage('first', []);
  await sendAgentMessage('second', [pair(1), incomplete, failed]);
  assert.deepEqual(historyOf(prompts[0]!), []);
  assert.deepEqual(historyOf(prompts[1]!), [
    { user: 'question-1', assistant: 'answer-1' },
  ]);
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

  assert.deepEqual(await sendAgentMessage('question', []), {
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

  assert.equal((await sendAgentMessage('question', [])).message, 'Final answer');
  assert.equal(prompts.length, 3);
  assert.match(prompts[1]!, /last keyword search found no new page content/);
  assert.match(contextOf(prompts[2]!), /SECOND CHUNK/);
  assert.equal(contextOf(prompts[2]!).split('FIRST CHUNK').length, 2);
});

test('does not expose another context request after the limit', async () => {
  searchResults = { question: [chunk('a', 'FIRST CHUNK')] };
  responses = Array(4).fill('more_context_keywords:missing');

  const result = await sendAgentMessage('question', []);
  assert.match(result.error ?? '', /requested more page content/);
  assert.equal(prompts.length, 4);
  assert.ok(contextOf(prompts[3]!).endsWith('no more context'));
});
