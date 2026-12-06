# CaseLens

CaseLens is a Manifest V3 Chrome extension for turning a web page into an evidence-backed case view. It extracts page content on demand, sends the bounded text to your chosen AI provider, and charts the validated entities, relations, events and claims.

## Install

1. Run `npm install` and `npm run build`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**.
3. Select this `caselens/` directory.

Licence TBD.

## Choose a provider

Open **Provider options** in the panel. Choose LLMGate, OpenRouter, ChatGPT (OpenAI), Claude (Anthropic), Local, or Custom OpenAI-compatible, then enter the model and any required API key. Local and Custom also accept a base URL; the local default is `http://127.0.0.1:11434/v1` for Ollama. Settings are stored in `chrome.storage.local`. Hosted providers receive the extracted page text when you analyse a page.

Remote-over-SSH settings are present in the options UI, but its companion bridge is not included in the Phase 3 build.

## Analyse and read charts

Open a page and click **Analyse this page**. Ordinary analysis is single-page and read-only. The result shows extraction strategy, confidence, size, truncation and warnings, plus a metadata/structured-row preview.

Use the panel tabs to inspect:

- **Entities:** relationship graph, with node size based on mentions.
- **Timeline:** events ordered by date, with unknown dates last.
- **Claims:** stance matrix by maker and subject.
- **Correlations:** entity co-mentions in shared extraction blocks.
- **Raw JSON:** the validated analysis as literal text.

Hover or focus chart marks/cells to see evidence quotes. When no live analysis is loaded, the panel shows clearly labelled demo data from packaged `panel/demo/` fixtures; demo values are not presented as a live page analysis.

## Export a case

Select a case and click **Export case**. CaseLens downloads `case-<name>-<date>.json` containing the complete stored case, including entities, relations, events, claims and analysis provenance. The active Entities or Timeline tab also downloads a static SVG; Claims or Correlations also downloads a static HTML table with evidence. Raw JSON exports only the case JSON.

Exports are unencrypted and are not removed by **Clear case**. SVG exports contain no scripts, event handlers, external references or `foreignObject`; HTML exports use a `default-src 'none'` CSP and no scripts.

## Optional bounded capture

Use **Start capture** only when you want more than the current page:

- **Next pages:** up to five pages, stopping on repeated content, unavailable/disabled Next, cross-origin targets or cancellation.
- **Infinite scroll:** up to 20 scrolls, 500 harvested rows or three unchanged samples, with scroll restoration.

All pages share one 60,000-character budget. **Stop** cancels capture. No consent, login or subscription control is activated. Scrolling can trigger page-initiated network activity.

## PDFs and restricted pages

Direct PDF URLs, PDF responses and explicit PDF embeds use the packaged PDF.js worker. Text extraction is capped at 100 pages and the shared character budget. Scanned PDFs return `no-text-layer-ocr-not-supported`; OCR is not attempted.

Local `file:` pages and PDFs require **Allow access to file URLs** for CaseLens in `chrome://extensions`. Browser-internal pages and the Chrome Web Store cannot be analysed.

### Optional bridge panel (Phase 4)

In Provider options enable MCP bridge (or select Remote over SSH), enter its loopback port and pairing token, and save. The token input clears after saving and is never restored; blank retains the saved token in `chrome.storage.local`. The bridge connection is owned by the service worker and started lazily from the panel. The status indicator and Reconnect button report connection failures without exposing wire data.

Open **MCP tools**, refresh, select a tool and enter JSON object arguments. **Review tool call** shows the server, tool name and exact frozen arguments; only **Confirm once** sends it. Reject sends no tool call. There are no persistent approvals or model-driven tool calls. Output and tool descriptions are untrusted literal text. Select **Include this result in next analysis** to send a result once, inside the existing nonce-delimited untrusted metadata section alongside page context.

SSH settings define the configured tunnel. Open requires a separate connection review. For an unknown host key the panel displays the fingerprint returned by the bridge; independently verify it before confirming. Confirm resubmits the exact fingerprint; Reject acknowledges cancellation with the existing authenticated `tunnel/close` RPC (no allocated ID, so no connection opens). Changed host keys remain refused by the bridge. Fingerprints are returned in open/status responses for display only. Passwords/passphrases can be entered in the panel's masked memory-only input and are never saved. Refresh checks tunnel status; close/reconnect invalidates the service worker's in-memory analysis endpoint. There is no automatic reconnect loop.

Validation is automated without Chrome or production endpoints: `node --test tests/` (mock WebSocket + DOM), `node --test bridge/*.test.mjs bridge/test.mjs` (existing local mock services), `npm run build`, `npm run verify-bundle`.
