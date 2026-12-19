# zen-mcp (v2.0)

[![CI](https://github.com/hsangrento/zen-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/hsangrento/zen-mcp/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-20%20%7C%2022-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Protocol](https://img.shields.io/badge/Protocol-W3C%20WebDriver%20BiDi-58a6ff)](https://w3c.github.io/webdriver-bidi/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Token-efficient **Model Context Protocol (MCP)** server for **Zen Browser** automation over **W3C WebDriver BiDi (WebSocket)**.  
No Playwright. No Selenium. No browser drivers.

> **Upstream Credit & Evolution:** Re-architected as modular v2.0 building upon the [`sh6drack/zen-mcp`](https://github.com/sh6drack/zen-mcp) reference design — redesigned to cut LLM token consumption by **68.6% to 99.8%** across core inspection payloads (**-94.4% combined** in `npm run benchmark`), replace fragile CSS selectors with `WeakRef`-backed `@ref` handles + open Shadow DOM support, add cross-platform Windows/macOS/Linux lifecycle safety, and ship with a 17-test automated suite + 6-job CI matrix.

---

## Benchmark: v1 vs v2 LLM Payload Size

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/benchmark-v1-vs-v2-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/benchmark-v1-vs-v2-light.svg">
  <img alt="zen-mcp v1 vs v2 LLM Payload Reduction Benchmark (-94.4% total)" src="./docs/benchmark-v1-vs-v2-light.svg" width="880">
</picture>

Measured deterministically via `npm run benchmark` (`test/token-benchmark.mjs` — synthetic payload comparison comparing upstream v1 JSON responses against v2 compact formatters):

| Scenario | v1 (chars) | v2 (chars) | Reduction |
|---|---:|---:|---:|
| Page Snapshot (250 DOM nodes → viewport interactive) | 46,918 | 4,030 | **-91.4%** |
| Post-Click Update (Full Re-Snapshot → `diff=true`) | 46,918 | 75 | **-99.8%** |
| Form Fields (12 hidden + 195-option `<select>`) | 24,434 | 58 | **-99.8%** |
| Tab List (50 open tabs) | 9,281 | 2,917 | **-68.6%** |
| **Combined Total (4 scenarios)** | **127,551** | **7,080** | **-94.4%** |

---

## Architecture Comparison: `sh6drack/zen-mcp` (v1) vs `hsangrento/zen-mcp` (v2)

```text
MCP Client (Claude Code / Cursor / Antigravity)
        │  JSON-RPC over stdio
        ▼
  zen-mcp v2 (modular ESM: server.mjs + src/{tools,bidi,dom-scripts,formatters,platform}.mjs)
        │  W3C WebDriver BiDi (WebSocket, zero polling)
        ▼
  Zen Browser (--remote-debugging-port 9222)
```

| Capability | Upstream v1 (`sh6drack/zen-mcp`) | Re-architected v2 (`hsangrento/zen-mcp`) |
|---|---|---|
| **Codebase Structure** | Single monolithic `server.mjs` (1,095 lines) | Modular 6-file ESM architecture (`src/{bidi,dom-scripts,formatters,platform,tools}.mjs`) |
| **Tools** | 20 tools | **21 tools** (`+zen_batch` multi-step single-turn execution) |
| **DOM Inspection & Targeting** | Raw JSON + fragile CSS selectors | Compact `@ref` (`e1, e2...`), in-page `WeakRef` registry, open **Shadow DOM**, `diff=true`, viewport-first caps |
| **Click & Rich Input** | Synthetic `el.click()` only | Real BiDi pointer click (`input.performActions`) + synthetic fallback + `contenteditable` support |
| **Waiting (`zen_wait_for`)** | 250ms WebSocket polling loop | Single-call in-page **`MutationObserver`** (0 polling loops) |
| **Screenshots** | Full-page PNG base64 | Compressed JPEG (`quality: 65`) default, ref/selector clipping, `savePath` (0 image tokens) |
| **MCP Error Signaling** | Plain error text | Proper MCP `isError: true` on missing refs, stale refs, JS exceptions & timeouts |
| **Cross-Platform & Docker** | macOS-focused (`launch-zen.sh`) | Windows (`launch-zen.ps1`), macOS, Linux, `stdin` close `session.end` zombie-session cleanup, `Dockerfile` |
| **Testing & CI** | No test files / no CI | **17 automated tests** (unit + DOM + MCP stdio/BiDi mock E2E) · **6/6 CI matrix** (Ubuntu/Windows/macOS × Node 20 & 22) |

---

## Quick Setup

### 1. Start Zen Browser with Remote Debugging

**Windows (PowerShell):**
```powershell
.\launch-zen.ps1
```

**macOS / Linux:**
```bash
./launch-zen.sh
# or: zen-browser --remote-debugging-port 9222
```

### 2. Install & Configure MCP Client

```bash
git clone https://github.com/hsangrento/zen-mcp.git
cd zen-mcp
npm install
```

Add to your MCP client config (Claude Code, Cursor, Antigravity, etc.):

```json
{
  "mcpServers": {
    "zen-browser": {
      "command": "node",
      "args": ["/absolute/path/to/zen-mcp/server.mjs"]
    }
  }
}
```

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `ZEN_HOST` | `127.0.0.1` | Remote debugging host |
| `ZEN_DEBUG_PORT` | `9222` | Remote debugging port |

---

## Testing & Verification

```bash
npm test            # 17 unit + DOM + MCP stdio/BiDi mock integration tests
npm run benchmark   # Reproduce v1 vs v2 payload comparison
```

---

## License

MIT — see [LICENSE](LICENSE).
