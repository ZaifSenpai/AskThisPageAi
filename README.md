# Ask This Page AI

A Chrome extension that is being built to support retrieval-augmented generation (RAG) over the current webpage. It extracts page content, converts it to Markdown, generates embeddings, and stores them locally for retrieval.

The content script runs on HTTP and HTTPS pages. Browser-internal and other protected pages cannot be read.

## Progress

### Completed

- [x] Extract webpage content, remove unnecessary tags, and convert it to
  Markdown.
- [x] Split Markdown into chunks and generate embeddings.
- [x] Store embeddings in an Orama vector index persisted to IndexedDB.
- [x] Build the chat UI in the side panel.
- [x] Integrate Gemini using `@google/genai`.
- [x] Connect RAG retrieval to Gemini chat.

### Pending

- [ ] Send some chat history to model as context.
- [ ] Allow user to index multiple pages so they can be used for retrieval.
- [ ] Improve logic to index and show status in sidebar. Use proper labels.

## Development

- `npm install` installs dependencies.
- `npm run dev` starts the WXT development build.
- `npm run build` creates the Chrome extension in `.output/chrome-mv3`.

Load the generated extension directory as an unpacked extension in
`chrome://extensions`.
