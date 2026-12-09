import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';

type ActivePage = {
  tabId: number;
  pageUrl: string;
  status: 'indexed' | 'not-indexed';
  error: null;
};
let activePage: ActivePage = {
  tabId: 1,
  pageUrl: 'https://example.com/a',
  status: 'indexed',
  error: null,
};
const values: unknown[] = [];
let index = 0;
const sameDeps = (left: readonly unknown[], right: readonly unknown[]) =>
  left.length === right.length && left.every((value, i) => Object.is(value, right[i]));

mock.module('react', {
  namedExports: {
    useState<T>(initial: T) {
      const slot = index++;
      if (!(slot in values)) values[slot] = initial;
      return [
        values[slot] as T,
        (value: T) => { values[slot] = value; },
      ];
    },
    useRef<T>(initial: T) {
      const slot = index++;
      if (!(slot in values)) values[slot] = { current: initial };
      return values[slot];
    },
    useCallback<T>(callback: T, dependencies: readonly unknown[]) {
      const slot = index++;
      const previous = values[slot] as { callback: T; dependencies: readonly unknown[] } | undefined;
      if (!previous || !sameDeps(previous.dependencies, dependencies)) {
        values[slot] = { callback, dependencies };
      }
      return (values[slot] as { callback: T }).callback;
    },
    useEffect(callback: () => void | (() => void), dependencies: readonly unknown[]) {
      const slot = index++;
      const previous = values[slot] as {
        dependencies: readonly unknown[];
        cleanup?: () => void;
      } | undefined;
      if (!previous || !sameDeps(previous.dependencies, dependencies)) {
        previous?.cleanup?.();
        const cleanup = callback();
        values[slot] = { dependencies, cleanup };
      }
    },
  },
});

mock.module('sonner', {
  namedExports: { toast: { error: () => {}, success: () => {}, loading: () => {}, dismiss: () => {} } },
});

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/hooks/usePageProcessing.ts')) {
      if (specifier === './useActivePageIndex') {
        return nextResolve('./useActivePageIndex.ts', context);
      }
      if (specifier === '../../../utils/article-messaging') {
        return nextResolve('../../../utils/article-messaging.ts', context);
      }
    }
    return nextResolve(specifier, context);
  },
});

mock.module('../entrypoints/sidepanel/hooks/useActivePageIndex.ts', {
  namedExports: { useActivePageIndex: () => activePage },
});
let statusListener: (message: unknown) => void = () => {};
let embeddingMessage: { requestId: string; pageUrl: string } | null = null;
let finishEmbedding: (() => void) | null = null;
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: { setTimeout: () => 1, clearTimeout: () => {} },
});
Object.defineProperty(globalThis, 'browser', {
  configurable: true,
  value: {
    tabs: {
      query: async () => [{ id: 1 }],
      sendMessage: async () => ({
        ok: true,
        markdown: 'Page content',
        pageUrl: 'https://example.com/a',
      }),
    },
    runtime: {
      sendMessage: (message: { type: string; requestId: string; pageUrl: string }) => {
        assert.equal(message.type, 'embed');
        embeddingMessage = message;
        return new Promise<{ ok: true }>((resolve) => {
          finishEmbedding = () => resolve({ ok: true });
        });
      },
      onMessage: {
        addListener: (listener: typeof statusListener) => { statusListener = listener; },
        removeListener: () => {},
      },
    },
  },
});

const { usePageProcessing } = await import('../entrypoints/sidepanel/hooks/usePageProcessing.ts');
function render() {
  index = 0;
  return usePageProcessing();
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('processing progress belongs to the requested page, not another active tab', async () => {
  render();
  statusListener({ target: 'sidepanel', status: 'ready' });
  await render().loadArticle();
  render();
  assert.ok(embeddingMessage);

  statusListener({
    target: 'sidepanel',
    status: 'embedding_progress',
    requestId: 'another-request',
    progress: 90,
  });
  assert.match(render().embeddingMessage, /0%/);
  statusListener({
    target: 'sidepanel',
    status: 'embedding_progress',
    requestId: embeddingMessage.requestId,
    progress: 50,
  });
  assert.match(render().embeddingMessage, /50%/);

  activePage = {
    tabId: 2,
    pageUrl: 'https://example.com/b',
    status: 'not-indexed',
    error: null,
  };
  assert.match(render().embeddingMessage, /Not indexed/);
  statusListener({
    target: 'sidepanel',
    status: 'complete',
    requestId: embeddingMessage.requestId,
  });
  assert.match(render().embeddingMessage, /Not indexed/);
  assert.ok(finishEmbedding);
  finishEmbedding();
  await settle();
  assert.match(render().embeddingMessage, /Not indexed/);
});
