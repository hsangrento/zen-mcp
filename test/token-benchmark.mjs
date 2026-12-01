import { diffSnapshots, formatFormFields, formatPageList, formatSnapshot } from '../src/formatters.mjs';

function legacySnapshot(elements) {
  return JSON.stringify({ count: elements.length, elements }, null, 2);
}

function legacyPageList(tabs) {
  return JSON.stringify(
    tabs.map((t, i) => ({
      index: i,
      contextId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      url: t.url,
      active: t.active,
      children: 0,
    })),
    null,
    2
  );
}

function legacyFormFields() {
  const fields = [];
  for (let i = 0; i < 12; i++) {
    fields.push({
      index: i, tag: 'input', type: 'hidden', name: `_csrf_${i}`, id: '',
      selector: `input[name="_csrf_${i}"]`, value: 'tok_' + 'x'.repeat(64),
      placeholder: '', label: '', required: false, disabled: false, visible: false,
    });
  }
  fields.push({
    index: 12, tag: 'select', type: 'select-one', name: 'country', id: 'country',
    selector: '#country', value: 'TR', placeholder: '', label: 'Country',
    required: true, disabled: false, visible: true,
    options: Array.from({ length: 195 }, (_, i) => ({
      value: `C${i}`, text: `Country Name ${i}`, selected: i === 10,
    })),
  });
  return JSON.stringify(fields, null, 2);
}

const fullDomElements = Array.from({ length: 250 }, (_, i) => ({
  tag: i % 3 === 0 ? 'a' : i % 3 === 1 ? 'button' : 'p',
  selector: i % 3 === 0 ? 'a' : i % 3 === 1 ? 'button' : 'p',
  href: i % 3 === 0 ? `https://shop.example.com/products/item-${i}?utm_source=homepage&utm_campaign=spring_2026_promo&ref=nav_grid` : undefined,
  text: `Product Card Item #${i} - High performance wireless gadget`,
  ariaLabel: i % 3 === 1 ? `Add product ${i} to cart` : undefined,
}));

const viewportInteractive = fullDomElements
  .filter((e) => e.tag !== 'p')
  .slice(0, 35)
  .map((e, i) => ({ ref: `e${i + 1}`, ...e }));

const v1Snap = legacySnapshot(fullDomElements);
const v2Snap = formatSnapshot({
  title: 'Example Store',
  url: 'https://shop.example.com/',
  filter: 'interactive',
  viewportOnly: true,
  totalMatched: 167,
  count: viewportInteractive.length,
  elements: viewportInteractive,
}).text;

const snapPrev = formatSnapshot({
  title: 'Example Store',
  url: 'https://shop.example.com/',
  filter: 'interactive',
  viewportOnly: true,
  totalMatched: 35,
  count: 35,
  elements: viewportInteractive,
});
const snapAfterModal = formatSnapshot({
  title: 'Example Store',
  url: 'https://shop.example.com/',
  filter: 'interactive',
  viewportOnly: true,
  totalMatched: 37,
  count: 37,
  elements: [
    ...viewportInteractive,
    { ref: 'e36', tag: 'button', text: 'Proceed to Checkout' },
    { ref: 'e37', tag: 'button', text: 'Continue Shopping' },
  ],
});
const v2Diff = diffSnapshots(snapPrev, snapAfterModal);

const tabs = Array.from({ length: 50 }, (_, i) => ({
  index: i,
  title: `Workspace Tab ${i} - Documentation & PRs`,
  url: `https://github.com/hsangrento/project-${i}/pull/${100 + i}`,
  active: i === 0,
}));
const v1Tabs = legacyPageList(tabs);
const v2Tabs = formatPageList(tabs, { limit: 30 });

const v1Form = legacyFormFields();
const v2Form = formatFormFields([
  { ref: 'e1', tag: 'select', name: 'country', label: 'Country', value: 'TR', required: true, totalOptions: 195 },
]);

const rows = [
  ['Page Snapshot (250 DOM -> viewport interactive)', v1Snap.length, v2Snap.length],
  ['Post-Click Update (Full Re-Snapshot -> diff=true)', v1Snap.length, v2Diff.length],
  ['Tab List (50 open tabs)', v1Tabs.length, v2Tabs.length],
  ['Form Fields (12 hidden + 195-opt select)', v1Form.length, v2Form.length],
];

console.log('Scenario                                           | v1 chars  | v2 chars | Savings');
console.log('---------------------------------------------------+-----------+----------+--------');
for (const [name, oldLen, newLen] of rows) {
  const pct = (((oldLen - newLen) / oldLen) * 100).toFixed(1);
  console.log(`${name.padEnd(50)} | ${String(oldLen).padStart(9)} | ${String(newLen).padStart(8)} | -${pct}%`);
}
