const RESOLVE_EL = `
function resolveEl(ref, sel) {
  if (ref) {
    const key = String(ref).replace(/^@/, '');
    const store = window.__zenRefs;
    const entry = store && store.get(key);
    const el = entry ? (typeof entry.deref === 'function' ? entry.deref() : entry) : null;
    if (!el || !el.isConnected) return { error: 'Stale or unknown ref: ' + key + ' (run zen_snapshot)' };
    return { el };
  }
  if (sel) {
    let el = null;
    try { el = document.querySelector(sel); } catch (e) { return { error: 'Invalid selector: ' + sel }; }
    if (!el) return { error: 'Element not found: ' + sel };
    return { el };
  }
  return { error: 'Provide either ref or selector' };
}
`;

export const SNAPSHOT_SCRIPT = `
function(filter, sel, viewportOnly, maxElements, includeShadow, includeSelectors) {
  let root = document;
  if (sel) {
    try { root = document.querySelector(sel); } catch (e) { return { error: 'Invalid selector: ' + sel }; }
    if (!root) return { error: 'Selector not found: ' + sel };
  }

  const selectorMap = {
    interactive: 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="switch"], [contenteditable="true"], [contenteditable=""]',
    form: 'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    all: 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="switch"], [contenteditable="true"], [contenteditable=""], h1, h2, h3, h4, p, label, li',
  };
  const query = selectorMap[filter] || selectorMap.interactive;

  const collected = [];
  function walk(node) {
    if (!node || !node.querySelectorAll) return;
    const found = node.querySelectorAll(query);
    for (let i = 0; i < found.length; i++) collected.push(found[i]);
    if (includeShadow) {
      const all = node.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) walk(all[i].shadowRoot);
      }
    }
  }
  walk(root);

  function uniqueSelector(el) {
    const tag = el.tagName.toLowerCase();
    const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape : (s) => s.replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
    if (el.id) {
      const s = '#' + esc(el.id);
      if (document.querySelectorAll(s).length === 1) return s;
    }
    if (el.name) {
      const s = tag + '[name="' + esc(el.name) + '"]';
      if (document.querySelectorAll(s).length === 1) return s;
    }
    const aria = el.getAttribute('aria-label');
    if (aria) {
      const s = tag + '[aria-label="' + esc(aria) + '"]';
      if (document.querySelectorAll(s).length === 1) return s;
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 4) {
      const t = cur.tagName.toLowerCase();
      if (cur.id) { parts.unshift('#' + esc(cur.id)); break; }
      let idx = 1;
      let sib = cur.previousElementSibling;
      while (sib) { if (sib.tagName === cur.tagName) idx++; sib = sib.previousElementSibling; }
      const hasSame = cur.nextElementSibling && Array.from(cur.parentElement?.children || []).filter(c => c.tagName === cur.tagName).length > 1;
      parts.unshift(idx > 1 || hasSame ? t + ':nth-of-type(' + idx + ')' : t);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
  const vh = window.innerHeight || document.documentElement.clientHeight || 800;
  const store = new Map();
  window.__zenRefs = store;

  const elements = [];
  let totalMatched = 0;
  let refCounter = 0;
  const seen = new Set();

  for (let i = 0; i < collected.length; i++) {
    const el = collected[i];
    if (seen.has(el)) continue;
    seen.add(el);

    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && (el.type || '').toLowerCase() === 'hidden') continue;

    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    if (viewportOnly) {
      if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) continue;
    }

    if (filter === 'all' && (tag === 'li' || tag === 'label' || tag === 'p')) {
      const childInteractive = el.querySelector('a[href], button, input, textarea, select');
      if (childInteractive) {
        const ownTxt = (el.textContent || '').trim();
        const childTxt = (childInteractive.textContent || '').trim();
        if (childTxt && ownTxt === childTxt) continue;
      }
    }

    totalMatched++;
    if (elements.length >= maxElements) continue;

    const ref = 'e' + (++refCounter);
    store.set(ref, typeof WeakRef === 'function' ? new WeakRef(el) : el);

    const info = { ref, tag };
    if (includeSelectors) info.selector = uniqueSelector(el);
    if (el.type && tag === 'input') info.type = el.type;
    if (el.isContentEditable) info.contenteditable = true;

    const role = el.getAttribute('role');
    if (role) info.role = role;
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) info.ariaLabel = ariaLabel.trim().substring(0, 80);

    let label = '';
    if (['input', 'textarea', 'select'].includes(tag)) {
      const escAttr = (s) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"'));
      let forLabel = '';
      if (el.id) {
        try { forLabel = document.querySelector('label[for="' + escAttr(el.id) + '"]')?.textContent?.trim()?.substring(0, 80) || ''; } catch {}
      }
      label = el.closest('label')?.textContent?.trim()?.substring(0, 80) || forLabel;
      if (label) info.label = label;
      if (el.placeholder) info.placeholder = el.placeholder.substring(0, 60);
      if (el.value !== undefined && el.value !== '' && el.type !== 'password') {
        info.value = String(el.value).substring(0, 100);
      } else if (el.type === 'password' && el.value) {
        info.value = '***';
      }
      if (el.type === 'checkbox' || el.type === 'radio') info.checked = Boolean(el.checked);
      if (el.required) info.required = true;
      if (tag === 'select') info.optionCount = el.options?.length || 0;
    } else {
      const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().substring(0, 100);
      if (txt) info.text = txt;
    }

    if (el.disabled || el.getAttribute('aria-disabled') === 'true') info.disabled = true;
    if (tag === 'a' && el.href) info.href = el.href.substring(0, 200);

    elements.push(info);
  }

  return {
    title: document.title || '',
    url: location.href || '',
    filter,
    viewportOnly: Boolean(viewportOnly),
    totalMatched,
    count: elements.length,
    elements,
  };
}
`;

export const CLICK_PREP_SCRIPT = `
function(ref, sel, synthetic) {
  ${RESOLVE_EL}
  const found = resolveEl(ref, sel);
  if (found.error) return found;
  const el = found.el;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { error: 'Element is disabled' };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = el.getBoundingClientRect();
  const tag = el.tagName.toLowerCase();
  const label = (el.innerText || el.getAttribute('aria-label') || el.value || '').replace(/\\s+/g, ' ').trim().substring(0, 50);
  if (synthetic) {
    el.click();
    return { ok: true, mode: 'synthetic', tag, label };
  }
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const inViewport = rect.width > 0 && rect.height > 0 && x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
  if (!inViewport) {
    el.click();
    return { ok: true, mode: 'synthetic', tag, label };
  }
  return { ok: true, mode: 'pointer', x, y, tag, label };
}
`;

export const FILL_SCRIPT = `
function(ref, sel, val) {
  ${RESOLVE_EL}
  const found = resolveEl(ref, sel);
  if (found.error) return found;
  const el = found.el;
  if (el.disabled || el.readOnly) return { error: 'Element is disabled or read-only' };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  el.focus();

  if (el.isContentEditable) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (!document.execCommand('insertText', false, val)) {
        el.textContent = val;
      }
    } catch {
      el.textContent = val;
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, editable: true, length: val.length };
  }

  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, val);
  else el.value = val;

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  return { ok: true, value: el.type === 'password' ? '***' : String(el.value).substring(0, 80) };
}
`;

export const SELECT_OPTION_SCRIPT = `
function(ref, sel, val) {
  ${RESOLVE_EL}
  const found = resolveEl(ref, sel);
  if (found.error) return found;
  const select = found.el;
  if (select.tagName !== 'SELECT') return { error: 'Element is not a <select>' };
  const opts = Array.from(select.options);
  const lower = String(val).toLowerCase();
  const option = opts.find(o => o.value === val || o.textContent.trim() === val)
    || opts.find(o => o.textContent.trim().toLowerCase() === lower)
    || opts.find(o => o.textContent.trim().toLowerCase().includes(lower));
  if (!option) return { error: 'Option not found: ' + val };
  select.value = option.value;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, selected: option.value, text: option.textContent.trim().substring(0, 60) };
}
`;

export const CHECK_SCRIPT = `
function(ref, sel, shouldCheck) {
  ${RESOLVE_EL}
  const found = resolveEl(ref, sel);
  if (found.error) return found;
  const el = found.el;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const isAria = el.hasAttribute('aria-checked');
  const current = isAria ? el.getAttribute('aria-checked') === 'true' : Boolean(el.checked);
  if (current !== shouldCheck) el.click();
  const next = isAria ? el.getAttribute('aria-checked') === 'true' : Boolean(el.checked);
  return { ok: true, checked: next };
}
`;

export const FORM_FIELDS_SCRIPT = `
function(includeHidden, includeOptions, maxOptions) {
  const store = window.__zenRefs || new Map();
  window.__zenRefs = store;
  const existingRefs = new Map();
  let maxRefNum = 0;
  for (const [k, v] of store.entries()) {
    const num = parseInt(String(k).replace(/^e/, ''), 10);
    if (!Number.isNaN(num) && num > maxRefNum) maxRefNum = num;
    const deref = v && typeof v.deref === 'function' ? v.deref() : v;
    if (deref && deref.isConnected) existingRefs.set(deref, k);
  }
  let refCounter = maxRefNum;
  const escAttr = (s) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"'));
  const fields = [];
  const els = document.querySelectorAll('input, textarea, select');

  for (let i = 0; i < els.length; i++) {
    const el = els[i];
    const tag = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const hidden = type === 'hidden' || style.display === 'none' || style.visibility === 'hidden' || (rect.width === 0 && rect.height === 0);
    if (hidden && !includeHidden) continue;

    let ref = existingRefs.get(el);
    if (!ref) {
      ref = 'e' + (++refCounter);
      store.set(ref, typeof WeakRef === 'function' ? new WeakRef(el) : el);
      existingRefs.set(el, ref);
    }

    let forLabel = '';
    if (el.id) {
      try { forLabel = document.querySelector('label[for="' + escAttr(el.id) + '"]')?.textContent?.trim()?.substring(0, 80) || ''; } catch {}
    }
    const label = el.closest('label')?.textContent?.trim()?.substring(0, 80)
      || forLabel
      || el.getAttribute('aria-label')?.trim()?.substring(0, 80)
      || '';
    const item = { ref, tag };
    if (tag === 'input' && type) item.type = type;
    if (el.name) item.name = el.name;
    if (label) item.label = label;
    if (el.placeholder) item.placeholder = el.placeholder.substring(0, 60);
    if (type === 'password' && el.value) item.value = '***';
    else if (el.value) item.value = String(el.value).substring(0, 120);
    if (type === 'checkbox' || type === 'radio') item.checked = Boolean(el.checked);
    if (el.required) item.required = true;
    if (el.disabled) item.disabled = true;
    if (hidden) item.hidden = true;

    if (tag === 'select') {
      const allOpts = Array.from(el.options || []);
      item.totalOptions = allOpts.length;
      if (includeOptions || allOpts.length <= maxOptions) {
        item.options = allOpts.slice(0, maxOptions).map(o => ({
          value: o.value,
          text: o.textContent.trim().substring(0, 40),
          selected: Boolean(o.selected),
        }));
      }
    }
    fields.push(item);
  }
  return fields;
}
`;

export const PAGE_TEXT_SCRIPT = `
function(sel, mainOnly) {
  let target = null;
  if (sel) {
    try { target = document.querySelector(sel); } catch (e) { return { error: 'Invalid selector: ' + sel }; }
    if (!target) return { error: 'Selector not found: ' + sel };
  }

  let text = '';
  if (target) {
    text = target.innerText || target.textContent || '';
  } else if (mainOnly) {
    const main = document.querySelector('main, article, [role="main"]');
    if (main && (main.innerText || '').trim().length >= 80) {
      text = main.innerText;
    } else {
      text = document.body?.innerText || '';
    }
  } else {
    text = document.body?.innerText || '';
  }

  return {
    title: document.title || '',
    url: location.href || '',
    text,
  };
}
`;

export const SCROLL_SCRIPT = `
function(ref, sel, direction, amount) {
  if (ref || sel) {
    ${RESOLVE_EL}
    const found = resolveEl(ref, sel);
    if (found.error) return found;
    found.el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
  } else if (direction === 'down') {
    window.scrollBy(0, amount);
  } else if (direction === 'up') {
    window.scrollBy(0, -amount);
  } else if (direction === 'top') {
    window.scrollTo(0, 0);
  } else if (direction === 'bottom') {
    window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight);
  }

  const maxY = Math.max(0, (document.documentElement.scrollHeight || document.body.scrollHeight) - window.innerHeight);
  const y = Math.round(window.scrollY || window.pageYOffset || 0);
  const pct = maxY > 0 ? Math.round((y / maxY) * 100) : 100;
  return { ok: true, scrollY: y, maxY: Math.round(maxY), percent: pct };
}
`;

export const ELEMENT_RECT_SCRIPT = `
function(ref, sel) {
  ${RESOLVE_EL}
  const found = resolveEl(ref, sel);
  if (found.error) return found;
  const el = found.el;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return { error: 'Element has zero size' };
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}
`;

export const WAIT_FOR_SCRIPT = `
function(searchText, sel, state, timeoutMs) {
  const start = Date.now();
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  function check() {
    if (searchText) {
      const has = (document.body?.innerText || '').includes(searchText);
      return state === 'hidden' ? !has : has;
    }
    if (sel) {
      let el = null;
      try { el = document.querySelector(sel); } catch { return { invalid: true }; }
      if (state === 'hidden') return !el || !isVisible(el);
      if (state === 'attached') return el !== null;
      return isVisible(el);
    }
    return false;
  }

  const first = check();
  if (first && first.invalid) return { error: 'Invalid selector: ' + sel };
  if (first) return { found: true, elapsedMs: 0 };

  return new Promise((resolve) => {
    let done = false;
    let observer = null;
    let interval = null;
    let timer = null;
    function finish(res) {
      if (done) return;
      done = true;
      if (observer) observer.disconnect();
      if (interval) clearInterval(interval);
      if (timer) clearTimeout(timer);
      resolve(res);
    }
    function tick() {
      const res = check();
      if (res === true) finish({ found: true, elapsedMs: Date.now() - start });
    }
    try {
      observer = new MutationObserver(tick);
      if (document.documentElement) {
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
      }
    } catch {}
    interval = setInterval(tick, 200);
    timer = setTimeout(() => finish({ found: false, elapsedMs: Date.now() - start }), timeoutMs);
  });
}
`;

export const PAGE_SUMMARY_SCRIPT = `
function() {
  return {
    title: document.title || '',
    url: location.href || '',
    readyState: document.readyState || '',
  };
}
`;
