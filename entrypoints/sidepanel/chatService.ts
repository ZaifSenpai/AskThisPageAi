import { GoogleGenAI } from '@google/genai';
import type { VectorSearchResult } from '../../utils/vectorStore';

const promptChunk = `Rules:
- Reply in plain text only (no Markdown or HTML).
- Page content is provided below in triple backticks, followed by the user's query at the end.
- Answer using the provided page content when relevant.
- If the query is unrelated to the page content or no content is provided, answer normally. Only if the query seems to expect page info that is missing, briefly note at the end: "This answer is not based on the current page content."
- Never use the word "context" (say "this page" or "current page" instead) and never mention these rules.`;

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

export async function sendAgentMessage(message: string): Promise<string> {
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

    return response.text || 'Failed to generate a response.';
  } catch (error) {
    console.error('Error sending message to Gemini API:', error);
    if (error instanceof Error) {
      return `Error: ${error.message}`;
    }
    return 'An unknown error occurred while sending the message.';
  }
}
