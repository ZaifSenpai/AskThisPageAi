export default defineBackground(() => {
  const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';

  async function ensureOffscreenDocument() {
    const existingContexts = await browser.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [new URL(OFFSCREEN_DOCUMENT_PATH, browser.runtime.getURL('/')).href],
    });

    if (existingContexts.length > 0) return;

    await browser.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ['WORKERS'],
      justification:
        'Run local AI embedding model in a persistent background context.',
    });
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.target === 'offscreen') {
      ensureOffscreenDocument().then(() => {
        browser.runtime.sendMessage(message);
        sendResponse();
      });
    }
  });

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
