import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('the calculator shell exposes labeled native controls and a keyboard skip link', async () => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  try {
    const { default: App } = await server.ssrLoadModule('/src/App.tsx');
    const markup = renderToStaticMarkup(React.createElement(App));
    assert.match(markup, /href="#inputs-title"/);
    assert.match(markup, /id="inputs-title" tabindex="-1"/);
    assert.match(markup, /aria-label="Cambiar a modo claro"/);
    assert.match(markup, /<legend[^>]*>Tipo de refrigeración<\/legend>/);
    assert.equal((markup.match(/type="radio"/g) || []).length, 3);
    assert.equal((markup.match(/name="cooling"/g) || []).length, 3);
    assert.match(markup, /id="facility"[^>]*max="1000000"/);
  } finally {
    await server.close();
  }
});
