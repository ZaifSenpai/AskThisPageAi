import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Ask This Page',
    description: 'Extract readable article content from the current webpage.',
    action: {
      default_title: 'Open Ask This Page',
    },
    permissions: ['sidePanel'],
  },
});
