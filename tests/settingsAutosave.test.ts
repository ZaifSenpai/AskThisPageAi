import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import type { SettingsDraft } from '../entrypoints/sidepanel/types.ts';

const hookValues: unknown[] = [];
let hookIndex = 0;

mock.module('react', {
  namedExports: {
    useState<T>(initial: T) {
      const index = hookIndex++;
      if (!(index in hookValues)) hookValues[index] = initial;
      return [
        hookValues[index] as T,
        (value: T | ((current: T) => T)) => {
          hookValues[index] =
            typeof value === 'function'
              ? (value as (current: T) => T)(hookValues[index] as T)
              : value;
        },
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
  },
});

const writes: Partial<SettingsDraft>[] = [];
const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
Object.defineProperty(globalThis, 'browser', {
  configurable: true,
  value: {
    storage: {
      local: {
        get: async () => ({ geminiApiKey: 'saved', geminiModel: 'model', chatFontSize: 15 }),
        set: (changes: Partial<SettingsDraft>) => {
          writes.push(changes);
          return new Promise<void>((resolve, reject) => {
            pending.push({ resolve, reject });
          });
        },
      },
    },
  },
});

const { useSettingsDialog } = await import('../entrypoints/sidepanel/hooks/useSettingsDialog.ts');
function render() {
  hookIndex = 0;
  return useSettingsDialog();
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('autosave serializes edits, preserves newer values, and retries failures', async () => {
  await render().openSettings();
  assert.equal(writes.length, 0);

  render().changeSettings({ geminiApiKey: ' first ' });
  render().changeSettings({ geminiApiKey: ' second ' });
  render().changeSettings({ geminiModel: 'new-model' });
  assert.deepEqual(writes, [{ geminiApiKey: 'first' }]);
  render().closeSettings();
  assert.equal(render().isSettingsOpen, true);

  pending.shift()?.resolve();
  await settle();
  assert.deepEqual(writes[1], { geminiApiKey: 'second', geminiModel: 'new-model' });
  pending.shift()?.resolve();
  await settle();
  assert.equal(render().isSavingSettings, false);
  assert.equal(render().settingsDraft.geminiApiKey, ' second ');

  render().changeSettings({ chatFontSize: 18 });
  pending.shift()?.reject(new Error('Storage unavailable'));
  await settle();
  assert.match(render().settingsSaveError ?? '', /Storage unavailable/);
  const retry = render().retrySavingSettings();
  assert.deepEqual(writes.at(-1), { chatFontSize: 18 });
  pending.shift()?.resolve();
  await retry;
  assert.equal(render().settingsSaveError, null);
  render().closeSettings();
  assert.equal(render().isSettingsOpen, false);
});
