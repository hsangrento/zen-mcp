import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanPageText,
  compactUrl,
  diffSnapshots,
  formatFormFields,
  formatPageList,
  formatSnapshot,
  truncateText,
} from '../src/formatters.mjs';

test('truncateText enforces maxChars with informative footer', () => {
  assert.equal(truncateText('hello', 10), 'hello');
  const out = truncateText('a'.repeat(500), 100);
  assert.ok(out.startsWith('a'.repeat(100)));
  assert.match(out, /truncated 400 chars, total 500/);
});

test('compactUrl strips same-origin prefix and truncates long URLs', () => {
  assert.equal(compactUrl('https://example.com/docs/api?q=1', 'https://example.com/home'), '/docs/api?q=1');
  assert.equal(compactUrl('javascript:void(0)', 'https://example.com'), 'javascript:...');
  const long = 'https://other.example.com/' + 'x'.repeat(200);
  const compacted = compactUrl(long, 'https://example.com', 50);
  assert.equal(compacted.length, 50);
  assert.ok(compacted.endsWith('…'));
});

test('formatSnapshot outputs compact ref lines and enforces maxChars budget', () => {
  const data = {
    title: 'Login Page',
    url: 'https://app.example.com/login',
    filter: 'interactive',
    viewportOnly: true,
    totalMatched: 5,
    count: 3,
    elements: [
      { ref: 'e1', tag: 'input', type: 'email', label: 'Email', placeholder: 'you@example.com', required: true },
      { ref: 'e2', tag: 'button', text: 'Sign in' },
      { ref: 'e3', tag: 'a', text: 'Forgot password', href: 'https://app.example.com/reset' },
    ],
  };

  const snap = formatSnapshot(data, { maxChars: 2000 });
  assert.match(snap.text, /^# Login Page \(https:\/\/app\.example\.com\/login\) \| 3\/5 interactive \(viewport\)/);
  assert.match(snap.text, /\[e1\] input\[email\] "Email" ph="you@example\.com" req/);
  assert.match(snap.text, /\[e2\] btn "Sign in"/);
  assert.match(snap.text, /\[e3\] link "Forgot password" -> \/reset/);
  assert.match(snap.text, /\+2 more/);

  const tight = formatSnapshot(data, { maxChars: 130 });
  assert.ok(tight.lines.length < 3);
  assert.match(tight.text, /\+\d+ more/);
});

test('diffSnapshots ignores shifted ref numbers and returns only semantic changes', () => {
  const prev = formatSnapshot({
    title: 'App',
    url: 'https://app.test/',
    filter: 'interactive',
    viewportOnly: true,
    totalMatched: 2,
    count: 2,
    elements: [
      { ref: 'e1', tag: 'button', text: 'Save' },
      { ref: 'e2', tag: 'button', text: 'Cancel' },
    ],
  });

  const unchanged = diffSnapshots(prev, prev);
  assert.match(unchanged, /No visible changes/);

  const shifted = formatSnapshot({
    title: 'App',
    url: 'https://app.test/',
    filter: 'interactive',
    viewportOnly: true,
    totalMatched: 3,
    count: 3,
    elements: [
      { ref: 'e1', tag: 'button', text: 'Close Banner' },
      { ref: 'e2', tag: 'button', text: 'Save' },
      { ref: 'e3', tag: 'button', text: 'Cancel' },
    ],
  });

  const diff = diffSnapshots(prev, shifted);
  assert.match(diff, /\+1 -0/);
  assert.match(diff, /\+ \[e1\] btn "Close Banner"/);
  assert.doesNotMatch(diff, /Save/);
  assert.doesNotMatch(diff, /Cancel/);
});

test('cleanPageText collapses blank lines and supports offset pagination', () => {
  const raw = 'Line 1   \r\n\r\n\r\n\r\nLine 2\n\n\n\nLine 3';
  const cleaned = cleanPageText(raw, { maxChars: 100 });
  assert.equal(cleaned, 'Line 1\n\nLine 2\n\nLine 3');

  const page1 = cleanPageText('0123456789abcdefghij', { maxChars: 10, offset: 0 });
  assert.match(page1, /^0123456789\n\.\.\.\[chars 0-10\/20; pass offset=10 for more\]$/);

  const page2 = cleanPageText('0123456789abcdefghij', { maxChars: 10, offset: 10 });
  assert.equal(page2, 'abcdefghij');
});

test('formatPageList filters by query, activeOnly, and limit', () => {
  const pages = [
    { index: 0, title: 'GitHub', url: 'https://github.com/hsangrento/zen-mcp', active: true },
    { index: 1, title: 'MDN Web Docs', url: 'https://developer.mozilla.org', active: false },
    { index: 2, title: 'GitHub Issues', url: 'https://github.com/issues', active: false },
  ];

  const all = formatPageList(pages);
  assert.match(all, /\[0\]\* GitHub/);
  assert.match(all, /\[1\]  MDN Web Docs/);

  const filtered = formatPageList(pages, { query: 'github' });
  assert.match(filtered, /GitHub/);
  assert.doesNotMatch(filtered, /MDN/);

  const active = formatPageList(pages, { activeOnly: true });
  assert.equal(active.split('\n').length, 1);

  const limited = formatPageList(pages, { limit: 1 });
  assert.match(limited, /\+2 more tabs/);
});

test('formatFormFields compacts options and omits defaults', () => {
  const out = formatFormFields([
    { ref: 'e1', tag: 'input', type: 'text', name: 'q', placeholder: 'Search' },
    { ref: 'e2', tag: 'select', name: 'country', totalOptions: 200 },
  ]);
  assert.match(out, /\[e1\] input\[text\] name=q ph="Search"/);
  assert.match(out, /\[e2\] select name=country \(200 opts\)/);
});
