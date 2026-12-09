# Ask This Page AI

A Chrome extension that answers questions using indexed web pages and Gemini. It generates embeddings and searches a local vector index in the browser.

This project explores retrieval-augmented generation (RAG) in a Chrome extension environment.

## Demo

![Ask This Page AI side panel](./assets/demo.gif)

[Watch the complete demo](https://www.youtube.com/watch?v=ZcZYL4GPpk8)

## Features

- Extract readable page content and index it for retrieval.
- Keep multiple pages indexed; re-indexing replaces only the current URL's data.
- Chat with Gemini using retrieved passages and recent conversation history.
- Choose a Gemini model, inspect local database usage, and clear indexed pages
  or chat history separately.

## Architecture

```text
Web page -> Readability -> Markdown -> chunks
    -> Transformers.js embedding worker -> Orama index -> IndexedDB
    -> local retrieval -> Gemini -> side-panel chat
```

The extension uses WXT, React, TypeScript, Mozilla Readability, Transformers.js, Orama, and the Gemini API. An offscreen document coordinates indexing and retrieval; the embedding worker runs `Xenova/all-MiniLM-L6-v2` in the browser. The index is persisted locally, and exact URL matching limits re-indexing to the selected page.

Gemini can request up to three additional searches per question. Retrieval searches the local index, which may contain content from multiple pages.

## Privacy and limitations

- A Gemini API key is required and is stored in the extension's local storage.
- Indexed page content and chat history are stored locally. Questions, recent chat history, and retrieved passages, including their source URLs, are sent to Google Gemini when generating an answer. Model listing also contacts Google using the API key.
- Content extraction runs on HTTP and HTTPS pages; browser-internal and other protected pages cannot be read.
- The extension requests unlimited storage for locally indexed content and declares its bundled WebAssembly resources as accessible to all web URLs.
- Additional context retrieval depends on the model requesting it and may not always find all relevant information.

## Development

Requires Node.js 22.15 or later.

```sh
npm install
npm run dev
npm run compile
npm test
npm run build
```

The Chrome build is generated in `.output/chrome-mv3`. It is approximately 73 MB, largely due to the bundled embedding worker. The test suite runs without browser automation.

## License

See [LICENSE](./LICENSE) for the project's license and its additional AI-training restrictions.

This project was developed with GitHub Copilot assistance under human guidance.
