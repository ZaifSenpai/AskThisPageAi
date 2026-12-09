import {
  pipeline,
  env,
  type FeatureExtractionPipeline,
} from '@huggingface/transformers';

type WorkerRequest =
  | { id: number; type: 'init'; wasmPaths: string }
  | { id: number; type: 'embed'; texts: string[] };

let extractor: FeatureExtractionPipeline | null = null;
let modelInitialization: Promise<FeatureExtractionPipeline> | null = null;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'An unexpected embedding worker error occurred.';
}

function initModel(wasmPaths: string): Promise<FeatureExtractionPipeline> {
  if (extractor) return Promise.resolve(extractor);

  if (!modelInitialization) {
    const wasmBackend = env.backends.onnx.wasm;
    if (!wasmBackend) {
      return Promise.reject(
        new Error(
          'ONNX Runtime WASM backend is unavailable. The embedding model cannot be initialized.',
        ),
      );
    }
    wasmBackend.wasmPaths = wasmPaths;
    wasmBackend.numThreads = 1;
    env.useBrowserCache = true;

    self.postMessage({ type: 'loading' });
    modelInitialization = pipeline(
      'feature-extraction',
      'Xenova/all-MiniLM-L6-v2',
      {
        progress_callback: (data) => {
          self.postMessage({ type: 'loading', data });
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

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;

  void (async () => {
    try {
      if (request.type === 'init') {
        await initModel(request.wasmPaths);
        self.postMessage({ id: request.id, ok: true });
        return;
      }

      if (!extractor) throw new Error('The embedding model is not loaded.');
      const output = await extractor(request.texts, {
        pooling: 'mean',
        normalize: true,
      });
      const data = Float32Array.from(output.data as ArrayLike<number>);
      const scope = self as unknown as {
        postMessage(message: unknown, transfer: Transferable[]): void;
      };
      scope.postMessage(
        { id: request.id, ok: true, dims: [...output.dims], data },
        [data.buffer],
      );
    } catch (error) {
      self.postMessage({
        id: request.id,
        ok: false,
        error: errorMessage(error),
      });
    }
  })();
});
