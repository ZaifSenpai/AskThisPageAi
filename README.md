# Ask This Page AI

A Chrome side-panel reader that converts the current webpage's body content to
Markdown. Click the extension action icon to open the reader. The panel shows
the raw Markdown and a sanitized, formatted Markdown preview.

The content script runs on HTTP and HTTPS pages. Browser-internal and other
protected pages cannot be read.

## Development

- `npm install` installs dependencies.
- `npm run dev` starts the WXT development build.
- `npm run build` creates the Chrome extension in `.output/chrome-mv3`.

Load the generated extension directory as an unpacked extension in
`chrome://extensions`.
