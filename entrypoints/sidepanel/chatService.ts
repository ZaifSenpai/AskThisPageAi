import { GoogleGenAI } from '@google/genai';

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

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model,
      contents: message,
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
