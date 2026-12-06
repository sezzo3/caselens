# CaseLens

CaseLens is a Manifest V3 Chrome extension for OSINT and case-tracking page analysis. It extracts readable page text, tables and repeated records on demand, sends bounded context to a provider you choose, validates the response, and displays entities, relationships, events and claims. Findings are model assertions, not verified facts: check the evidence against the original page.

This is the v0.1.0 candidate, not a published release. There is no Chrome Web Store listing. Manual Chrome acceptance and P1 triage are still required before tagging; see [the dogfood checklist](docs/DOGFOOD.md) and [changelog](CHANGELOG.md).

## Install (load unpacked)

Use a current desktop Chrome with side-panel support and Node.js 20+ for development and the optional bridge.

```sh
cd /Users/sezginb/caselens
npm ci
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `/Users/sezginb/caselens` (the directory containing `manifest.json`, not `src/`).
3. Pin CaseLens from Chrome's Extensions menu if desired. Click its toolbar action to open the side panel on an ordinary HTTP(S) page.
4. After updating files, rebuild when necessary and click **Reload** on the extension card. Reopen the panel.

D3, PDF.js and the extraction bundle are packaged locally; no CDN scripts are loaded. Licence selection for the project remains TBD; dependency notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Provider options and storage

Open **Provider options** in the panel, choose a provider, enter an available model and any required API key, then click **Save options**. The seven choices are:

| Choice | Setup |
| --- | --- |
| LLMGate | API key; default model `zai_coding_openai/glm-5.3-flash` |
| OpenRouter | API key and explicit model ID |
| ChatGPT (OpenAI) | API key; default `gpt-4o-mini` (not a ChatGPT subscription login) |
| Claude (Anthropic) | API key; default `claude-sonnet-4-5` |
| Local (Ollama, LM Studio…) | Running OpenAI-compatible server, base URL and installed model; default `http://127.0.0.1:11434/v1`, `qwen2.5:7b` |
| Remote over SSH | Running companion bridge, SSH settings and model served at the remote AI port |
| Custom OpenAI-compatible | API base URL, model and key if required |

Defaults are configuration presets, not a guarantee that an account can use that model. Local/Custom URLs must use HTTPS, except explicit loopback HTTP, and end in `/v1` or `/api/v1`; embedded credentials, query strings and fragments are rejected. Saving Local/Custom asks Chrome for endpoint permission. The old optional origin is revoked when changed or switched away.

Read the privacy warnings in the actual [options page](src/options.html):

- Settings, API keys, bridge pairing tokens, SSH configuration, stored cases and capture state use `chrome.storage.local`, not sync storage. These values are unencrypted in the browser profile. Masked inputs are not encryption; blank key/token fields retain the saved value rather than deleting it.
- Keys go only to the selected provider endpoint; bridge pairing tokens go only to the loopback bridge. Hosted providers, and the remote AI endpoint reached through SSH, receive the page context you approve. Their retention policies are outside CaseLens's control.
- SSH passwords and key passphrases are entered in the panel and held in memory, never saved. Prefer SSH-agent authentication.
- The optional passphrase is a UI-convenience lock only, using salted SHA-256 and failed-attempt backoff. It does not encrypt keys or stop someone with browser-profile access.
- Live analysis/extraction is held in panel/service-worker memory; capture results are also stored locally. The case-store API persists structured findings and evidence, not full raw page text by default. **The current panel does not yet connect successful analyses to that case-store API**; see limitations below.

## Analyse a page and inspect results

1. Open a readable article, Wikipedia page or discussion thread; click CaseLens to open the side panel.
2. A fresh panel shows **DEMO DATA**, loaded from packaged fixtures without a key or provider request. There is no separate demo switch. Reopen the panel to return to its startup demo; do not mistake it for analysis of the active page.
3. Click **Analyse this page**. Extraction is local first. With a configured provider, the first analysis shows an **Allow / Deny** card with provider, model, destination host, approximate payload characters and approximate input cost. Inspect it before allowing. Without a hosted-provider key, use the options link in the error state.
4. Leave **Remember for this session** unchecked while testing. Subsequent non-local/non-SSH requests above 4,000 characters ask again unless remembered; approvals reset on service-worker restart or relevant settings changes. Cost estimates use characters/4 and a small price table, exclude output/repair costs, and are not spending limits. Unknown prices are not guaranteed free.
5. Allow to send the prepared context; Deny sends no page data to the provider. Approvals expire after two minutes and are bound to the page and settings. Keep the tab stable; retry if it changes.
6. On success inspect the extraction status (strategy, confidence, size, warnings and truncation), expandable preview and chart tabs:
   - **Entities:** D3 relationship graph; node size reflects mentions.
   - **Timeline:** dated events, unknown dates last.
   - **Claims:** stance matrix by maker and subject.
   - **Correlations:** entity co-mentions in shared extraction blocks, not proof of causation.
   - **Raw JSON:** validated analysis as literal text.
7. Hover or focus marks/cells to inspect evidence quotes. Sparse pages can legitimately produce empty states; schema validation does not establish factual accuracy.

## Cases, export and Clear case

The storage module supports named cases, naive name/alias merging and a 500-entity cap. The panel lists already stored cases, but currently has no create-case control or automatic save of a live analysis. Selecting a stored case also does not load its charts. On a clean profile, case selection, durable analysis storage and meaningful case export therefore cannot be completed through the UI. This is an integration gap to triage before release, not an instruction to seed browser storage manually.

Where a stored case exists, select it and click **Export case**. It downloads `case-<name>-<date>.json`. The active Entities/Timeline view additionally exports static SVG; Claims/Correlations exports a static HTML table; Raw JSON exports only case JSON. The JSON comes from the selected stored case, while chart/table exports use the displayed analysis: until case-view wiring is fixed, do not assume those represent the same case. With no selection the panel reports “Select a case before exporting.”

Exports are unencrypted, outside browser storage and outside **Clear case**. SVG exports exclude scripts, event handlers, external references and `foreignObject`; HTML exports have a restrictive CSP and no scripts.

**Clear case** deletes the selected stored case, clears capture storage, panel previews, tool context and pending analysis approval. It does not erase provider settings, keys, other cases or downloads. Already-dispatched provider requests cannot be recalled. With no selected case it clears transient state, not an otherwise unselected stored case. Verify real persistence/deletion during dogfood; an empty selector is not proof of data deletion.

## Optional capture: pagination and infinite scroll

Ordinary analysis is single-page; capture is opt-in only. Choose a mode and click **Start capture**. Click **Stop** to cancel. Capture displays extraction results; **Analyse this page currently re-extracts the active page rather than consuming the saved multipage capture**.

- **Next pages:** at most five pages; follows same-origin `rel="next"` anchors, stops on repeats, missing/disabled/forbidden controls or cross-origin targets. The runtime supports explicitly picked controls, but the panel currently exposes no picker; arbitrary “Next” buttons are not supported through this UI.
- **Infinite scroll:** at most 20 iterations or 500 harvested rows; stops after three unchanged samples and attempts to restore scroll positions. It does not click login, subscription or consent controls. Scrolling can trigger the site's own network activity.
- Shared output budget is 60,000 characters, with a two-minute session time bound and navigation timeout. Tab changes cancel capture; infinite-scroll URL changes cancel it too. Pagination intentionally navigates within its session.

Use only pages you are entitled to access. Capture is not a paywall/login bypass.

## Optional companion bridge: MCP and SSH

The Node bridge is needed only for user-invoked MCP tools or remote-AI-over-SSH, not ordinary hosted/local analysis or demos. It binds to `127.0.0.1:8765` and accepts only the configured extension Origin.

1. Copy the unpacked extension's 32-character ID from `chrome://extensions` into a local `bridge/extension-id.txt` file, or set `CASELENS_EXTENSION_ID` in the terminal that starts the bridge.
2. Install its dependencies and create a local MCP config:

   ```sh
   cd /Users/sezginb/caselens
   npm ci --prefix bridge
   cp bridge/mcp.json.example bridge/mcp.json
   # Edit bridge/mcp.json before starting; see below.
   node bridge/server.js
   ```

   Do not overwrite an existing config. For bridge-only connection/SSH testing with no MCP servers, use `{"mcpServers":{}}`. The example filesystem server launches through `npx`; review its command and replace `/path/allowed/by/user` with a deliberately permitted directory. It may download a package. Never grant a sensitive directory just to complete a test. Restart the bridge after local config edits; the extension cannot add/change servers over WebSocket.
3. On first run the terminal says the pairing token was created in the owner-only `.token` file. **It does not print the token.** Read `bridge/.token` locally in an editor and paste it into the masked pairing field; never share it in bug reports. Its file mode is `0600`.
4. In **Provider options**, enable **MCP bridge**, use port `8765`, enter the token and save. Reopen the panel or use **Reconnect**; check the connection-status indicator. Selecting Remote over SSH also enables bridge connection use. Blank retains the saved token; it is never redisplayed.
5. For MCP, expand **MCP tools**, refresh, select a tool and enter JSON-object arguments. **Review tool call** shows the server/tool and editable canonical arguments. Only **Confirm once** sends it; Reject sends no call. Every call requires fresh confirmation; there is no persistent tool allowlist or autonomous model-to-tool loop. Treat descriptions/results as untrusted data. **Include this result in next analysis** opts in to sending that result once as untrusted context.
6. For SSH, select **Remote over SSH** in options; set host, port, user, auth mode, key path if applicable, remote AI port and model. The tunnel targets the remote AI service; the effective provider URL is assigned from the bridge's loopback port, not an arbitrary Base URL field. Use the panel's SSH controls to open it, review the host/user/port/auth connection card, then independently verify an unknown host's displayed SHA256 fingerprint before confirming. Changed keys are refused. Enter passwords/passphrases only in the masked panel field when needed.
7. Keep the bridge running while using SSH/MCP. Tunnel status can be refreshed; disconnect, token rotation and bridge shutdown close tunnels. There is no automatic reconnect loop after sleep/network change. Reconnect and explicitly reopen as needed.

To rotate a token, run `node bridge/server.js --rotate` in another terminal, then locally read the replacement, update options and reconnect. Never commit `bridge/.token`, `extension-id.txt`, `mcp.json` or `known_hosts.json`; these are ignored. See [bridge protocol/security details](bridge/README.md) for transport limits and accepted local-only risks, including other local processes accessing an open forwarded port and bounded availability disruption by local connection floods. Do not trust an arbitrary MCP server with credentials; token-echo suppression is defense-in-depth, not a general data-flow guarantee.

## Known limitations and failure states

- Text is capped at 60,000 characters; long threads truncate. Extraction is main-frame and bounded, not a complete archive of dynamic sites or embedded frames.
- Entity merging uses normalized names/aliases, not reliable identity resolution. Correlations and model evidence need human review.
- Case create/save/load wiring, selected-case/view alignment and capture-to-analysis integration are incomplete as described above. Automated component tests do not replace end-to-end Chrome acceptance.
- Packaged PDF.js extracts text-layer PDFs, up to 100 pages plus the character cap. Scanned PDFs report `no-text-layer-ocr-not-supported`; no OCR. Direct PDF URLs and explicit PDF embeds are routed; a response served from an unrecognizable URL may not be detected.
- `file:` access needs **Allow access to file URLs** on the extension card. Browser-internal pages and Chrome Web Store pages cannot be analysed.
- Missing/wrong keys, local-server failures and malformed model responses surface errors. JSON repair is bounded; a failed repair can expose raw output in a collapsed text-only section while retaining extraction for inspection.
- SSH requires the running bridge and remote AI server. Model availability, provider billing and network connectivity remain external dependencies.
- No Chrome Web Store distribution yet. Manual acceptance and any P1 fixes must precede the `v0.1.0` tag.

## Automated verification

From the project root (after installing root and bridge dependencies):

```sh
node --test tests/
node --test bridge/*.test.mjs bridge/test.mjs
npm run verify-bundle
```

Bridge tests use local mock MCP/SSH/HTTP services, not real provider credentials. For the human-only Chrome session and pre-tag sign-off use [docs/DOGFOOD.md](docs/DOGFOOD.md). Documentation preparation does not claim that session has passed.
