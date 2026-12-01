# zen-mcp

Token-efficient MCP server for **Zen Browser** automation over **WebDriver BiDi** (WebSocket). No Playwright, no Selenium, no browser drivers.

Built to dramatically cut LLM token and rate-limit consumption during browser automation while fixing selector, Windows lifecycle, and DOM interaction bugs.

## What's New in v2.0

* **~85–90% lower token usage** via compact `@ref` snapshots (`[e1] btn "Sign in"`), viewport-first interactive filtering, incremental `diff=true` snapshots, bounded output caps, and compressed JPEG screenshots by default.
* **Ref-based targeting (`e1`, `e2`, ...)** backed by in-page `WeakRef` registry — eliminates broken CSS selectors (`"button"`, unescaped `radix-:r1:` IDs) and works inside open Shadow DOM.
* **Multi-step `zen_batch`** — execute navigate, wait, fill, click, press_key, scroll in **one MCP turn** with optional trailing compact/diff snapshot.
* **Real BiDi pointer clicks** (`input.performActions`) with synthetic fallback, plus **`contenteditable`** support for modern editors.
* **Single-call `zen_wait_for`** using an in-page `MutationObserver` (zero WebSocket polling loops).
* **Cross-platform Windows/macOS/Linux support** — `launch-zen.ps1`, OS-aware hints, and clean `session.end` on `stdin` close to prevent Zen zombie sessions on Windows.
* **Proper MCP error signaling** (`isError: true`) on missing elements, stale refs, JS exceptions, and timeouts.

## Quick Setup

### 1. Start Zen Browser with Remote Debugging

**Windows (PowerShell):**
```powershell
.\launch-zen.ps1
```
or manually:
```powershell
& "C:\Program Files\Zen Browser\zen.exe" --remote-debugging-port 9222
```

**macOS:**
```bash
./launch-zen.sh
# or: /Applications/Zen.app/Contents/MacOS/zen --remote-debugging-port 9222
```

**Linux:**
```bash
zen-browser --remote-debugging-port 9222
```

### 2. Install & Configure MCP Client

```bash
git clone https://github.com/hsangrento/zen-mcp.git
cd zen-mcp
npm install
```

Add to your MCP client config (Claude Code, Antigravity, Cursor, etc.):

```json
{
  "mcpServers": {
    "zen-browser": {
      "command": "node",
      "args": ["C:/path/to/zen-mcp/server.mjs"]
    }
  }
}
```

## Tools

### Navigation & Tabs
| Tool | Description |
|------|-------------|
| `zen_list_pages` | Compact tab list with real titles and URLs (`query`, `activeOnly`, `limit`) |
| `zen_select_page` | Switch active tab by `index` or `query` and focus it in Zen |
| `zen_new_tab` | Open a new tab |
| `zen_close_tab` | Close a tab by index |
| `zen_navigate` | Navigate to URL, return title + final URL (optional inline `snapshot: true`) |

### Inspect (Low-Token)
| Tool | Description |
|------|-------------|
| `zen_snapshot` | Compact `@e1` interactive viewport snapshot; supports `diff: true`, `filter`, `viewportOnly`, `maxElements`, `maxChars`, `selector`, `includeShadow` |
| `zen_screenshot` | JPEG by default (`quality: 65`), supports `ref`/`selector` clip or `savePath` (0 image tokens) |
| `zen_get_page_text` | Cleaned main content text (`mainOnly: true`), `selector`, `maxChars` cap, and `offset` pagination |
| `zen_get_form_fields` | Visible form fields with `@e` refs; skips hidden inputs and summarizes long `<select>` elements by default |

### Interact
| Tool | Description |
|------|-------------|
| `zen_click` | Real BiDi pointer click by `ref` or `selector` (reports URL change if navigated) |
| `zen_fill` | Fill `<input>`, `<textarea>`, or `contenteditable` by `ref` or `selector` (`submit: true` presses Enter) |
| `zen_select_option` | Select dropdown option by value or text |
| `zen_check` | Toggle checkbox, radio, or ARIA switch |
| `zen_press_key` | Keyboard input + modifiers (`ctrl`, `shift`, `alt`, `meta`) |
| `zen_scroll` | Scroll page or element into view; returns scroll percentage |
| `zen_batch` | Execute multiple steps in a single turn with optional trailing `compact` or `diff` snapshot |
| `zen_fill_form` | Batch form helper (alias over `zen_batch`) |

### Utility
| Tool | Description |
|------|-------------|
| `zen_evaluate` | Execute JS expression or statements with bounded output (`maxChars`) and real exception reporting |
| `zen_wait_for` | Single-call in-page `MutationObserver` wait for `text` or `selector` (`visible` / `attached` / `hidden`) |
| `zen_wait` | Sleep N ms (max 30000) |
| `zen_reconnect` | Cleanly reset BiDi session and reconnect |

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `ZEN_HOST` | `127.0.0.1` | Remote debugging host |
| `ZEN_DEBUG_PORT` | `9222` | Remote debugging port |

## Testing & Benchmark

```bash
npm test        # Unit + full MCP stdio/BiDi mock integration suite
npm run benchmark  # Compare v1 vs v2 token/char payloads
```

## License

MIT
