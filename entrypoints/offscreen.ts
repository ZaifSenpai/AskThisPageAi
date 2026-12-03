import {
  pipeline,
  env,
  FeatureExtractionPipeline,
} from '@huggingface/transformers';

export default defineUnlistedScript(() => {
  // Point ONNX Runtime to the local WASM files copied by your bundler
  const wasmBackend = env.backends.onnx.wasm;
  const isWasmBackendAvailable = wasmBackend !== undefined;
  if (wasmBackend) {
    wasmBackend.wasmPaths = new URL('wasm/', browser.runtime.getURL('/')).href;
    wasmBackend.numThreads = 1;
  }
  env.useBrowserCache = true;

  let extractor: FeatureExtractionPipeline | null = null;
  let modelInitialization: Promise<FeatureExtractionPipeline> | null = null;

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }

  function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    return 'An unexpected error occurred while initializing the embedding model.';
  }

  async function sendStatus(
    status: 'loading' | 'ready' | 'complete' | 'error',
    details: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await browser.runtime.sendMessage({
        target: 'sidepanel',
        status,
        ...details,
      });
    } catch (error) {
      console.error('Failed to send embedding status to the side panel:', error);
    }
  }

  async function initModel(): Promise<FeatureExtractionPipeline> {
    if (!isWasmBackendAvailable) {
      throw new Error(
        'ONNX Runtime WASM backend is unavailable. The embedding model cannot be initialized.',
      );
    }

    if (extractor) {
      return extractor;
    }

    if (!modelInitialization) {
      void sendStatus('loading');
      modelInitialization = pipeline(
        'feature-extraction',
        'Xenova/all-MiniLM-L6-v2',
        {
          progress_callback: (data) => {
            void sendStatus('loading', { data });
          },
        },
      )
        .then((model) => {
          extractor = model;
          return model;
        })
        .finally(() => {
          modelInitialization = null;
        });
    }

    return modelInitialization;
  }

  async function handleRuntimeMessage(
    message: Record<string, unknown>,
  ): Promise<void> {
    switch (message.type) {
      case 'init':
        await initModel();
        await sendStatus('ready');
        return;

      case 'embed': {
        if (typeof message.text !== 'string' || message.text.trim() === '') {
          throw new Error('Embedding text must be a non-empty string.');
        }

        const model = await initModel();
        const output = await model(message.text, {
          pooling: 'mean',
          normalize: true,
        });

        await sendStatus('complete', {
          embedding: Array.from(output.data),
        });
        return;
      }

      default:
        throw new Error(
          `Unsupported offscreen runtime message type: ${String(message.type)}`,
        );
    }
  }

  browser.runtime.onMessage.addListener((message: unknown) => {
    if (!isRecord(message) || message.target !== 'offscreen') return;

    void handleRuntimeMessage(message).catch((error: unknown) => {
      console.error('Offscreen embedding request failed:', error);
      void sendStatus('error', { error: errorMessage(error) });
    });
  });
});
