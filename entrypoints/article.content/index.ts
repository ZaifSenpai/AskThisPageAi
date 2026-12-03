import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

import type {
  ArticleResponse,
  ExtractArticleMessage,
} from '../../utils/article-messaging';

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

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: "manifest",
  main() {
    const markdownConverter = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
    });
    markdownConverter.use(gfm);

    browser.runtime.onMessage.addListener(
      (message: unknown, _sender, sendResponse) => {
        if (!isExtractArticleMessage(message)) return;

        const pageBody = document.body?.cloneNode(true) as HTMLElement | undefined;
        pageBody
          ?.querySelectorAll(
            'script, style, noscript, template, link, meta, iframe, object, embed',
          )
          .forEach((element) => element.remove());

        const markdown = markdownConverter
          .turndown(pageBody?.innerHTML ?? '')
          .trim();

        if (!markdown) {
          sendResponse({
            ok: false,
            error: 'This page does not contain any content.',
          } satisfies ArticleResponse);
          return;
        }

        sendResponse({
          ok: true,
          markdown,
          pageUrl: window.location.href,
        } satisfies ArticleResponse);
      },
    );
  },
});
