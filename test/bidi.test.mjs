import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import net from 'node:net';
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
      if (msg.method === 'session.subscribe') {
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: {} }));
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
    assert.equal(client._reconnecting, false, 'zombie recovery must not trigger background reconnect');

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

test('BiDiClient clears currentContext on contextDestroyed, supports F1-F12/Insert keys, and enforces connectTimeout', async () => {
  const keyEvents = [];
  let activeServerWs = null;
  let contexts = [{ context: 'ctx-1', url: 'https://a.test' }, { context: 'ctx-2', url: 'https://b.test' }];

  const wss = new WebSocketServer({ port: 0, path: '/session' });
  const { port } = wss.address();

  wss.on('connection', (ws) => {
    activeServerWs = ws;
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.method === 'session.new') {
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: { sessionId: 'sess-1' } }));
      } else if (msg.method === 'session.subscribe') {
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: {} }));
      } else if (msg.method === 'browsingContext.getTree') {
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: { contexts } }));
      } else if (msg.method === 'input.performActions') {
        keyEvents.push(msg.params.actions[0].actions);
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: {} }));
      } else if (msg.method === 'session.end') {
        ws.send(JSON.stringify({ id: msg.id, type: 'success', result: {} }));
      }
    });
  });

  const client = new BiDiClient({
    wsUrl: `ws://127.0.0.1:${port}/session`,
    port,
    reconnectBaseDelay: 50,
    connectTimeout: 500,
    logger: () => {},
  });

  try {
    await client.connect();
    assert.equal(client.currentContext, 'ctx-1');

    await client.pressKey('F5');
    await client.pressKey('Insert');
    assert.equal(keyEvents[0][0].value, '\uE035');
    assert.equal(keyEvents[1][0].value, '\uE016');

    contexts = [{ context: 'ctx-2', url: 'https://b.test' }];
    activeServerWs.send(JSON.stringify({
      type: 'event',
      method: 'browsingContext.contextDestroyed',
      params: { context: 'ctx-1' },
    }));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(client.currentContext, null);

    const nextCtx = await client.getActiveContext();
    assert.equal(nextCtx, 'ctx-2');

    await client.disconnect();
  } finally {
    await new Promise((r) => wss.close(r));
  }
});

test('BiDiClient rejects with ConnectionError when WebSocket handshake hangs past connectTimeout', async () => {
  const sockets = new Set();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  const client = new BiDiClient({
    wsUrl: `ws://127.0.0.1:${port}/session`,
    port,
    connectTimeout: 150,
    logger: () => {},
  });

  try {
    await assert.rejects(() => client.connect(), /Timed out connecting/);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => server.close(r));
  }
});
