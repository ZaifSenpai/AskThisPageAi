import { ChatPanel } from './components/ChatPanel';
import { PageProcessingPanel } from './components/PageProcessingPanel';
import { ReaderHeader } from './components/ReaderHeader';
import { SettingsDialog } from './components/SettingsDialog';
import { useChatHistory } from './hooks/useChatHistory';
import { usePageProcessing } from './hooks/usePageProcessing';
import { useSettingsDialog } from './hooks/useSettingsDialog';

function App() {
  const pageProcessing = usePageProcessing();
  const chatHistory = useChatHistory();
  const settings = useSettingsDialog();

  return (
    <main className="reader">
      <ReaderHeader
        onOpenSettings={() => void settings.openSettings()}
        settingsOpen={settings.isSettingsOpen}
      />

      <PageProcessingPanel
        embeddingServiceMessage={pageProcessing.embeddingServiceMessage}
        embeddingServiceIndicator={pageProcessing.embeddingServiceIndicator}
        pageMessage={pageProcessing.pageMessage}
        pageIndicator={pageProcessing.pageIndicator}
        embeddingMessage={pageProcessing.embeddingMessage}
        embeddingIndicator={pageProcessing.embeddingIndicator}
        isProcessing={pageProcessing.isProcessing}
        onProcess={() => void pageProcessing.loadArticle()}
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
      />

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
        onSettingsChange={settings.setSettingsDraft}
        onSave={settings.saveSettings}
        onClose={settings.closeSettings}
        onClearHistory={chatHistory.clearHistory}
      />
    </main>
  );
}

export default App;
