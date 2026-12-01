export function truncateText(str, maxChars = 4000) {
  const text = String(str ?? '');
  if (!maxChars || maxChars <= 0 || text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n...[truncated ${omitted} chars, total ${text.length}]`;
}

export function compactUrl(rawUrl, pageUrl = '', maxLen = 72) {
  if (!rawUrl) return '';
  let display = String(rawUrl).trim();
  if (display.startsWith('javascript:')) return 'javascript:...';
  if (display.startsWith('data:')) return `data:(${display.length}b)`;
  try {
    const parsed = new URL(display);
    if (pageUrl) {
      const base = new URL(pageUrl);
      if (parsed.origin === base.origin) {
        display = `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
      }
    }
  } catch {}
  if (display.length > maxLen) {
    return `${display.slice(0, maxLen - 1)}…`;
  }
  return display;
}

function cleanInline(str, maxLen = 80) {
  if (!str) return '';
  const collapsed = String(str).replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1)}…`;
}

function quote(str, maxLen = 80) {
  const cleaned = cleanInline(str, maxLen).replace(/"/g, "'");
  return `"${cleaned}"`;
}

export function formatElementLine(el, pageUrl = '') {
  const ref = el.ref ? `[${el.ref}] ` : '';
  let kind = el.role && el.role !== el.tag ? `${el.tag}:${el.role}` : el.tag;
  if (el.tag === 'button' && !el.role) kind = 'btn';
  else if (el.tag === 'a' && !el.role) kind = 'link';
  else if (el.tag === 'input') {
    const t = (el.type || 'text').toLowerCase();
    if (t === 'checkbox') kind = 'check';
    else if (t === 'radio') kind = 'radio';
    else kind = `input[${t}]`;
  } else if (el.contenteditable) {
    kind = `${el.tag}[editable]`;
  }

  const parts = [`${ref}${kind}`];
  const label = cleanInline(el.label || el.ariaLabel || '', 60);
  const text = cleanInline(el.text || '', 80);

  if (text) {
    parts.push(quote(text, 80));
  } else if (label) {
    parts.push(quote(label, 60));
  }

  if (label && text && label.toLowerCase() !== text.toLowerCase() && !text.toLowerCase().includes(label.toLowerCase())) {
    parts.push(`lbl=${quote(label, 48)}`);
  }

  if (el.placeholder) parts.push(`ph=${quote(el.placeholder, 48)}`);
  if (el.value !== undefined && el.value !== '') parts.push(`val=${quote(el.value, 60)}`);
  if (el.checked === true) parts.push('checked');
  if (el.disabled === true) parts.push('disabled');
  if (el.required === true) parts.push('req');
  if (el.optionCount !== undefined) parts.push(`(${el.optionCount} opts)`);
  if (el.href) {
    const href = compactUrl(el.href, pageUrl, 64);
    if (href && href !== '#' && href !== text) parts.push(`-> ${href}`);
  }

  return parts.join(' ');
}

export function formatSnapshot(data, opts = {}) {
  const maxChars = opts.maxChars ?? 4000;
  const title = cleanInline(data.title || 'Untitled', 70);
  const url = compactUrl(data.url || '', '', 90);
  const scopeLabel = data.viewportOnly ? 'viewport' : 'full';
  const countInfo = data.totalMatched > data.count
    ? `${data.count}/${data.totalMatched}`
    : `${data.count}`;
  const header = `# ${title} (${url}) | ${countInfo} ${data.filter || 'interactive'} (${scopeLabel})`;

  const lines = [];
  const elements = data.elements || [];
  let charCount = header.length + 1;
  let truncatedByChars = 0;

  for (let i = 0; i < elements.length; i++) {
    const line = formatElementLine(elements[i], data.url);
    if (maxChars > 0 && charCount + line.length + 1 > maxChars) {
      truncatedByChars = elements.length - i;
      break;
    }
    lines.push(line);
    charCount += line.length + 1;
  }

  const out = [header, ...lines];
  const remaining = truncatedByChars + Math.max(0, (data.totalMatched || elements.length) - elements.length);
  if (remaining > 0) {
    out.push(`...(+${remaining} more; use selector, scroll, or viewportOnly=false)`);
  }

  return {
    text: out.join('\n'),
    header,
    lines,
    title: data.title || '',
    url: data.url || '',
  };
}

function stripRef(line) {
  return line.replace(/^\[e\d+\]\s*/, '');
}

export function diffSnapshots(prev, next, opts = {}) {
  const maxChars = opts.maxChars ?? 4000;
  if (!prev) return next.text;

  const prevCounts = new Map();
  for (const line of prev.lines) {
    const sig = stripRef(line);
    prevCounts.set(sig, (prevCounts.get(sig) || 0) + 1);
  }

  const nextCounts = new Map();
  const added = [];
  for (const line of next.lines) {
    const sig = stripRef(line);
    nextCounts.set(sig, (nextCounts.get(sig) || 0) + 1);
    const seen = prevCounts.get(sig) || 0;
    if (seen > 0) {
      prevCounts.set(sig, seen - 1);
    } else {
      added.push(`+ ${line}`);
    }
  }

  const removed = [];
  for (const line of prev.lines) {
    const sig = stripRef(line);
    const rem = nextCounts.get(sig) || 0;
    if (rem > 0) {
      nextCounts.set(sig, rem - 1);
    } else {
      removed.push(`- ${sig}`);
    }
  }

  const urlChanged = prev.url !== next.url;
  const titleChanged = prev.title !== next.title;
  const title = cleanInline(next.title || 'Untitled', 70);
  const url = compactUrl(next.url || '', '', 90);

  if (added.length === 0 && removed.length === 0 && !urlChanged && !titleChanged) {
    return `# ${title} (${url}) | No visible changes (${next.lines.length} items)`;
  }

  const header = `# DIFF ${title} (${url}) | +${added.length} -${removed.length}`;
  const body = [...added, ...removed];
  return truncateText([header, ...body].join('\n'), maxChars);
}

export function cleanPageText(rawText, opts = {}) {
  const maxChars = opts.maxChars ?? 4000;
  const offset = Math.max(0, opts.offset ?? 0);
  const normalized = String(rawText ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const total = normalized.length;
  if (total === 0) return '';
  if (offset >= total) return `[offset ${offset} >= total ${total} chars]`;

  const slice = normalized.slice(offset, offset + maxChars);
  const end = offset + slice.length;
  if (end < total) {
    return `${slice}\n...[chars ${offset}-${end}/${total}; pass offset=${end} for more]`;
  }
  return slice;
}

export function formatPageList(pages, opts = {}) {
  const query = (opts.query || '').trim().toLowerCase();
  const activeOnly = Boolean(opts.activeOnly);
  const limit = opts.limit ?? 30;

  let filtered = pages;
  if (activeOnly) filtered = filtered.filter((p) => p.active);
  if (query) {
    filtered = filtered.filter((p) =>
      (p.title || '').toLowerCase().includes(query) ||
      (p.url || '').toLowerCase().includes(query)
    );
  }

  if (filtered.length === 0) {
    return query ? `No tabs matching "${opts.query}" (${pages.length} total)` : 'No open tabs.';
  }

  const shown = filtered.slice(0, limit);
  const lines = shown.map((p) => {
    const mark = p.active ? '*' : ' ';
    const title = cleanInline(p.title || '(no title)', 55);
    const url = compactUrl(p.url || 'about:blank', '', 80);
    return `[${p.index}]${mark} ${title} | ${url}`;
  });

  if (filtered.length > shown.length) {
    lines.push(`...(+${filtered.length - shown.length} more tabs; filter with query)`);
  }
  return lines.join('\n');
}

export function formatFormFields(fields, opts = {}) {
  const maxChars = opts.maxChars ?? 4000;
  if (!Array.isArray(fields) || fields.length === 0) return 'No visible form fields.';

  const lines = fields.map((f) => {
    const ref = f.ref ? `[${f.ref}] ` : '';
    const type = f.tag === 'input' ? `input[${f.type || 'text'}]` : f.tag;
    const parts = [`${ref}${type}`];
    if (f.label) parts.push(quote(f.label, 48));
    if (f.name) parts.push(`name=${f.name}`);
    if (f.placeholder) parts.push(`ph=${quote(f.placeholder, 40)}`);
    if (f.value !== undefined && f.value !== '') parts.push(`val=${quote(f.value, 60)}`);
    if (f.checked === true) parts.push('checked');
    if (f.required) parts.push('req');
    if (f.disabled) parts.push('disabled');
    if (f.hidden) parts.push('hidden');
    if (Array.isArray(f.options)) {
      const optPreview = f.options.map((o) => `${o.selected ? '*' : ''}${cleanInline(o.text || o.value, 24)}`).join(', ');
      const suffix = f.totalOptions > f.options.length ? `, +${f.totalOptions - f.options.length} more` : '';
      parts.push(`opts=[${optPreview}${suffix}]`);
    } else if (f.totalOptions !== undefined) {
      parts.push(`(${f.totalOptions} opts)`);
    }
    return parts.join(' ');
  });

  return truncateText(lines.join('\n'), maxChars);
}
