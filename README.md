# CaseLens

CaseLens is a Manifest V3 Chrome extension for turning a web page into an evidence-backed case view. It extracts page content on demand, sends the bounded text to your chosen AI provider, and charts the validated entities, relations, events and claims.

## Install

1. Run `npm install` and `npm run build`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**.
3. Select this `caselens/` directory.

Licence TBD.

## Choose a provider

Open **Provider options** in the panel. Choose LLMGate, OpenRouter, ChatGPT (OpenAI), Claude (Anthropic), Local, or Custom OpenAI-compatible, then enter the model and any required API key. Local and Custom also accept a base URL; the local default is `http://127.0.0.1:11434/v1` for Ollama. Settings are stored in `chrome.storage.local`. Hosted providers receive the extracted page text when you analyse a page.

Remote-over-SSH uses the included Node companion in `bridge/`; see `bridge/README.md`.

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

Open **MCP tools**, refresh, select a tool and enter JSON object arguments. **Review tool call** shows the server, tool name and canonical JSON arguments, editable on the confirmation card; only **Confirm once** sends it. Invalid JSON or non-object arguments cannot be sent. Reject sends no tool call. Every call needs fresh per-call confirmation, including repeated identical calls; there is no persistent approval, remember option or storage-based bypass. There are no model-driven tool calls. Output and tool descriptions are untrusted literal text. Select **Include this result in next analysis** to send a result once, inside the existing nonce-delimited untrusted metadata section alongside page context.

SSH settings define the configured tunnel. Open requires a separate connection review. For an unknown host key the panel displays the fingerprint returned by the bridge; independently verify it before confirming. Confirm resubmits the exact fingerprint; Reject dismisses the host-key probe locally; no tunnel was allocated and no connection opens. Changed host keys remain refused by the bridge. Fingerprints are returned in open/status responses for display only. Passwords/passphrases can be entered in the panel's masked memory-only input and are never saved. Refresh checks tunnel status; close/reconnect invalidates the service worker's in-memory analysis endpoint. There is no automatic reconnect loop.

Validation is automated without Chrome or production endpoints: `node --test tests/` (mock WebSocket + DOM), `node --test bridge/*.test.mjs bridge/test.mjs` (existing local mock services), `npm run build`, `npm run verify-bundle`.
## Privacy and security (Phase 5)

- Analysis preflight extracts locally, then requires Allow/Deny before any provider request. Cards show provider/model/destination host and approximate payload/input cost. The first analysis for any provider is confirmed; subsequent paid/custom analyses over 4,000 approximate characters confirm again, unless **Remember for this session** is checked. Remembered approvals live only in SW memory (reset on SW restart or provider/model/key/endpoint changes). Estimates use chars/4 and an embedded approximate input-price table; output, repair and retry costs are excluded. Unknown model prices are unknown, not guaranteed free.
- SW approvals are single-use, expire after two minutes, and bind extracted text/tool context, tab ID/window ID/URL and the exact settings snapshot. Foreign senders, content-script senders and bare/replayed analysis requests are rejected. Content scripts do not initiate analysis messages: results return through targeted `executeScript`; SW attaches a trusted tab/URL/origin tag after checking the active tab did not change.
- SSH always has a separate connection card showing host/user/port/auth method, never credentials. MCP shows server/tool identity as literal text and canonical JSON arguments in an editable text field. The security-audit P1 amendment overrides the earlier draft: every tool call requires its own fresh confirmation, with no persistent allowlist or silent reuse.
- Optional options-page passphrase uses SubtleCrypto, random salt, SHA-256 and a constant-time fixed-length digest comparison. Each wrong attempt locks for at least 60 seconds with capped doubling backoff persisted locally. This is a UI-convenience lock, not encryption or a boundary against someone who controls the profile. API keys, bridge tokens and SSH settings remain unencrypted in `chrome.storage.local` regardless of the lock; no passphrase is required unless you set one.
- Cases/settings use only `chrome.storage.local`, never sync/localStorage. **Clear case** deletes the selected case's stored evidence, clears panel previews/tool context and pending analysis approval. Downloaded exports are not deleted. Already-dispatched provider requests cannot be recalled; clearing suppresses late panel results.
- The SW had only one HTTP call site, in `providers.chat`; it now goes through `providerFetch`, which accepts only the exact resolved provider scheme/host/port/API path, rejects credentials and disables redirects. Bridge traffic is separate authenticated loopback WebSocket transport (default `127.0.0.1:8765`), not a second HTTP fetch bypass. Custom/local optional host permission is requested on Save and the old optional origin revoked when changed or switched away.
- No remote executable imports, eval, CDN scripts or fonts; D3 and PDF.js are vendored. MV3's default already disallows remote scripts, so an override is not needed for that guarantee. An explicit equivalent `script-src 'self'; object-src 'self'` plus `base-uri 'none'` is included to meet the plan audit's stronger requirement.
- Extraction parsers mutate only detached clones, never the live DOM. Optional capture deliberately scrolls/restores or navigates a user-selected Next control; it injects no markup or login/consent UI. Models have no tools and cannot choose network/SSH/MCP destinations.
- Keys remain masked and stored only in the browser profile, sent only to the selected provider. Pairing tokens are never logged, including generation/rotation; obtain the owner-only `bridge/.token` file locally. SSH passwords/passphrases remain memory-only and are excluded from cards/logs/persistence.
- Token-echo filtering rejects decoded literal tokens in JSON keys/values and full-token base64/base64url encodings before exposing bridge responses. **Accepted residual:** deliberately split tokens (or arbitrary encodings/transforms) can evade echo suppression; it is defense-in-depth, not a general information-flow guarantee. Never use untrusted MCP servers with sensitive credentials.
- Friendly failure states keep scraped text available after JSON repair failure and show raw untrusted model output in a collapsed text-only section. Missing keys link to options; local/custom connectivity errors suggest checking the local server; restricted/empty pages and textless PDFs explain the limitation. Charts with fewer than two entities show an explicit empty state.

