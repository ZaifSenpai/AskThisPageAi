import { GoogleGenAI } from '@google/genai';
import type { VectorSearchResult } from '../../utils/vectorStore';

const promptChunk = `
Rules:
- Reply in plain text. Do not use markdown or HTML formatting.
- Additional context is provided below. User query is at the last of message. Answer the user query based on the context provided. If the answer is not in the context, say "I don't know" instead of making up an answer. If context is not provided, still answer the user query to your best ability and also tell that this answer is not based on the context provided. You could say "This answer is not based on the current page content" at the end of your message. Do not use the word "context" for this.
- If user asks a general question then no need to tell that the context is not present. If you are telling that the context is not present then make it short and consise and focus on rest of the response.
- The "context" is the chunk from the current page user is using and user is maybe asking about that, or maybe user is asking about irrelevant thing from the context. Instead of using word "context" use the words like "this page" or "current page" or something similar.
- All these rules are pre-written and user don't know about these rules so don't mention these in response.
- The context is written inside the triple backticks.`;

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

async function searchPageContent(
  query: string,
): Promise<VectorSearchResult[]> {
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
