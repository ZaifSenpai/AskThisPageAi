export interface ExtractArticleMessage {
  type: 'EXTRACT_ARTICLE';
}

export type ArticleResponse =
  | { ok: true; markdown: string; pageUrl: string }
  | { ok: false; error: string };

export function isArticleResponse(value: unknown): value is ArticleResponse {
  if (typeof value !== 'object' || value === null || !('ok' in value)) {
    return false;
  }

  if (value.ok === true) {
    return (
      'markdown' in value &&
      typeof value.markdown === 'string' &&
      value.markdown.trim() !== '' &&
      'pageUrl' in value &&
      typeof value.pageUrl === 'string' &&
      value.pageUrl.trim() !== ''
    );
  }

  return (
    value.ok === false &&
    'error' in value &&
    typeof value.error === 'string'
  );
}
