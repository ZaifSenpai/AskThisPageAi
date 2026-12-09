# Ask This Page AI

A Chrome extension that is being built to support retrieval-augmented generation (RAG) over the current webpage. It extracts page content, converts it to Markdown, generates embeddings, and stores them locally for retrieval.

The content script runs on HTTP and HTTPS pages. Browser-internal and other protected pages cannot be read.

## Demo

Tested on [this article](https://www.guinnessworldrecords.com/news/2016/2/backflip-record-holder-and-pro-acrobat-compete-for-most-handsprings-in-a-minute-t-418654)

![Ask This Page AI side panel](./assets/demo.gif)

[Watch the complete demo on YouTube](https://www.youtube.com/watch?v=ZcZYL4GPpk8)

### Why

This extension explores the scope of implementing retrieval-augmented generation (RAG) directly within the browser, using IndexedDB to store embeddings locally and perform retrieval without relying on external servers.

## How It Works

The extension works by extracting the content of the current webpage, converting it to Markdown, and splitting it into chunks. These chunks are then embedded into vector representations and stored in an Orama vector index persisted to IndexedDB. When a user interacts with the chat UI, the extension retrieves relevant chunks from the index and provides them as context to the Gemini model for retrieval-augmented generation.

For each question, Gemini can request up to three additional context searches.
Duplicate chunks are omitted within each prompt; earlier chunks are still sent
again in subsequent prompts so Gemini can use the accumulated context.

## How is this made

This extension is built using GitHub Copilot to assist in generating code and implementing features efficiently with human guidance and strict oversight. It tries to follow best practices while leveraging AI to speed up development. Different skills are used, like modern-web-guidance, token-saver, wxt-browser-extensions and chrome-extensions for building and managing the agent assistance in the development process.

## Progress

### Completed

- [x] Extract webpage content, remove unnecessary tags, and convert it to
  Markdown.
- [x] Split Markdown into chunks and generate embeddings.
- [x] Store embeddings in an Orama vector index persisted to IndexedDB.
- [x] Build the chat UI in the side panel.
- [x] Integrate Gemini using `@google/genai`.
- [x] Connect RAG retrieval to Gemini chat.
- [x] Send recent chat history to the model.
- [x] Add new embeddings to database instead of replace old ones. So that previously indexed content is preserved.
- [x] Improve logic to index and show status in sidebar. Use proper labels.

### Pending

- [ ] AI sometimes does not ask about more context. Need to improve the logic to ensure it requests additional context when necessary.

## Development

- `npm install` installs dependencies.
- `npm run dev` starts the WXT development build.
- `npm run build` creates the Chrome extension in `.output/chrome-mv3`.
- `node --experimental-strip-types --experimental-test-module-mocks --test tests/*.test.ts`
  runs the chat retrieval tests (Node.js 22.15 or later).

Load the generated extension directory as an unpacked extension in
`chrome://extensions`.
