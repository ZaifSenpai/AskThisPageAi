export default defineBackground(() => {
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
