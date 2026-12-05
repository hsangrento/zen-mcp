import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

function encodeBidiValue(val) {
  if (val === null) return { type: 'null' };
  if (val === undefined) return { type: 'undefined' };
  if (typeof val === 'string') return { type: 'string', value: val };
  if (typeof val === 'number') return { type: 'number', value: val };
  if (typeof val === 'boolean') return { type: 'boolean', value: val };
  if (Array.isArray(val)) return { type: 'array', value: val.map(encodeBidiValue) };
  if (typeof val === 'object') {
    return {
      type: 'object',
      value: Object.entries(val).map(([k, v]) => [k, encodeBidiValue(v)]),
    };
  }
  return { type: 'string', value: String(val) };
}

function createMockZenServer() {
  const state = {
    sessionEnded: false,
    activatedContexts: [],
    pointerClicks: [],
    keyActions: [],
    screenshotParams: [],
    waitForCalls: 0,
    activeContext: 'ctx-0',
    tabs: [
      { context: 'ctx-0', url: 'https://app.example.com/login', title: 'App Login' },
      { context: 'ctx-1', url: 'https://docs.example.com/guide', title: 'Zen Guide' },
    ],
    modalOpen: false,
    emailValue: '',
  };

  const wss = new WebSocketServer({ port: 0, path: '/session' });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const reply = (result) => ws.send(JSON.stringify({ id: msg.id, type: 'success', result }));

      if (msg.method === 'session.new') {
        return reply({ sessionId: 'mock-session-1' });
      }
      if (msg.method === 'session.subscribe') {
        return reply({});
      }
      if (msg.method === 'session.end') {
        state.sessionEnded = true;
        return reply({});
      }
      if (msg.method === 'browsingContext.getTree') {
        return reply({
          contexts: state.tabs.map((t) => ({ context: t.context, url: t.url, children: [] })),
        });
      }
      if (msg.method === 'browsingContext.activate') {
        state.activatedContexts.push(msg.params.context);
        return reply({});
      }
      if (msg.method === 'browsingContext.navigate') {
        const tab = state.tabs.find((t) => t.context === msg.params.context);
        if (tab) {
          tab.url = msg.params.url;
          tab.title = `Loaded ${new URL(msg.params.url).hostname}`;
        }
        return reply({ navigation: 'nav-1' });
      }
      if (msg.method === 'browsingContext.create') {
        const ctx = `ctx-${state.tabs.length}`;
        state.tabs.push({ context: ctx, url: 'about:blank', title: '' });
        return reply({ context: ctx });
      }
      if (msg.method === 'browsingContext.close') {
        state.tabs = state.tabs.filter((t) => t.context !== msg.params.context);
        return reply({});
      }
      if (msg.method === 'browsingContext.captureScreenshot') {
        state.screenshotParams.push(msg.params);
        return reply({ data: Buffer.from('FAKEJPEG').toString('base64') });
      }
      if (msg.method === 'input.performActions') {
        const first = msg.params.actions?.[0];
        if (first?.type === 'pointer') {
          state.pointerClicks.push(first.actions);
          state.modalOpen = true;
        } else if (first?.type === 'key') {
          state.keyActions.push(first.actions);
        }
        return reply({});
      }
      if (msg.method === 'script.evaluate') {
        const tab = state.tabs.find((t) => t.context === msg.params.target.context);
        const expr = msg.params.expression;
        if (expr === 'document.title') {
          return reply({ type: 'success', result: encodeBidiValue(tab?.title || '') });
        }
        if (expr === 'throw new Error("boom")') {
          return reply({ type: 'exception', exceptionDetails: { text: 'Error: boom' } });
        }
        if (expr === 'const a = 2; return a * 3;') {
          return reply({ type: 'exception', exceptionDetails: { text: 'SyntaxError: return not in function' } });
        }
        if (expr === '(async () => { const a = 2; return a * 3; })()') {
          return reply({ type: 'success', result: encodeBidiValue(6) });
        }
        if (expr === '"a;b"') {
          return reply({ type: 'success', result: encodeBidiValue('a;b') });
        }
        if (expr === 'big') {
          return reply({ type: 'success', result: encodeBidiValue('Z'.repeat(2000)) });
        }
        return reply({ type: 'success', result: encodeBidiValue('ok') });
      }
      if (msg.method === 'script.callFunction') {
        const fn = msg.params.functionDeclaration || '';
        const args = (msg.params.arguments || []).map((a) => a.value);
        const tab = state.tabs.find((t) => t.context === msg.params.target.context) || state.tabs[0];

        if (fn.includes('readyState')) {
          return reply({ type: 'success', result: encodeBidiValue({ title: tab.title, url: tab.url, readyState: 'complete' }) });
        }
        if (fn.includes('selectorMap')) {
          const elements = [
            { ref: 'e1', tag: 'input', type: 'email', label: 'Email', value: state.emailValue },
            { ref: 'e2', tag: 'button', text: 'Sign in' },
          ];
          if (state.modalOpen) {
            elements.push({ ref: 'e3', tag: 'button', text: 'Confirm 2FA' });
          }
          return reply({
            type: 'success',
            result: encodeBidiValue({
              title: tab.title,
              url: tab.url,
              filter: args[0],
              viewportOnly: args[2],
              totalMatched: elements.length,
              count: elements.length,
              elements,
            }),
          });
        }
        if (fn.includes("mode: 'pointer'")) {
          const [ref, sel] = args;
          if (sel === '#missing' || ref === 'e99') {
            return reply({ type: 'success', result: encodeBidiValue({ error: `Element not found: ${ref || sel}` }) });
          }
          return reply({ type: 'success', result: encodeBidiValue({ ok: true, mode: 'pointer', x: 120, y: 240, tag: 'button', label: 'Sign in' }) });
        }
        if (fn.includes('el.isContentEditable')) {
          const [ref, sel, val] = args;
          if (ref === 'e99') return reply({ type: 'success', result: encodeBidiValue({ error: 'Stale or unknown ref: e99' }) });
          state.emailValue = val;
          return reply({ type: 'success', result: encodeBidiValue({ ok: true, value: val }) });
        }
        if (fn.includes('Element is not a <select>')) {
          return reply({ type: 'success', result: encodeBidiValue({ ok: true, selected: 'tr', text: 'Turkey' }) });
        }
        if (fn.includes('aria-checked')) {
          return reply({ type: 'success', result: encodeBidiValue({ ok: true, checked: Boolean(args[2]) }) });
        }
        if (fn.includes('window.scrollBy')) {
          return reply({ type: 'success', result: encodeBidiValue({ ok: true, scrollY: 600, maxY: 1200, percent: 50 }) });
        }
        if (fn.includes('Element has zero size')) {
          return reply({ type: 'success', result: encodeBidiValue({ x: 10, y: 20, width: 200, height: 80 }) });
        }
        if (fn.includes("querySelector('main, article")) {
          return reply({
            type: 'success',
            result: encodeBidiValue({
              title: tab.title,
              url: tab.url,
              text: 'Main heading\n\n\n\nBody paragraph content for testing.',
            }),
          });
        }
        if (fn.includes('allOpts.slice')) {
          return reply({
            type: 'success',
            result: encodeBidiValue([
              { ref: 'e1', tag: 'input', type: 'email', name: 'email', label: 'Email' },
              { ref: 'e2', tag: 'select', name: 'country', totalOptions: 195 },
            ]),
          });
        }
        if (fn.includes('MutationObserver')) {
          state.waitForCalls++;
          const [text, sel] = args;
          if (text === 'NEVER_APPEARS' || sel === '.never') {
            return reply({ type: 'success', result: encodeBidiValue({ found: false, elapsedMs: 120 }) });
          }
          return reply({ type: 'success', result: encodeBidiValue({ found: true, elapsedMs: 15 }) });
        }
        if (fn.includes('const __code =')) {
          const match = fn.match(/const __code = (".*");/);
          const code = match ? JSON.parse(match[1]) : '';
          if (code === 'throw new Error("boom")') {
            return reply({ type: 'exception', exceptionDetails: { text: 'Error: boom' } });
          }
          if (code === '"a;b"') {
            return reply({ type: 'success', result: encodeBidiValue('a;b') });
          }
          if (code === 'big') {
            return reply({ type: 'success', result: encodeBidiValue('Z'.repeat(2000)) });
          }
          return reply({ type: 'success', result: encodeBidiValue({ evaluated: code }) });
        }
        return reply({ type: 'success', result: encodeBidiValue(null) });
      }
    });
  });

  return { wss, state, port: wss.address().port };
}

test('Full MCP stdio E2E workflow: low-token snapshots, diff, refs, batch, errors, and clean shutdown', async () => {
  const mock = createMockZenServer();
  const shotPath = join(tmpdir(), `zen-mcp-test-${Date.now()}.jpg`);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['server.mjs'],
    cwd: process.cwd(),
    env: { ...process.env, ZEN_DEBUG_PORT: String(mock.port) },
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });

  try {
    await client.connect(transport);

    const { tools } = await client.listTools();
    assert.ok(tools.length >= 20);
    const batchTool = tools.find((t) => t.name === 'zen_batch');
    assert.ok(batchTool);
    const stepProps = batchTool.inputSchema.properties.steps.items.properties;
    assert.ok(stepProps.wait && stepProps.submit && stepProps.synthetic && stepProps.state);
    const pagesRes = await client.callTool({ name: 'zen_list_pages', arguments: { query: 'Guide' } });
    assert.match(pagesRes.content[0].text, /\[1\]  Zen Guide \| https:\/\/docs\.example\.com\/guide/);
    assert.doesNotMatch(pagesRes.content[0].text, /App Login/);

    const selRes = await client.callTool({ name: 'zen_select_page', arguments: { query: 'Login' } });
    assert.match(selRes.content[0].text, /Selected \[0\] App Login/);
    assert.ok(mock.state.activatedContexts.includes('ctx-0'));

    const snap1 = await client.callTool({ name: 'zen_snapshot', arguments: {} });
    assert.match(snap1.content[0].text, /\[e1\] input\[email\] "Email"/);
    assert.match(snap1.content[0].text, /\[e2\] btn "Sign in"/);

    const diffSame = await client.callTool({ name: 'zen_snapshot', arguments: { diff: true } });
    assert.match(diffSame.content[0].text, /No visible changes/);

    const clickRes = await client.callTool({ name: 'zen_click', arguments: { ref: 'e2' } });
    assert.equal(clickRes.isError, undefined);
    assert.match(clickRes.content[0].text, /Clicked \[e2\] "Sign in"/);
    assert.equal(mock.state.pointerClicks.length, 1);

    const diffAfterClick = await client.callTool({ name: 'zen_snapshot', arguments: { diff: true } });
    assert.match(diffAfterClick.content[0].text, /\+ \[e3\] btn "Confirm 2FA"/);
    assert.doesNotMatch(diffAfterClick.content[0].text, /Sign in/);

    const missingClick = await client.callTool({ name: 'zen_click', arguments: { selector: '#missing' } });
    assert.equal(missingClick.isError, true);
    assert.match(missingClick.content[0].text, /Element not found/);
    assert.doesNotMatch(missingClick.content[0].text, /Applications\/Zen/);

    const fillRes = await client.callTool({ name: 'zen_fill', arguments: { ref: 'e1', value: 'hasan@test.dev', submit: true } });
    assert.match(fillRes.content[0].text, /Filled \[e1\] \+ Enter/);
    assert.equal(mock.state.keyActions.length, 1);

    const shotFileRes = await client.callTool({
      name: 'zen_screenshot',
      arguments: { ref: 'e2', format: 'jpeg', quality: 60, savePath: shotPath },
    });
    assert.equal(shotFileRes.content[0].type, 'text');
    assert.match(shotFileRes.content[0].text, /Saved screenshot \(image\/jpeg/);
    const written = await readFile(shotPath);
    assert.equal(written.toString(), 'FAKEJPEG');
    assert.equal(mock.state.screenshotParams[0].format.type, 'image/jpeg');
    assert.equal(mock.state.screenshotParams[0].clip.width, 200);

    const batchRes = await client.callTool({
      name: 'zen_batch',
      arguments: {
        steps: [
          { action: 'fill', ref: 'e1', value: 'batch@test.dev' },
          { action: 'select', ref: 'e2', value: 'Turkey' },
          { action: 'scroll', direction: 'down', amount: 600 },
        ],
        snapshot: 'compact',
      },
    });
    assert.equal(batchRes.isError, undefined);
    assert.match(batchRes.content[0].text, /1\. \[OK\] Filled \[e1\]/);
    assert.match(batchRes.content[0].text, /3\. \[OK\] Scrolled \(50%/);
    assert.match(batchRes.content[0].text, /# App Login/);

    const waitOk = await client.callTool({ name: 'zen_wait_for', arguments: { text: 'Welcome', timeout: 1000 } });
    assert.equal(waitOk.isError, undefined);
    assert.equal(mock.state.waitForCalls, 1);

    const waitTimeout = await client.callTool({ name: 'zen_wait_for', arguments: { text: 'NEVER_APPEARS', timeout: 200 } });
    assert.equal(waitTimeout.isError, true);

    const evalSemi = await client.callTool({ name: 'zen_evaluate', arguments: { script: '"a;b"' } });
    assert.equal(evalSemi.content[0].text, 'a;b');

    const evalMulti = await client.callTool({ name: 'zen_evaluate', arguments: { script: 'const a = 2; return a * 3;' } });
    assert.equal(evalMulti.content[0].text, '6');

    const evalCap = await client.callTool({ name: 'zen_evaluate', arguments: { script: 'big', maxChars: 200 } });
    assert.match(evalCap.content[0].text, /truncated 1800 chars/);

    const evalErr = await client.callTool({ name: 'zen_evaluate', arguments: { script: 'throw new Error("boom")' } });
    assert.equal(evalErr.isError, true);
    assert.match(evalErr.content[0].text, /boom/);

    const navBare = await client.callTool({ name: 'zen_navigate', arguments: { url: 'example.org/docs', snapshot: true } });
    assert.match(navBare.content[0].text, /https:\/\/example\.org\/docs/);
    assert.match(navBare.content[0].text, /\[e1\]/);

    const textRes = await client.callTool({ name: 'zen_get_page_text', arguments: { maxChars: 200 } });
    assert.match(textRes.content[0].text, /Main heading\n\nBody paragraph/);

    const formRes = await client.callTool({ name: 'zen_get_form_fields', arguments: {} });
    assert.match(formRes.content[0].text, /\[e2\] select name=country \(195 opts\)/);

    await client.close();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(mock.state.sessionEnded, true, 'Server must send session.end on stdio close to prevent zombie sessions');
  } finally {
    await client.close().catch(() => {});
    await rm(shotPath, { force: true }).catch(() => {});
    for (const ws of mock.wss.clients) ws.terminate();
    await new Promise((r) => mock.wss.close(r));
  }
});
