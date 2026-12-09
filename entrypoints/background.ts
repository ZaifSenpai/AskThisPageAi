export default defineBackground(() => {
  const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';

  async function ensureOffscreenDocument() {
    const documentUrl = new URL(
      OFFSCREEN_DOCUMENT_PATH,
      browser.runtime.getURL('/'),
    ).href;
    const existingContexts = await browser.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [documentUrl],
    });

    if (existingContexts.length > 0) return;

    try {
      await browser.offscreen.createDocument({
        url: OFFSCREEN_DOCUMENT_PATH,
        reasons: ['WORKERS'],
        justification:
          'Run local AI embedding model in a persistent background context.',
      });
    } catch (creationError) {
      const contextsAfterCreate = await browser.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [documentUrl],
      });

      if (contextsAfterCreate.length === 0) throw creationError;
    }
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }

  function getErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    return 'The offscreen document could not be started.';
  }

  browser.runtime.onMessage.addListener(
    (message: unknown, _sender, sendResponse) => {
      if (
        !isRecord(message) ||
        (message.target !== 'offscreen' &&
          !(message.target === 'background' &&
            (message.type === 'init' ||
              message.type === 'embed' ||
              message.type === 'page_index_status' ||
              message.type === 'clear_index')))
      ) return;

      void (async () => {
        try {
          await ensureOffscreenDocument();
          const response: unknown = await browser.runtime.sendMessage({
            ...message,
            target: 'offscreen',
          });
          sendResponse(
            isRecord(response)
              ? response
              : { ok: false, error: 'The offscreen document returned no response.' },
          );
        } catch (error) {
          console.error(
            'Failed to forward a message to the offscreen document:',
            error,
          );
          sendResponse({ ok: false, error: getErrorMessage(error) });
        }
      })();
      return true;
    },
  );

  async function configureSidePanelAction() {
    try {
      await browser.sidePanel.setPanelBehavior({
        openPanelOnActionClick: true,
      });
    } catch (error) {
      console.error('Failed to configure the side panel action:', error);
    }
  }

  void configureSidePanelAction();
});
