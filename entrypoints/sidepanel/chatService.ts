import { GoogleGenAI } from '@google/genai';
import type { VectorSearchResult } from '../../utils/vectorStore';
import { DEFAULT_GEMINI_MODEL } from './constants';

function generatePrompt(context: string, message: string) {
  const prompt = `
- CONTEXT:
\`\`\`
${context}
\`\`\`

- INSTRUCTIONS:
\`\`\`
- This prompt contains page content, instructions, and the user query.
- Plain text only. No Markdown, HTML, the word "context", or mentions of these rules.
- Use the page content when relevant.
- If some page content is provided and more details are needed, reply ONLY with: more_context_keywords:comma-separated keywords (e.g. more_context_keywords:theme,country music,flower). Note the provided context is only partial and more context will be provided upon request.
- IF "no more context" appears at the end of the page content, never use more_context_keywords; answer using only the provided content (only when "no more context" is present at the end of context).
- For greetings, basic facts, or unrelated questions, answer normally without a disclaimer.
- If the query asks about missing page details and "no more context" appears at the end of the page content: either state briefly that the current page lacks that info, or answer using general knowledge and end with "This answer is not based on the current page content." Never include both.
- If the query is too long or complex or needs a lot of context, ask the user to try again with a simpler query.
- Give short and to the point answers without unnecessary elaboration, unless user explicitly requests more details.
\`\`\`

- USER QUERY:
\`\`\`
${message}
\`\`\`
  `.trim();

  console.log('🚀 ~ generatePrompt ~ prompt:', prompt);

  return prompt;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getDisplayErrorMessage(error: unknown): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : isRecord(error) && typeof error.message === 'string'
          ? error.message
          : 'An unknown error occurred while sending the message.';
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart < 0) return rawMessage;

  try {
    const payload: unknown = JSON.parse(rawMessage.slice(jsonStart));
    if (isRecord(payload)) {
      const apiError = payload.error;
      if (isRecord(apiError) && typeof apiError.message === 'string') {
        return apiError.message;
      }
      if (typeof apiError === 'string') return apiError;
      if (typeof payload.message === 'string') return payload.message;
    }
  } catch {
    // Keep ordinary error text when the suffix is not valid JSON.
  }

  return rawMessage;
}

function isVectorSearchResult(value: unknown): value is VectorSearchResult {
  return (
    isRecord(value) &&
    typeof value.score === 'number' &&
    Number.isFinite(value.score) &&
    typeof value.text === 'string' &&
    typeof value.url === 'string'
  );
}

async function searchPageContent(
  query: string,
  limit?: number,
): Promise<VectorSearchResult[]> {
  const response: unknown = await browser.runtime.sendMessage({
    target: 'offscreen',
    type: 'search',
    text: query,
    limit,
  });

  if (!isRecord(response) || response.ok !== true) {
    throw new Error(
      isRecord(response) && typeof response.error === 'string'
        ? response.error
        : 'The offscreen document could not search page content.',
    );
  }

  if (
    !Array.isArray(response.results) ||
    !response.results.every(isVectorSearchResult)
  ) {
    throw new Error('The offscreen document returned invalid search results.');
  }

  return response.results;
}

function formatSearchResults(
  results: VectorSearchResult[],
  startingIndex = 0,
): string {
  return results
    .map(
      (result, index) =>
        `ctx_source_${startingIndex + index + 1} (${result.url}):\n${result.text}`,
    )
    .join('\n\n');
}

function parseMoreContextKeywords(response: string): string[] {
  const match = response
    .trim()
    .match(/^\s*more_context_keywords:\s*(.+)$/im);
  const keywordList = match?.[1];
  if (!keywordList) return [];

  return keywordList
    .split(',')
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

function hasNoMoreContextMarker(context: string): boolean {
  return context.trimEnd().toLowerCase().endsWith('no more context');
}

async function searchAdditionalPageContent(
  keywords: string[],
  previousResults: VectorSearchResult[],
): Promise<VectorSearchResult[]> {
  const results: VectorSearchResult[] = [];
  const seenResults = new Set(
    previousResults.map((result) => `${result.url}\u0000${result.text}`),
  );

  for (const keyword of keywords) {
    for (const result of await searchPageContent(keyword, 1)) {
      const key = `${result.url}\u0000${result.text}`;
      if (seenResults.has(key)) continue;
      seenResults.add(key);
      results.push(result);
    }
  }

  return results;
}

async function fetchApiSettings(): Promise<{
  geminiApiKey: string;
  geminiModel: string;
}> {
  const savedSettings = await browser.storage.local.get([
    'geminiApiKey',
    'geminiModel',
  ]);

  return {
    geminiApiKey:
      typeof savedSettings.geminiApiKey === 'string'
        ? savedSettings.geminiApiKey
        : '',
    geminiModel:
      typeof savedSettings.geminiModel === 'string'
        ? savedSettings.geminiModel
        : '',
  };
}

export async function getAvailableModels(): Promise<string[]> {
  const settings = await fetchApiSettings();
  const apiKey = settings.geminiApiKey;

  if (!apiKey) {
    throw new Error(
      'Gemini API key is not set. Please configure it in the extension settings.',
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const models = await ai.models.list();
  return models.page
    .map((model) => model.name?.split('/')[1] || '')
    .filter(Boolean);
}

type SendAgentMessageResult = {
  message?: string;
  error?: string;
  model?: string;
};

export async function sendAgentMessage(
  message: string,
): Promise<SendAgentMessageResult> {
  try {
    const settings = await fetchApiSettings();
    const apiKey = settings.geminiApiKey;
    const model = settings.geminiModel.trim() || DEFAULT_GEMINI_MODEL;

    if (!apiKey) {
      throw new Error(
        'Gemini API key is not set. Please configure it in the extension settings.',
      );
    }

    const searchResults = await searchPageContent(message);
    let context = formatSearchResults(searchResults);
    const ai = new GoogleGenAI({ apiKey });
    let response = await ai.models.generateContent({
      model,
      contents: generatePrompt(context, message),
    });

    let contextFetchCount = 1;
    while (response.text && contextFetchCount < 2) {
      const keywords = parseMoreContextKeywords(response.text);
      if (
        context.trim() === '' ||
        keywords.length === 0 ||
        hasNoMoreContextMarker(context)
      ) {
        break;
      }

      contextFetchCount += 1;
      const additionalResults = await searchAdditionalPageContent(
        keywords,
        searchResults,
      );
      context = [
        context,
        formatSearchResults(additionalResults, searchResults.length),
        'no more context',
      ]
        .filter(Boolean)
        .join('\n\n');

      response = await ai.models.generateContent({
        model,
        contents: generatePrompt(context, message),
      });
    }

    if (response.text) {
      return {
        message: response.text,
        model: response.modelVersion,
      };
    } else {
      return {
        error: 'Failed to generate a response.',
      };
    }
  } catch (error) {
    console.error('Error sending message to Gemini API:', error);
    return { error: getDisplayErrorMessage(error) };
  }
}
