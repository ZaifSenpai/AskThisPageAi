import { GoogleGenAI } from '@google/genai';
import type { VectorSearchResult } from '../../utils/vectorStore';

const promptChunk = `Rules:
- Plain text only. No Markdown, HTML, the word "context", or mentions of these rules.
- Input order: page content in triple backticks, then the user query.
- Use the page content when relevant.
- For greetings, basic facts, or unrelated questions, answer normally without a disclaimer.
- Only if the query asks about or expects page details that are missing or absent, end with: "This answer is not based on the current page content."`;

function generatePrompt(context: string, message: string) {
  return `
${promptChunk}

Context:
\`\`\`
${context}
\`\`\`

User query:
\`\`\`
${message}
\`\`\`
  `.trim();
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

async function searchPageContent(query: string): Promise<VectorSearchResult[]> {
  const response: unknown = await browser.runtime.sendMessage({
    target: 'offscreen',
    type: 'search',
    text: query,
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

async function fetchApiSettings(): Promise<{
  geminiApiKey: string;
  geminiModel: string;
}> {
  const savedSettings = await browser.storage.local.get([
    'geminiApiKey',
    'geminiModel',
  ]);

  return {
    geminiApiKey: (savedSettings.geminiApiKey as string | undefined) || '',
    geminiModel: (savedSettings.geminiModel as string | undefined) || '',
  };
}

export async function getAvailableModels(): Promise<string[]> {
  try {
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
  } catch (error) {
    console.error('Error fetching available models from Gemini API:', error);
    return [];
  }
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
    const model = settings.geminiModel || 'gemini-1.5-t';

    if (!apiKey) {
      throw new Error(
        'Gemini API key is not set. Please configure it in the extension settings.',
      );
    }

    if (!model) {
      throw new Error(
        'Gemini model is not set. Please configure it in the extension settings.',
      );
    }

    const searchResults = await searchPageContent(message);
    const context = searchResults
      .map(
        (result, index) =>
          `Source ${index + 1} (${result.url}):\n${result.text}`,
      )
      .join('\n\n');
    const ai = new GoogleGenAI({ apiKey });
    const prompt = generatePrompt(context, message);
    console.log('🚀 ~ sendAgentMessage ~ prompt:', prompt);

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
    });

    if (response.text) {
      return {
        message: response.text || '',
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
