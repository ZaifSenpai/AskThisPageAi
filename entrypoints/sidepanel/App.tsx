import { ChatPanel } from './components/ChatPanel';
import { ReaderHeader } from './components/ReaderHeader';
import { SettingsDialog } from './components/SettingsDialog';
import { useChatHistory } from './hooks/useChatHistory';
import { usePageProcessing } from './hooks/usePageProcessing';
import { useSettingsDialog } from './hooks/useSettingsDialog';
import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';

function App() {
  const pageProcessing = usePageProcessing();
  const chatHistory = useChatHistory();
  const settings = useSettingsDialog();
  const [chatFontSize, setChatFontSize] = useState(15);

  useEffect(() => {
    const loadChatFontSize = async () => {
      try {
        const savedSettings = await browser.storage.local.get('chatFontSize');
        if (typeof savedSettings.chatFontSize === 'number') {
          setChatFontSize(savedSettings.chatFontSize);
        }
      } catch (error) {
        console.error('Failed to load chat font size:', error);
      }
    };

    loadChatFontSize();

    const handleStorageChange = (
      changes: Record<string, Browser.storage.StorageChange>,
    ) => {
      if ('chatFontSize' in changes) {
        const newValue = changes.chatFontSize.newValue;
        if (typeof newValue === 'number') {
          setChatFontSize(newValue);
        }
      }
    };

    browser.storage.onChanged.addListener(handleStorageChange);
    return () => browser.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  return (
    <main className="reader">
      <ReaderHeader
        onOpenSettings={() => void settings.openSettings()}
        settingsOpen={settings.isSettingsOpen}
        isIndexed={pageProcessing.isIndexed}
        isNotIndexed={pageProcessing.isNotIndexed}
        isIndexing={pageProcessing.isProcessing}
        canIndex={pageProcessing.isServiceReady && !pageProcessing.isProcessing}
        onIndexPage={() => void pageProcessing.loadArticle()}
      />

      <ChatPanel
        pairs={chatHistory.pairs}
        pendingUserMessage={chatHistory.pendingUserMessage}
        isLoadingChatHistory={chatHistory.isLoadingChatHistory}
        isLoadingOlderMessages={chatHistory.isLoadingOlderMessages}
        hasOlderMessages={chatHistory.hasOlderMessages}
        chatHistoryError={chatHistory.chatHistoryError}
        chatInput={chatHistory.chatInput}
        isSendingMessage={chatHistory.isSendingMessage}
        chatMessageListRef={chatHistory.chatMessageListRef}
        onSubmit={chatHistory.handleUserInput}
        onInputChange={chatHistory.handleChatInputChange}
        onInputKeyDown={chatHistory.handleChatInputKeyDown}
        onLoadOlderMessages={() => void chatHistory.handleLoadOlderMessages()}
        fontSizePixels={chatFontSize}
      />

      <Toaster position="bottom-center" richColors closeButton />

      <SettingsDialog
        isOpen={settings.isSettingsOpen}
        isLoadingSettings={settings.isLoadingSettings}
        isSavingSettings={settings.isSavingSettings}
        settingsLoadError={settings.settingsLoadError}
        settingsSaveError={settings.settingsSaveError}
        settingsDraft={settings.settingsDraft}
        canClearHistory={
          !chatHistory.isLoadingChatHistory &&
          !chatHistory.isLoadingOlderMessages &&
          !chatHistory.isSendingMessage
        }
        canClearIndex={!pageProcessing.isProcessing}
        onSettingsChange={settings.changeSettings}
        onRetrySave={() => void settings.retrySavingSettings()}
        onClose={settings.closeSettings}
        onClearHistory={chatHistory.clearHistory}
        onClearIndex={pageProcessing.clearIndex}
      />
    </main>
  );
}

export default App;
