import { defineConfig } from 'wxt';
import { viteStaticCopy } from 'vite-plugin-static-copy';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  webExt: {
    disabled: true,
  },
  vite: () => ({
    plugins: [
      viteStaticCopy({
        targets: [
          {
            src: [
              'node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded*.wasm',
              'node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded*.mjs',
            ],
            dest: 'wasm',
            rename: { stripBase: true },
          },
        ],
      }),
    ],
  }),
  manifest: {
    name: 'Ask This Page AI',
    description: 'Ask questions about indexed web pages using Gemini and local retrieval.',
    action: {
      default_title: 'Open Ask This Page AI',
    },
    content_security_policy: {
      extension_pages:
        "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    permissions: ['sidePanel', 'offscreen', 'storage', 'unlimitedStorage'],
    web_accessible_resources: [
      {
        resources: ['wasm/*.wasm', 'wasm/*.mjs'],
        matches: ['<all_urls>'],
      },
    ],
  },
});
