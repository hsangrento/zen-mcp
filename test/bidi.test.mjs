import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { BiDiClient, extractValue, ScriptExceptionError } from '../src/bidi.mjs';

test('extractValue unwraps nested BiDi types and throws on exceptions', () => {
  assert.equal(extractValue({ result: { type: 'string', value: 'ok' } }), 'ok');
  assert.equal(extractValue({ result: { type: 'number', value: 42 } }), 42);
  assert.equal(extractValue({ result: { type: 'boolean', value: false } }), false);
  assert.equal(extractValue({ result: { type: 'null' } }), null);
  assert.equal(extractValue({ result: { type: 'undefined' } }), undefined);
  assert.deepEqual(
    extractValue({
      result: {
        type: 'object',
        value: [
          ['a', { type: 'number', value: 1 }],
          ['list', { type: 'array', value: [{ type: 'string', value: 'x' }] }],
        ],
      },
    }),
    { a: 1, list: ['x'] }
  );

  assert.throws(
    () => extractValue({ type: 'exception', exceptionDetails: { text: 'ReferenceError: foo is not defined' } }),
    (err) => err instanceof ScriptExceptionError && /foo is not defined/.test(err.message)
  );
});

test('BiDiClient handles zombie session recovery and screenshot fallback', async () => {
  let sessionAttempts = 0;
  let ended = false;
  let screenshotCalls = 0;

  const wss = new WebSocketServer({ port: 0, path: '/session' });
  const { port } = wss.address();

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.method === 'session.new') {
        sessionAttempts++;
        if (sessionAttempts === 1) {
          ws.send(JSON.stringify({ id: msg.id, type: 'error', error: 'session not created', message: 'Maximum number of active sessions' }));
          return;
        }
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: { sessionId: 'sess-recovered' } }));
        return;
      }
      if (msg.method === 'browsingContext.getTree') {
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: { contexts: [{ context: 'ctx-1', url: 'https://example.com' }] } }));
        return;
      }
      if (msg.method === 'browsingContext.captureScreenshot') {
        screenshotCalls++;
        if (msg.params.format?.type === 'image/jpeg') {
          ws.send(JSON.stringify({ id: msg.id, type: 'error', error: 'invalid argument', message: 'format unsupported' }));
          return;
        }
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: { data: Buffer.from('PNGDATA').toString('base64') } }));
        return;
      }
      if (msg.method === 'session.end') {
        ended = true;
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: {} }));
      }
    });
  });

  const client = new BiDiClient({
    wsUrl: `ws://127.0.0.1:${port}/session`,
    port,
    reconnectBaseDelay: 50,
    logger: () => {},
  });

  try {
    await client.connect();
    assert.equal(client.sessionId, 'sess-recovered');
    assert.equal(sessionAttempts, 2);

    const shot = await client.screenshot({ format: 'jpeg', quality: 65 });
    assert.equal(screenshotCalls, 2);
    assert.equal(shot.mimeType, 'image/png');
    assert.equal(Buffer.from(shot.data, 'base64').toString(), 'PNGDATA');

    await client.disconnect();
    assert.equal(ended, true);
  } finally {
    await new Promise((r) => wss.close(r));
  }
});
