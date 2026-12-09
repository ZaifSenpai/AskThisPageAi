import { useCallback, useEffect, useRef, useState } from 'react';

type IndexStatus = 'checking' | 'indexed' | 'not-indexed' | 'unavailable' | 'error';

interface ActivePageIndex {
  tabId: number | null;
  pageUrl: string | null;
  status: IndexStatus;
  error: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function useActivePageIndex(): ActivePageIndex {
  const [page, setPage] = useState<ActivePageIndex>({
    tabId: null,
    pageUrl: null,
    status: 'checking',
    error: null,
  });
  const activeTabId = useRef<number | null>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    activeTabId.current = null;
    setPage({ tabId: null, pageUrl: null, status: 'checking', error: null });
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (request !== requestId.current) return;
      if (typeof tab?.id !== 'number') {
        throw new Error('No active browser tab was found.');
      }

      activeTabId.current = tab.id;
      let pageResponse: unknown;
      try {
        pageResponse = await browser.tabs.sendMessage(tab.id, { type: 'GET_PAGE_URL' });
      } catch (error) {
        console.debug('Could not read the active page URL:', error);
        if (request === requestId.current) {
          setPage({ tabId: tab.id, pageUrl: null, status: 'unavailable', error: null });
        }
        return;
      }
      if (request !== requestId.current) return;
      if (!isRecord(pageResponse) || typeof pageResponse.pageUrl !== 'string') {
        throw new Error('The active page returned an invalid URL.');
      }
      const pageUrl = new URL(pageResponse.pageUrl).href;
      setPage({ tabId: tab.id, pageUrl, status: 'checking', error: null });
      const response: unknown = await browser.runtime.sendMessage({
        target: 'background',
        type: 'page_index_status',
        pageUrl,
      });
      if (request !== requestId.current) return;
      if (!isRecord(response) || response.ok !== true || typeof response.indexed !== 'boolean') {
        throw new Error(
          isRecord(response) && typeof response.error === 'string'
            ? response.error
            : 'Could not check the page index.',
        );
      }
      setPage({
        tabId: tab.id,
        pageUrl,
        status: response.indexed ? 'indexed' : 'not-indexed',
        error: null,
      });
    } catch (error) {
      console.error('Failed to check the active page index:', error);
      if (request === requestId.current) {
        setPage({
          tabId: activeTabId.current,
          pageUrl: null,
          status: 'error',
          error: error instanceof Error ? error.message : 'Could not check the page index.',
        });
      }
    }
  }, []);

  useEffect(() => {
    const handleActivated = () => { void refresh(); };
    const handleUpdated = (tabId: number, changeInfo: { status?: string }) => {
      if (
        (activeTabId.current === null || tabId === activeTabId.current) &&
        (changeInfo.status === 'loading' || changeInfo.status === 'complete')
      ) {
        void refresh();
      }
    };
    const handleMessage = (message: unknown, sender: Browser.runtime.MessageSender) => {
      if (!isRecord(message) || message.target !== 'sidepanel') return;
      if (
        message.status === 'index_changed' ||
        message.status === 'index_cleared' ||
        (message.status === 'page_location_changed' &&
          sender.tab?.id === activeTabId.current)
      ) {
        void refresh();
      }
    };
    browser.tabs.onActivated.addListener(handleActivated);
    browser.tabs.onUpdated.addListener(handleUpdated);
    browser.runtime.onMessage.addListener(handleMessage);
    void refresh();

    return () => {
      requestId.current += 1;
      browser.tabs.onActivated.removeListener(handleActivated);
      browser.tabs.onUpdated.removeListener(handleUpdated);
      browser.runtime.onMessage.removeListener(handleMessage);
    };
  }, [refresh]);

  return page;
}
