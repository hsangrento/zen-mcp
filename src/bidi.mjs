import WebSocket from 'ws';
import { getConfig, getLaunchHint, getRestartHint } from './platform.mjs';

export class ConnectionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConnectionError';
    this.isConnectionError = true;
  }
}

export class ScriptExceptionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ScriptExceptionError';
  }
}

export function extractValue(result) {
  if (!result) return undefined;
  if (result.type === 'exception') {
    const details = result.exceptionDetails || {};
    const msg = details.text || details.exception?.value || 'JavaScript execution error';
    throw new ScriptExceptionError(msg);
  }
  const r = result.result || result;
  if (!r || typeof r !== 'object') return r;
  switch (r.type) {
    case 'string':
    case 'number':
    case 'boolean':
      return r.value;
    case 'bigint':
      return String(r.value);
    case 'null':
      return null;
    case 'undefined':
      return undefined;
    case 'array':
    case 'set':
      return (r.value || []).map(extractValue);
    case 'object':
    case 'map': {
      const obj = {};
      for (const [k, v] of r.value || []) {
        const key = typeof k === 'string' ? k : String(extractValue(k));
        obj[key] = extractValue(v);
      }
      return obj;
    }
    case 'date':
    case 'regexp':
      return r.value;
    default:
      return r.value !== undefined ? r.value : r;
  }
}

export class BiDiClient {
  constructor(options = {}) {
    const cfg = getConfig();
    this.port = options.port ?? cfg.port;
    this.host = options.host ?? cfg.host;
    this.wsUrl = options.wsUrl ?? `ws://${this.host}:${this.port}/session`;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 3;
    this.reconnectBaseDelay = options.reconnectBaseDelay ?? 1000;
    this.connectTimeout = options.connectTimeout ?? 10000;
    this.logger = options.logger ?? ((...args) => console.error('[zen-mcp]', ...args));

    this.ws = null;
    this.sessionId = null;
    this.msgId = 0;
    this.pending = new Map();
    this.currentContext = null;
    this._intentionalDisconnect = false;
    this._reconnecting = false;
    this._connectPromise = null;
    this._reconnectTimer = null;
  }

  async connect() {
    if (this.ws?.readyState === WebSocket.OPEN && this.sessionId) return;
    if (this._connectPromise) return this._connectPromise;

    this._connectPromise = this._doConnect();
    try {
      await this._connectPromise;
    } finally {
      this._connectPromise = null;
    }
  }

  async _doConnect() {
    if (this.ws && this.ws.readyState !== WebSocket.OPEN) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      let settled = false;
      const connectTimer = setTimeout(() => {
        try { ws.terminate(); } catch {}
        done(reject, new ConnectionError(
          `Timed out connecting to Zen Browser at ${this.wsUrl} after ${this.connectTimeout}ms\n` +
          `Start Zen with:\n  ${getLaunchHint(this.port)}`
        ));
      }, this.connectTimeout);
      if (connectTimer.unref) connectTimer.unref();
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        fn(val);
      };
      ws.on('open', async () => {
        this.logger('WebSocket connected');
        this.ws = ws;
        this._setupListeners(ws);
        try {
          await this._createSession();
          done(resolve);
        } catch (e) {
          if (e.message?.includes('Maximum number of active sessions')) {
            this.logger('Zombie session detected, attempting recovery');
            try {
              await this._endZombieSession();
              await this._createSession();
              this.logger('Zombie recovery succeeded');
              done(resolve);
            } catch (retryErr) {
              done(reject, new ConnectionError(
                `Zen Browser has a zombie session that cannot be cleared remotely.\n` +
                `Restart Zen Browser:\n  ${getRestartHint(this.port)}\n` +
                `Detail: ${retryErr.message}`
              ));
            }
          } else {
            done(reject, e);
          }
        }
      });

      ws.on('error', (e) => {
        this.logger('WebSocket error:', e.message);
        done(reject, new ConnectionError(
          `Cannot connect to Zen Browser at ${this.wsUrl}\n` +
          `Start Zen with:\n  ${getLaunchHint(this.port)}`
        ));
      });
    });
  }

  async _createSession() {
    const resp = await this.send('session.new', { capabilities: {} });
    this.sessionId = resp.sessionId;
    this.logger('Session created:', this.sessionId);

    try {
      await this.send('session.subscribe', { events: ['browsingContext.contextDestroyed'] }, 3000);
    } catch {}

    const tree = await this.send('browsingContext.getTree', {});
    if (tree.contexts?.length > 0) {
      if (!this.currentContext || !tree.contexts.some((c) => c.context === this.currentContext)) {
        this.currentContext = tree.contexts[0].context;
      }
    }
  }

  async _endZombieSession() {
    if (this.ws) {
      this.ws.removeAllListeners('close');
      try { this.ws.close(); } catch {}
    }
    this.ws = null;
    this.sessionId = null;
    this.pending.clear();

    await new Promise((r) => setTimeout(r, 400));

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.terminate(); } catch {}
        reject(new ConnectionError(
          `Zombie recovery timed out. Restart Zen:\n  ${getRestartHint(this.port)}`
        ));
      }, this.connectTimeout);
      if (timer.unref) timer.unref();
      ws.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.ws = ws;
        this._setupListeners(ws);
        resolve();
      });
      ws.on('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new ConnectionError(
          `Zombie recovery failed. Restart Zen:\n  ${getRestartHint(this.port)}`
        ));
      });
    });
  }

  _setupListeners(ws) {
    ws.removeAllListeners('message');
    ws.removeAllListeners('close');

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject, timer } = this.pending.get(msg.id);
          clearTimeout(timer);
          this.pending.delete(msg.id);
          if (msg.type === 'error') {
            const errMsg = typeof msg.error === 'string'
              ? `${msg.error}${msg.message ? `: ${msg.message}` : ''}`
              : (msg.message || msg.error?.message || JSON.stringify(msg.error));
            reject(new Error(errMsg));
          } else {
            resolve(msg.result);
          }
        } else if (msg.type === 'event' && msg.method === 'browsingContext.contextDestroyed') {
          if (msg.params?.context && msg.params.context === this.currentContext) {
            this.currentContext = null;
          }
        }
      } catch (err) {
        this.logger('Failed to parse BiDi message:', err.message);
      }
    });

    ws.on('close', (code, reason) => {
      this.logger(`WebSocket closed (${code}${reason ? `: ${reason}` : ''})`);
      if (this.ws === ws) {
        this.ws = null;
        this.sessionId = null;
      }
      for (const [, { reject, timer }] of this.pending) {
        clearTimeout(timer);
        reject(new ConnectionError('Connection closed'));
      }
      this.pending.clear();

      if (!this._intentionalDisconnect) {
        this._scheduleReconnect();
      }
    });
  }

  _scheduleReconnect(attempt = 1) {
    if (this._reconnecting || this._intentionalDisconnect) return;
    if (attempt > this.maxReconnectAttempts) return;

    this._reconnecting = true;
    const delay = this.reconnectBaseDelay * Math.pow(2, attempt - 1);
    this._reconnectTimer = setTimeout(async () => {
      this._reconnectTimer = null;
      try {
        await this.connect();
        this._reconnecting = false;
      } catch {
        this._reconnecting = false;
        this._scheduleReconnect(attempt + 1);
      }
    }, delay);
    if (this._reconnectTimer.unref) this._reconnectTimer.unref();
  }

  send(method, params = {}, timeout = 30000) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return reject(new ConnectionError('Not connected to Zen Browser'));
      }
      const id = ++this.msgId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout after ${timeout}ms: ${method}`));
      }, timeout);

      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async ensureConnected() {
    if (this.ws?.readyState === WebSocket.OPEN && this.sessionId) return;

    let lastErr;
    for (let i = 1; i <= this.maxReconnectAttempts; i++) {
      try {
        await this.connect();
        return;
      } catch (e) {
        lastErr = e;
        if (i < this.maxReconnectAttempts) {
          const delay = this.reconnectBaseDelay * Math.pow(2, i - 1);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }
    throw lastErr instanceof ConnectionError
      ? lastErr
      : new ConnectionError(`Failed to connect after ${this.maxReconnectAttempts} attempts: ${lastErr?.message}`);
  }

  async getContexts() {
    await this.ensureConnected();
    const tree = await this.send('browsingContext.getTree', {});
    return tree.contexts || [];
  }

  async getActiveContext() {
    await this.ensureConnected();
    if (!this.currentContext) {
      const contexts = await this.getContexts();
      if (contexts.length === 0) throw new Error('No browsing contexts available. Open a tab in Zen first.');
      this.currentContext = contexts[0].context;
    }
    return this.currentContext;
  }

  async activateContext(ctx) {
    try {
      await this.send('browsingContext.activate', { context: ctx }, 5000);
    } catch {}
  }

  async navigate(url, wait = 'interactive') {
    const ctx = await this.getActiveContext();
    return this.send('browsingContext.navigate', {
      context: ctx,
      url,
      wait,
    });
  }

  async evaluate(expression, awaitPromise = true, contextOverride = null) {
    const ctx = contextOverride || await this.getActiveContext();
    return this.send('script.evaluate', {
      expression,
      target: { context: ctx },
      awaitPromise,
      serializationOptions: { maxDomDepth: 0, maxObjectDepth: 6 },
    });
  }

  async callFunction(fn, args = [], opts = {}) {
    const ctx = opts.context || await this.getActiveContext();
    return this.send('script.callFunction', {
      functionDeclaration: fn,
      arguments: args,
      target: { context: ctx },
      awaitPromise: opts.awaitPromise ?? true,
      serializationOptions: { maxDomDepth: 0, maxObjectDepth: 6 },
    }, opts.timeout ?? 30000);
  }

  async screenshot(opts = {}) {
    const ctx = await this.getActiveContext();
    const params = { context: ctx };
    const format = opts.format || 'jpeg';
    const rawQuality = opts.quality ?? 65;
    const quality = rawQuality > 1 ? Math.min(1, Math.max(0.1, rawQuality / 100)) : Math.min(1, Math.max(0.1, rawQuality));

    if (format === 'jpeg') {
      params.format = { type: 'image/jpeg', quality };
    } else if (format === 'png') {
      params.format = { type: 'image/png' };
    }

    if (opts.clip) {
      params.clip = {
        type: 'box',
        x: Math.max(0, Math.floor(opts.clip.x)),
        y: Math.max(0, Math.floor(opts.clip.y)),
        width: Math.max(1, Math.ceil(opts.clip.width)),
        height: Math.max(1, Math.ceil(opts.clip.height)),
      };
    }

    try {
      const res = await this.send('browsingContext.captureScreenshot', params);
      return { data: res.data, mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png' };
    } catch (e) {
      if (params.format || params.clip) {
        const fallback = await this.send('browsingContext.captureScreenshot', { context: ctx });
        return { data: fallback.data, mimeType: 'image/png' };
      }
      throw e;
    }
  }

  async pointerClick(x, y) {
    const ctx = await this.getActiveContext();
    const px = Math.round(x);
    const py = Math.round(y);
    await this.send('input.performActions', {
      context: ctx,
      actions: [
        {
          type: 'pointer',
          id: 'mouse1',
          parameters: { pointerType: 'mouse' },
          actions: [
            { type: 'pointerMove', x: px, y: py, duration: 10 },
            { type: 'pointerDown', button: 0 },
            { type: 'pointerUp', button: 0 },
          ],
        },
      ],
    });
  }

  async pressKey(key, modifiers = []) {
    const ctx = await this.getActiveContext();
    const keyMap = {
      Enter: '\uE006', Tab: '\uE004', Escape: '\uE00C',
      Backspace: '\uE003', Delete: '\uE017', Insert: '\uE016', Space: ' ',
      ArrowUp: '\uE013', ArrowDown: '\uE015',
      ArrowLeft: '\uE012', ArrowRight: '\uE014',
      Home: '\uE011', End: '\uE010',
      PageUp: '\uE00E', PageDown: '\uE00F',
      F1: '\uE031', F2: '\uE032', F3: '\uE033', F4: '\uE034',
      F5: '\uE035', F6: '\uE036', F7: '\uE037', F8: '\uE038',
      F9: '\uE039', F10: '\uE03A', F11: '\uE03B', F12: '\uE03C',
    };
    const modMap = {
      ctrl: '\uE009', shift: '\uE008', alt: '\uE00A', meta: '\uE03D',
    };

    const keyValue = keyMap[key] || key;
    const actions = [];
    for (const mod of modifiers) {
      if (modMap[mod]) actions.push({ type: 'keyDown', value: modMap[mod] });
    }
    actions.push({ type: 'keyDown', value: keyValue });
    actions.push({ type: 'keyUp', value: keyValue });
    for (let i = modifiers.length - 1; i >= 0; i--) {
      if (modMap[modifiers[i]]) actions.push({ type: 'keyUp', value: modMap[modifiers[i]] });
    }

    await this.send('input.performActions', {
      context: ctx,
      actions: [{ type: 'key', id: 'kb1', actions }],
    });
  }

  async createTab(url = 'about:blank', wait = 'interactive') {
    await this.ensureConnected();
    const result = await this.send('browsingContext.create', { type: 'tab' });
    const ctx = result.context;
    this.currentContext = ctx;
    if (url !== 'about:blank') {
      await this.send('browsingContext.navigate', { context: ctx, url, wait });
    }
    return ctx;
  }

  async endSession() {
    if (this.ws?.readyState === WebSocket.OPEN && this.sessionId) {
      try {
        await this.send('session.end', {}, 2500);
        this.logger('Session ended cleanly');
      } catch (e) {
        this.logger('Session end error (non-fatal):', e.message);
      }
      this.sessionId = null;
    }
  }

  async disconnect() {
    this._intentionalDisconnect = true;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    await this.endSession();
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
      this.sessionId = null;
    }
  }
}
