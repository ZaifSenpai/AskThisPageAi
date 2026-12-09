import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const hookValues: unknown[] = [];
let hookIndex = 0;
mock.module('react', {
  namedExports: {
    useState<T>(initial: T) {
      const index = hookIndex++;
      if (!(index in hookValues)) hookValues[index] = initial;
      return [
        hookValues[index] as T,
        (value: T) => { hookValues[index] = value; },
      ];
    },
    useRef<T>(initial: T) {
      const index = hookIndex++;
      if (!(index in hookValues)) hookValues[index] = { current: initial };
      return hookValues[index];
    },
    useCallback<T>(callback: T) {
      hookIndex += 1;
      return callback;
    },
    useEffect(callback: () => void) {
      const index = hookIndex++;
      if (!(index in hookValues)) {
        hookValues[index] = true;
        callback();
      }
    },
  },
});

let activeTab = 1;
const pageUrls = new Map([[1, 'https://example.com/a'], [2, 'https://example.com/b']]);
const indexed = new Set<string>();
let activated: () => void = () => {};
let updated: (tabId: number, info: { status?: string }) => void = () => {};
let messageListener: (message: unknown, sender: { tab?: { id: number } }) => void = () => {};
let delayedUrl: string | null = null;
let resolveDelayed: ((value: { ok: true; indexed: boolean }) => void) | null = null;

Object.defineProperty(globalThis, 'browser', {
  configurable: true,
  value: {
    tabs: {
      query: async () => [{ id: activeTab }],
      sendMessage: async (tabId: number) => ({ pageUrl: pageUrls.get(tabId) }),
      onActivated: { addListener: (listener: typeof activated) => { activated = listener; } },
      onUpdated: { addListener: (listener: typeof updated) => { updated = listener; } },
    },
    runtime: {
      sendMessage: async ({ pageUrl }: { pageUrl: string }) => {
        if (pageUrl === delayedUrl) {
          return new Promise<{ ok: true; indexed: boolean }>((resolve) => {
            resolveDelayed = resolve;
          });
        }
        return { ok: true, indexed: indexed.has(pageUrl) };
      },
      onMessage: { addListener: (listener: typeof messageListener) => { messageListener = listener; } },
    },
  },
});

const { useActivePageIndex } = await import('../entrypoints/sidepanel/hooks/useActivePageIndex.ts');
function render() {
  hookIndex = 0;
  return useActivePageIndex();
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('tracks indexed status across tabs, navigation, and index updates', async () => {
  render();
  await settle();
  assert.equal(render().status, 'not-indexed');

  indexed.add('https://example.com/a');
  messageListener({ target: 'sidepanel', status: 'index_changed' }, {});
  await settle();
  assert.equal(render().status, 'indexed');

  activeTab = 2;
  activated();
  await settle();
  assert.equal(render().pageUrl, 'https://example.com/b');
  assert.equal(render().status, 'not-indexed');

  pageUrls.set(2, 'https://example.com/b#section');
  indexed.add('https://example.com/b#section');
  messageListener({ target: 'sidepanel', status: 'page_location_changed' }, { tab: { id: 2 } });
  await settle();
  assert.equal(render().pageUrl, 'https://example.com/b#section');
  assert.equal(render().status, 'indexed');

  pageUrls.set(2, 'https://example.com/b#new');
  messageListener({ target: 'sidepanel', status: 'page_location_changed' }, { tab: { id: 1 } });
  await settle();
  assert.equal(render().pageUrl, 'https://example.com/b#section');
  updated(2, { status: 'complete' });
  await settle();
  assert.equal(render().pageUrl, 'https://example.com/b#new');

  indexed.clear();
  messageListener({ target: 'sidepanel', status: 'index_cleared' }, {});
  await settle();
  assert.equal(render().status, 'not-indexed');
});

test('ignores a stale index response after switching tabs', async () => {
  delayedUrl = 'https://example.com/a';
  activeTab = 1;
  activated();
  await settle();
  assert.ok(resolveDelayed);

  activeTab = 2;
  activated();
  await settle();
  assert.equal(render().pageUrl, 'https://example.com/b#new');
  resolveDelayed({ ok: true, indexed: true });
  await settle();
  assert.equal(render().pageUrl, 'https://example.com/b#new');
  assert.equal(render().status, 'not-indexed');
});
