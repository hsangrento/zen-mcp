import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { extractValue } from './bidi.mjs';
import {
  cleanPageText,
  compactUrl,
  diffSnapshots,
  formatFormFields,
  formatPageList,
  formatSnapshot,
  truncateText,
} from './formatters.mjs';
import {
  CHECK_SCRIPT,
  CLICK_PREP_SCRIPT,
  ELEMENT_RECT_SCRIPT,
  FILL_SCRIPT,
  FORM_FIELDS_SCRIPT,
  PAGE_SUMMARY_SCRIPT,
  PAGE_TEXT_SCRIPT,
  SCROLL_SCRIPT,
  SELECT_OPTION_SCRIPT,
  SNAPSHOT_SCRIPT,
  WAIT_FOR_SCRIPT,
} from './dom-scripts.mjs';

export const TOOLS = [
  {
    name: 'zen_list_pages',
    description: 'List open Zen tabs with titles and URLs. Filter with query or activeOnly to save tokens.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Substring filter on title/URL' },
        activeOnly: { type: 'boolean', description: 'Only return active tab' },
        limit: { type: 'number', description: 'Max tabs to return (default: 30)' },
      },
    },
  },
  {
    name: 'zen_select_page',
    description: 'Switch active tab by index or title/URL query and bring it to focus.',
    inputSchema: {
      type: 'object',
      properties: {
        index: { type: 'number', description: 'Tab index from zen_list_pages' },
        query: { type: 'string', description: 'Select first tab matching title/URL substring' },
      },
    },
  },
  {
    name: 'zen_new_tab',
    description: 'Open a new tab, optionally navigating to a URL.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open (default: about:blank)' },
      },
    },
  },
  {
    name: 'zen_close_tab',
    description: 'Close a tab by index. Cannot close the last tab.',
    inputSchema: {
      type: 'object',
      properties: { index: { type: 'number', description: 'Tab index' } },
      required: ['index'],
    },
  },
  {
    name: 'zen_navigate',
    description: 'Navigate active tab to URL. Returns final URL and title; optionally includes compact snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Target URL' },
        wait: { type: 'string', enum: ['interactive', 'complete', 'none'], description: 'Load wait mode (default: interactive)' },
        snapshot: { type: 'boolean', description: 'Include compact interactive snapshot in response' },
      },
      required: ['url'],
    },
  },
  {
    name: 'zen_snapshot',
    description: 'Compact token-efficient page snapshot with @ref handles (e1, e2...). Defaults to interactive elements in viewport. Use diff=true to return only changes since last snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        filter: { type: 'string', enum: ['interactive', 'form', 'all'], description: 'Element filter (default: interactive)' },
        selector: { type: 'string', description: 'CSS selector to scope snapshot' },
        viewportOnly: { type: 'boolean', description: 'Only elements in current viewport (default: true)' },
        maxElements: { type: 'number', description: 'Max elements (default: 80)' },
        maxChars: { type: 'number', description: 'Max output chars (default: 4000)' },
        diff: { type: 'boolean', description: 'Return only +/- diff vs previous snapshot' },
        includeShadow: { type: 'boolean', description: 'Traverse open Shadow DOM (default: true)' },
        format: { type: 'string', enum: ['compact', 'json'], description: 'Output format (default: compact)' },
      },
    },
  },
  {
    name: 'zen_screenshot',
    description: 'Capture screenshot (compressed JPEG by default to reduce token use). Supports element clip or saving directly to disk.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default: jpeg)' },
        quality: { type: 'number', description: 'JPEG quality 10-100 (default: 65)' },
        ref: { type: 'string', description: 'Element ref (e.g. e1) to capture' },
        selector: { type: 'string', description: 'CSS selector to capture' },
        savePath: { type: 'string', description: 'Save image to file path instead of returning image tokens' },
      },
    },
  },
  {
    name: 'zen_click',
    description: 'Click an element by ref (from zen_snapshot) or CSS selector. Uses real pointer click with fallback.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref (e.g. e1)' },
        selector: { type: 'string', description: 'CSS selector' },
        synthetic: { type: 'boolean', description: 'Use JS el.click() instead of BiDi pointer click' },
      },
    },
  },
  {
    name: 'zen_fill',
    description: 'Fill input, textarea, or contenteditable by ref or selector. Optional submit presses Enter.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref (e.g. e2)' },
        selector: { type: 'string', description: 'CSS selector' },
        value: { type: 'string', description: 'Text to enter' },
        submit: { type: 'boolean', description: 'Press Enter after filling' },
      },
      required: ['value'],
    },
  },
  {
    name: 'zen_select_option',
    description: 'Select <select> option by value or text using ref or selector.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref' },
        selector: { type: 'string', description: 'CSS selector' },
        value: { type: 'string', description: 'Option value or text' },
      },
      required: ['value'],
    },
  },
  {
    name: 'zen_check',
    description: 'Check/uncheck checkbox, radio, or aria switch by ref or selector.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref' },
        selector: { type: 'string', description: 'CSS selector' },
        checked: { type: 'boolean', description: 'Target state (default: true)' },
      },
    },
  },
  {
    name: 'zen_press_key',
    description: 'Press a keyboard key with optional modifiers (ctrl, shift, alt, meta).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name (Enter, Tab, Escape, ArrowDown, a, etc.)' },
        modifiers: { type: 'array', items: { type: 'string', enum: ['ctrl', 'shift', 'alt', 'meta'] } },
      },
      required: ['key'],
    },
  },
  {
    name: 'zen_scroll',
    description: 'Scroll page or bring element into view. Returns scroll progress percentage.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
        amount: { type: 'number', description: 'Pixels (default: 600)' },
        ref: { type: 'string', description: 'Element ref to scroll into view' },
        selector: { type: 'string', description: 'CSS selector to scroll into view' },
      },
    },
  },
  {
    name: 'zen_get_page_text',
    description: 'Get cleaned visible page text with hard char cap and offset pagination. Defaults to main content only.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'Optional CSS selector to read from' },
        mainOnly: { type: 'boolean', description: 'Extract main content and strip nav/footer noise (default: true)' },
        maxChars: { type: 'number', description: 'Max characters (default: 4000)' },
        maxLength: { type: 'number', description: 'Alias for maxChars' },
        offset: { type: 'number', description: 'Character offset for pagination (default: 0)' },
      },
    },
  },
  {
    name: 'zen_get_form_fields',
    description: 'Compact list of visible form fields with @ref handles. Skips hidden inputs and summarizes long selects by default.',
    inputSchema: {
      type: 'object',
      properties: {
        includeHidden: { type: 'boolean', description: 'Include hidden inputs (default: false)' },
        includeOptions: { type: 'boolean', description: 'Include <select> option list (default: false)' },
        maxOptions: { type: 'number', description: 'Max options per select (default: 15)' },
        maxChars: { type: 'number', description: 'Max output chars (default: 4000)' },
      },
    },
  },
  {
    name: 'zen_batch',
    description: 'Run multiple browser actions in ONE turn to save tokens. Optional snapshot ("none"|"compact"|"diff") after completion.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['navigate', 'click', 'fill', 'select', 'check', 'uncheck', 'press_key', 'scroll', 'wait', 'wait_for'] },
              ref: { type: 'string' },
              selector: { type: 'string' },
              value: { type: 'string' },
              url: { type: 'string' },
              wait: { type: 'string', enum: ['interactive', 'complete', 'none'] },
              submit: { type: 'boolean' },
              synthetic: { type: 'boolean' },
              key: { type: 'string' },
              modifiers: { type: 'array', items: { type: 'string' } },
              direction: { type: 'string' },
              amount: { type: 'number' },
              text: { type: 'string' },
              state: { type: 'string', enum: ['visible', 'attached', 'hidden'] },
              ms: { type: 'number' },
              timeout: { type: 'number' },
            },
            required: ['action'],
          },
        },
        continueOnError: { type: 'boolean', description: 'Continue remaining steps on error (default: false)' },
        snapshot: { type: 'string', enum: ['none', 'compact', 'diff'], description: 'Append snapshot after batch (default: none)' },
      },
      required: ['steps'],
    },
  },
  {
    name: 'zen_fill_form',
    description: 'Fill multiple form fields in one call (supports ref or selector).',
    inputSchema: {
      type: 'object',
      properties: {
        fields: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ref: { type: 'string' },
              selector: { type: 'string' },
              value: { type: 'string' },
              action: { type: 'string', enum: ['fill', 'select', 'check', 'uncheck', 'click'] },
            },
          },
        },
      },
      required: ['fields'],
    },
  },
  {
    name: 'zen_evaluate',
    description: 'Run JavaScript in page context with bounded output size.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'JS expression or function body' },
        maxChars: { type: 'number', description: 'Max result chars (default: 4000)' },
      },
      required: ['script'],
    },
  },
  {
    name: 'zen_wait_for',
    description: 'Wait for text or selector using in-page MutationObserver (single call, no polling overhead).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to wait for' },
        selector: { type: 'string', description: 'CSS selector to wait for' },
        state: { type: 'string', enum: ['visible', 'attached', 'hidden'], description: 'Target state (default: visible)' },
        timeout: { type: 'number', description: 'Max wait ms (default: 10000)' },
      },
    },
  },
  {
    name: 'zen_wait',
    description: 'Wait for N milliseconds (max 30000).',
    inputSchema: {
      type: 'object',
      properties: { ms: { type: 'number', description: 'Milliseconds (default: 1000)' } },
    },
  },
  {
    name: 'zen_reconnect',
    description: 'Force clean disconnect and reconnect to Zen Browser.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function ok(str) {
  return { content: [{ type: 'text', text: str }] };
}

function fail(str) {
  return { content: [{ type: 'text', text: str }], isError: true };
}

function bidiArg(val) {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'boolean') return { type: 'boolean', value: val };
  if (typeof val === 'number') return { type: 'number', value: val };
  return { type: 'string', value: String(val) };
}

function normalizeUrl(url) {
  const s = String(url || '').trim();
  if (!s) return 'about:blank';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return s;
  return `https://${s}`;
}

export function createToolHandler(bidi) {
  const snapshotCache = new Map();

  async function getPageSummary(ctx) {
    try {
      const res = await bidi.callFunction(PAGE_SUMMARY_SCRIPT, [], { context: ctx, timeout: 4000 });
      return extractValue(res) || { title: '', url: '' };
    } catch {
      return { title: '', url: '' };
    }
  }

  async function runSnapshot(args = {}) {
    const ctx = await bidi.getActiveContext();
    const filter = args.filter || 'interactive';
    const sel = args.selector || null;
    const viewportOnly = args.viewportOnly !== false;
    const maxElements = Math.min(300, Math.max(1, args.maxElements ?? 80));
    const maxChars = Math.max(200, args.maxChars ?? 4000);
    const includeShadow = args.includeShadow !== false;
    const wantJson = args.format === 'json';

    const raw = await bidi.callFunction(SNAPSHOT_SCRIPT, [
      bidiArg(filter),
      bidiArg(sel),
      bidiArg(viewportOnly),
      bidiArg(maxElements),
      bidiArg(includeShadow),
      bidiArg(wantJson),
    ]);
    const data = extractValue(raw);
    if (data?.error) return { error: data.error };

    if (wantJson) {
      return { text: truncateText(JSON.stringify(data), maxChars) };
    }

    const formatted = formatSnapshot(data, { maxChars });
    const prev = snapshotCache.get(ctx);
    snapshotCache.set(ctx, formatted);

    if (args.diff) {
      return { text: diffSnapshots(prev, formatted, { maxChars }) };
    }
    return { text: formatted.text };
  }

  async function runClick(args = {}) {
    const before = await getPageSummary();
    const prepRaw = await bidi.callFunction(CLICK_PREP_SCRIPT, [
      bidiArg(args.ref || null),
      bidiArg(args.selector || null),
      bidiArg(Boolean(args.synthetic)),
    ]);
    const prep = extractValue(prepRaw);
    if (prep?.error) return { error: prep.error };

    if (prep.mode === 'pointer') {
      try {
        await bidi.pointerClick(prep.x, prep.y);
      } catch {
        await bidi.callFunction(CLICK_PREP_SCRIPT, [
          bidiArg(args.ref || null),
          bidiArg(args.selector || null),
          bidiArg(true),
        ]);
      }
    }

    const after = await getPageSummary();
    const target = args.ref ? `[${String(args.ref).replace(/^@/, '')}]` : args.selector;
    const label = prep.label ? ` "${prep.label}"` : '';
    const navNote = after.url && before.url && after.url !== before.url
      ? ` -> ${compactUrl(after.url, '', 90)} ("${after.title}")`
      : '';
    return { text: `Clicked ${target}${label}${navNote}` };
  }

  async function runFill(args = {}) {
    const raw = await bidi.callFunction(FILL_SCRIPT, [
      bidiArg(args.ref || null),
      bidiArg(args.selector || null),
      bidiArg(args.value ?? ''),
    ]);
    const res = extractValue(raw);
    if (res?.error) return { error: res.error };

    if (args.submit) {
      await bidi.pressKey('Enter');
    }
    const target = args.ref ? `[${String(args.ref).replace(/^@/, '')}]` : args.selector;
    return { text: `Filled ${target}${args.submit ? ' + Enter' : ''}` };
  }

  async function runSelect(args = {}) {
    const raw = await bidi.callFunction(SELECT_OPTION_SCRIPT, [
      bidiArg(args.ref || null),
      bidiArg(args.selector || null),
      bidiArg(args.value ?? ''),
    ]);
    const res = extractValue(raw);
    if (res?.error) return { error: res.error };
    return { text: `Selected "${res.text}" (${res.selected})` };
  }

  async function runCheck(args = {}) {
    const shouldCheck = args.checked !== false;
    const raw = await bidi.callFunction(CHECK_SCRIPT, [
      bidiArg(args.ref || null),
      bidiArg(args.selector || null),
      bidiArg(shouldCheck),
    ]);
    const res = extractValue(raw);
    if (res?.error) return { error: res.error };
    const target = args.ref ? `[${String(args.ref).replace(/^@/, '')}]` : args.selector;
    return { text: `${target} checked=${res.checked}` };
  }

  async function runScroll(args = {}) {
    const dir = args.direction || 'down';
    const amt = args.amount ?? 600;
    const raw = await bidi.callFunction(SCROLL_SCRIPT, [
      bidiArg(args.ref || null),
      bidiArg(args.selector || null),
      bidiArg(dir),
      bidiArg(amt),
    ]);
    const res = extractValue(raw);
    if (res?.error) return { error: res.error };
    return { text: `Scrolled (${res.percent}% | y=${res.scrollY}/${res.maxY})` };
  }

  async function runWaitFor(args = {}) {
    if (!args.text && !args.selector) {
      return { error: 'Provide either "text" or "selector" to wait for.' };
    }
    const timeout = Math.min(30000, Math.max(100, args.timeout ?? 10000));
    const state = args.state || 'visible';
    const raw = await bidi.callFunction(
      WAIT_FOR_SCRIPT,
      [bidiArg(args.text || null), bidiArg(args.selector || null), bidiArg(state), bidiArg(timeout)],
      { timeout: timeout + 3000 }
    );
    const res = extractValue(raw);
    if (res?.error) return { error: res.error };
    const what = args.text ? `text "${args.text}"` : `selector "${args.selector}"`;
    if (res?.found) return { text: `Found ${what} (${state}) in ${res.elapsedMs}ms` };
    return { error: `Timeout after ${timeout}ms waiting for ${what} (${state})` };
  }

  async function listPagesWithTitles() {
    const contexts = await bidi.getContexts();
    const pages = await Promise.all(
      contexts.map(async (ctx, i) => {
        let title = '';
        if (ctx.url && !ctx.url.startsWith('about:')) {
          try {
            const res = await bidi.evaluate('document.title', false, ctx.context);
            title = extractValue(res) || '';
          } catch {}
        }
        return {
          index: i,
          contextId: ctx.context,
          url: ctx.url || 'about:blank',
          title,
          active: ctx.context === bidi.currentContext,
        };
      })
    );
    return pages;
  }

  return async function handleTool(name, args = {}) {
    if (name !== 'zen_reconnect') {
      await bidi.ensureConnected();
    }

    switch (name) {
      case 'zen_list_pages': {
        const pages = await listPagesWithTitles();
        return ok(formatPageList(pages, {
          query: args.query,
          activeOnly: args.activeOnly,
          limit: args.limit ?? 30,
        }));
      }

      case 'zen_select_page': {
        const pages = await listPagesWithTitles();
        let target = null;
        if (typeof args.index === 'number') {
          if (args.index < 0 || args.index >= pages.length) {
            return fail(`Invalid index ${args.index}. ${pages.length} tabs available.`);
          }
          target = pages[args.index];
        } else if (args.query) {
          const q = args.query.toLowerCase();
          target = pages.find((p) => p.title.toLowerCase().includes(q) || p.url.toLowerCase().includes(q));
          if (!target) return fail(`No tab matching "${args.query}".`);
        } else {
          return fail('Provide index or query.');
        }

        bidi.currentContext = target.contextId;
        await bidi.activateContext(target.contextId);
        return ok(`Selected [${target.index}] ${target.title || '(no title)'} | ${compactUrl(target.url, '', 90)}`);
      }

      case 'zen_new_tab': {
        const url = normalizeUrl(args.url || 'about:blank');
        await bidi.createTab(url);
        const summary = url !== 'about:blank' ? await getPageSummary() : { title: '', url };
        return ok(`Opened tab: ${summary.title || '(blank)'} | ${compactUrl(summary.url || url, '', 90)}`);
      }

      case 'zen_close_tab': {
        const contexts = await bidi.getContexts();
        if (contexts.length <= 1) return fail('Cannot close the last remaining tab.');
        if (typeof args.index !== 'number' || args.index < 0 || args.index >= contexts.length) {
          return fail(`Invalid index ${args.index}. ${contexts.length} tabs available.`);
        }
        const ctxToClose = contexts[args.index].context;
        await bidi.send('browsingContext.close', { context: ctxToClose });
        snapshotCache.delete(ctxToClose);
        if (bidi.currentContext === ctxToClose) {
          const remaining = await bidi.getContexts();
          bidi.currentContext = remaining.length > 0 ? remaining[0].context : null;
        }
        return ok(`Closed tab [${args.index}] ${compactUrl(contexts[args.index].url || 'about:blank', '', 80)}`);
      }

      case 'zen_navigate': {
        const targetUrl = normalizeUrl(args.url);
        await bidi.navigate(targetUrl, args.wait || 'interactive');
        const ctx = await bidi.getActiveContext();
        snapshotCache.delete(ctx);
        const summary = await getPageSummary(ctx);
        const line = `Navigated: ${summary.title || '(no title)'} | ${compactUrl(summary.url || targetUrl, '', 100)}`;
        if (args.snapshot) {
          const snap = await runSnapshot({ filter: 'interactive', viewportOnly: true });
          return snap.error ? ok(line) : ok(`${line}\n${snap.text}`);
        }
        return ok(line);
      }

      case 'zen_snapshot': {
        const res = await runSnapshot(args);
        return res.error ? fail(res.error) : ok(res.text);
      }

      case 'zen_screenshot': {
        let clip = null;
        if (args.ref || args.selector) {
          const rectRaw = await bidi.callFunction(ELEMENT_RECT_SCRIPT, [
            bidiArg(args.ref || null),
            bidiArg(args.selector || null),
          ]);
          const rect = extractValue(rectRaw);
          if (rect?.error) return fail(rect.error);
          clip = rect;
        }

        const shot = await bidi.screenshot({
          format: args.format || 'jpeg',
          quality: args.quality ?? 65,
          clip,
        });
        if (!shot.data) return fail('Screenshot returned no data.');

        if (args.savePath) {
          const outPath = resolve(args.savePath);
          const buf = Buffer.from(shot.data, 'base64');
          await writeFile(outPath, buf);
          return ok(`Saved screenshot (${shot.mimeType}, ${buf.length} bytes) to ${outPath}`);
        }
        return { content: [{ type: 'image', data: shot.data, mimeType: shot.mimeType }] };
      }

      case 'zen_click': {
        const res = await runClick(args);
        return res.error ? fail(res.error) : ok(res.text);
      }

      case 'zen_fill': {
        const res = await runFill(args);
        return res.error ? fail(res.error) : ok(res.text);
      }

      case 'zen_select_option': {
        const res = await runSelect(args);
        return res.error ? fail(res.error) : ok(res.text);
      }

      case 'zen_check': {
        const res = await runCheck(args);
        return res.error ? fail(res.error) : ok(res.text);
      }

      case 'zen_press_key': {
        const mods = Array.isArray(args.modifiers) ? args.modifiers : [];
        await bidi.pressKey(args.key, mods);
        const modStr = mods.length ? `${mods.join('+')}+` : '';
        return ok(`Pressed ${modStr}${args.key}`);
      }

      case 'zen_scroll': {
        const res = await runScroll(args);
        return res.error ? fail(res.error) : ok(res.text);
      }

      case 'zen_get_page_text': {
        const maxChars = Math.max(100, args.maxChars ?? args.maxLength ?? 4000);
        const offset = Math.max(0, args.offset ?? 0);
        const raw = await bidi.callFunction(PAGE_TEXT_SCRIPT, [
          bidiArg(args.selector || null),
          bidiArg(args.mainOnly !== false),
        ]);
        const data = extractValue(raw);
        if (data?.error) return fail(data.error);

        const body = cleanPageText(data.text || '', { maxChars, offset });
        const header = `# ${data.title || 'Untitled'} (${compactUrl(data.url, '', 90)})`;
        return ok(`${header}\n${body}`);
      }

      case 'zen_get_form_fields': {
        const raw = await bidi.callFunction(FORM_FIELDS_SCRIPT, [
          bidiArg(Boolean(args.includeHidden)),
          bidiArg(Boolean(args.includeOptions)),
          bidiArg(args.maxOptions ?? 15),
        ]);
        const fields = extractValue(raw) || [];
        return ok(formatFormFields(fields, { maxChars: args.maxChars ?? 4000 }));
      }

      case 'zen_batch': {
        const steps = Array.isArray(args.steps) ? args.steps : [];
        if (steps.length === 0) return fail('Provide at least one step.');
        const logLines = [];
        let hadError = false;

        for (let i = 0; i < steps.length; i++) {
          const s = steps[i];
          let res;
          try {
            switch (s.action) {
              case 'navigate': {
                const targetUrl = normalizeUrl(s.url);
                await bidi.navigate(targetUrl, s.wait || 'interactive');
                const ctx = await bidi.getActiveContext();
                snapshotCache.delete(ctx);
                const sum = await getPageSummary(ctx);
                res = { text: `Navigated: ${sum.title || compactUrl(sum.url || targetUrl, '', 70)}` };
                break;
              }
              case 'click': res = await runClick(s); break;
              case 'fill': res = await runFill(s); break;
              case 'select': res = await runSelect(s); break;
              case 'check': res = await runCheck({ ...s, checked: true }); break;
              case 'uncheck': res = await runCheck({ ...s, checked: false }); break;
              case 'press_key': {
                await bidi.pressKey(s.key, s.modifiers || []);
                res = { text: `Pressed ${s.key}` };
                break;
              }
              case 'scroll': res = await runScroll(s); break;
              case 'wait': {
                const ms = Math.min(30000, Math.max(0, s.ms ?? 500));
                await new Promise((r) => setTimeout(r, ms));
                res = { text: `Waited ${ms}ms` };
                break;
              }
              case 'wait_for': res = await runWaitFor(s); break;
              default: res = { error: `Unknown batch action: ${s.action}` };
            }
          } catch (e) {
            res = { error: e.message };
          }

          if (res.error) {
            hadError = true;
            logLines.push(`${i + 1}. [ERR] ${s.action}: ${res.error}`);
            if (!args.continueOnError) break;
          } else {
            logLines.push(`${i + 1}. [OK] ${res.text}`);
          }
        }

        if (args.snapshot === 'compact' || args.snapshot === 'diff') {
          const snap = await runSnapshot({ diff: args.snapshot === 'diff' });
          if (!snap.error) logLines.push('', snap.text);
        }

        return hadError ? fail(logLines.join('\n')) : ok(logLines.join('\n'));
      }

      case 'zen_fill_form': {
        const fields = Array.isArray(args.fields) ? args.fields : [];
        const steps = fields.map((f) => ({
          action: f.action || 'fill',
          ref: f.ref,
          selector: f.selector,
          value: f.value,
        }));
        return handleTool('zen_batch', { steps, continueOnError: true });
      }

      case 'zen_evaluate': {
        const maxChars = Math.max(100, args.maxChars ?? 4000);
        const code = String(args.script || '').trim();
        if (!code) return fail('Empty script.');

        let result = await bidi.evaluate(code, true);
        if (result?.type === 'exception' && /SyntaxError/i.test(result.exceptionDetails?.text || '')) {
          result = await bidi.evaluate(`(async () => { ${code} })()`, true);
        }
        const val = extractValue(result);
        const out = typeof val === 'string' ? val : JSON.stringify(val);
        return ok(truncateText(out ?? 'undefined', maxChars));
      }

      case 'zen_wait_for': {
        const res = await runWaitFor(args);
        return res.error ? fail(res.error) : ok(res.text);
      }

      case 'zen_wait': {
        const ms = Math.min(30000, Math.max(0, args.ms ?? 1000));
        await new Promise((r) => setTimeout(r, ms));
        return ok(`Waited ${ms}ms`);
      }

      case 'zen_reconnect': {
        snapshotCache.clear();
        try { await bidi.disconnect(); } catch {}
        bidi._intentionalDisconnect = false;
        await bidi.connect();
        return ok(`Reconnected (session: ${bidi.sessionId})`);
      }

      default:
        return fail(`Unknown tool: ${name}`);
    }
  };
}
