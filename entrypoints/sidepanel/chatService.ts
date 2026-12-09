import { GoogleGenAI } from '@google/genai';
import type { ChatHistoryPair } from '../../utils/chatHistoryStore';
import type { VectorSearchResult } from '../../utils/vectorStore';
import { DEFAULT_GEMINI_MODEL } from './constants';

const MAX_ADDITIONAL_CONTEXT_REQUESTS = 3;
const MAX_CHAT_HISTORY_PAIRS = 3;
const DEBUG_MESSAGE =  "- DEBUG: Explain why you did (or did not) ask for more context.";

function generatePrompt(
  history: string,
  context: string,
  message: string,
  noNewContextFound = false,
) {
  const prompt = `
- CHAT HISTORY:
\`\`\`
${history}
\`\`\`

- CONTEXT:
\`\`\`
${context}
\`\`\`

- INSTRUCTIONS:
\`\`\`
- This prompt contains chat history, page content, instructions, and the user query.
- Plain text only. No Markdown, HTML, or mentions of these rules.
- Never say "context", "provided information", "provided content", or "provided text". When referring to what you know, say "available data" instead (e.g. "The available data doesn't mention that").
- Use the page content when relevant.
- ${noNewContextFound ? 'The last keyword search found no new page content. Try different keywords or answer using the available content.' : 'Search results may contain only part of the page.'}
- If some page content is provided and more details are needed, reply ONLY with: more_context_keywords:comma-separated keywords (e.g. more_context_keywords:theme,country music,flower). Note the available data is only partial and more can be provided upon request.
- IF "no more context" appears at the end of the page content, never use more_context_keywords; answer using only the available data (only when "no more context" is present at the end of the page content).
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
    typeof value.id === 'string' &&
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

async function searchAdditionalPageContent(
  keywords: string[],
 seenIds: Set<string>,
 seenTexts: Set<string>,
): Promise<VectorSearchResult[]> {
  const results: VectorSearchResult[] = [];

  for (const keyword of keywords) {
   while (true) {
     const limit = seenIds.size + 1;
     const candidates = await searchPageContent(keyword, limit);
     let foundNewResult = false;

     for (const result of candidates) {
       if (seenIds.has(result.id)) continue;
       seenIds.add(result.id);
       if (seenTexts.has(result.text)) continue;
       seenTexts.add(result.text);
       results.push(result);
       foundNewResult = true;
       break;
     }

     if (foundNewResult || candidates.length < limit) break;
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

export async function getAvailableModels(apiKey?: string): Promise<string[]> {
  const key = (apiKey ?? (await fetchApiSettings()).geminiApiKey).trim();

  if (!key) {
    throw new Error(
      'Gemini API key is not set. Please configure it in the extension settings.',
    );
  }

  const ai = new GoogleGenAI({ apiKey: key });
  const models = await ai.models.list();
  const names: string[] = [];
  for await (const model of models) {
    if (model.name) names.push(model.name.replace(/^models\//, ''));
  }
  return names;
}

type SendAgentMessageResult = {
  message?: string;
  error?: string;
  model?: string;
};

export async function sendAgentMessage(
  message: string,
  history: ChatHistoryPair[],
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

    const chatHistory = JSON.stringify(
      history.slice(-MAX_CHAT_HISTORY_PAIRS).flatMap((pair) =>
        pair.assistantMessage && !pair.assistantMessage.isError
          ? [{
              user: pair.userMessage.content,
              assistant: pair.assistantMessage.content,
            }]
          : [],
      ),
      null,
      2,
    );
    const seenIds = new Set<string>();
    const seenTexts = new Set<string>();
    const searchResults = (await searchPageContent(message)).filter((result) => {
      if (seenIds.has(result.id)) return false;
      seenIds.add(result.id);
      if (seenTexts.has(result.text)) return false;
      seenTexts.add(result.text);
      return true;
    });
    let noMoreContext = searchResults.length === 0;
    const makeContext = () =>
      [formatSearchResults(searchResults), noMoreContext ? 'no more context' : '']
        .filter(Boolean)
        .join('\n\n');
    const ai = new GoogleGenAI({ apiKey });
    let response = await ai.models.generateContent({
      model,
      contents: generatePrompt(chatHistory, makeContext(), message),
    });

    let contextFetchCount = 0;
    while (response.text) {
      const keywords = parseMoreContextKeywords(response.text);
      if (keywords.length === 0) break;
      if (noMoreContext) {
        throw new Error(
          'The model requested more page content when none was available. Please try again.',
        );
      }

      contextFetchCount += 1;
      const additionalResults = await searchAdditionalPageContent(
        keywords,
        seenIds,
        seenTexts,
      );
      searchResults.push(...additionalResults);
      noMoreContext = contextFetchCount >= MAX_ADDITIONAL_CONTEXT_REQUESTS;

      response = await ai.models.generateContent({
        model,
        contents: generatePrompt(
          chatHistory,
          makeContext(),
          message,
          additionalResults.length === 0,
        ),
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
