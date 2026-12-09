import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

import type {
  ArticleResponse,
  ExtractArticleMessage,
} from '../../utils/article-messaging';

interface FallbackContent {
  html: string;
  textLength: number;
  isSemantic: boolean;
}

function isExtractArticleMessage(
  value: unknown,
): value is ExtractArticleMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === 'EXTRACT_ARTICLE'
  );
}

function getFallbackContent(documentClone: Document): FallbackContent {
  const semanticContent = [
    ...documentClone.querySelectorAll<HTMLElement>(
      'main, [role="main"], article, [role="article"]',
    ),
  ]
    .filter((element) => (element.textContent?.trim().length ?? 0) > 0)
    .sort(
      (left, right) =>
        (right.textContent?.trim().length ?? 0) -
        (left.textContent?.trim().length ?? 0),
    )[0];
  const contentRoot = semanticContent ?? documentClone.body;

  if (!contentRoot) return { html: '', textLength: 0, isSemantic: false };

  contentRoot
    .querySelectorAll(
      'script, style, noscript, template, link, meta, iframe, object, embed, svg, canvas, nav, footer, [role="navigation"], [role="contentinfo"], [role="banner"]',
    )
    .forEach((element) => element.remove());

  return {
    html: contentRoot.innerHTML.trim(),
    textLength: contentRoot.textContent?.trim().length ?? 0,
    isSemantic: semanticContent !== undefined,
  };
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: "manifest",
  main(ctx) {
    const markdownConverter = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
    });
    markdownConverter.use(gfm);

    ctx.addEventListener(window, 'wxt:locationchange', () => {
      void browser.runtime.sendMessage({
        target: 'sidepanel',
        status: 'page_location_changed',
      }).catch((error: unknown) => {
        console.debug('Could not notify the side panel of page navigation:', error);
      });
    });

    browser.runtime.onMessage.addListener(
      (message: unknown, _sender, sendResponse) => {
        if (
          typeof message === 'object' &&
          message !== null &&
          'type' in message &&
          message.type === 'GET_PAGE_URL'
        ) {
          sendResponse({ pageUrl: window.location.href });
          return;
        }
        if (!isExtractArticleMessage(message)) return;

        const article = new Readability(
          document.cloneNode(true) as Document,
        ).parse();
        const readabilityHtml = article?.content?.trim() ?? '';
        const hasSemanticContent = Boolean(
          document.querySelector(
            'main, [role="main"], article, [role="article"]',
          ),
        );
        const fallbackDocument =
          !readabilityHtml || hasSemanticContent
            ? (document.cloneNode(true) as Document)
            : null;
        const fallbackContent = fallbackDocument
          ? getFallbackContent(fallbackDocument)
          : null;
        const readabilityTextLength =
          article?.textContent?.trim().length ?? 0;
        const useFallback =
          !readabilityHtml ||
          Boolean(
            fallbackContent?.isSemantic &&
              fallbackContent.textLength > readabilityTextLength * 1.25 &&
              fallbackContent.textLength - readabilityTextLength >= 250,
          );
        const contentHtml = useFallback
          ? (fallbackContent?.html ?? '')
          : readabilityHtml;
        const articleContent = contentHtml
          ? markdownConverter.turndown(contentHtml).trim()
          : '';

        if (!articleContent) {
          sendResponse({
            ok: false,
            error: 'Could not extract readable content from this page.',
          } satisfies ArticleResponse);
          return;
        }

        const title = (
          (useFallback ? fallbackDocument?.title : article?.title) ||
          article?.title ||
          fallbackDocument?.title ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        const markdown = title
          ? `# ${title}\n\n${articleContent}`
          : articleContent;

        sendResponse({
          ok: true,
          markdown,
          pageUrl: window.location.href,
        } satisfies ArticleResponse);
      },
    );
  },
});
