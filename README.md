# CaseLens

CaseLens is an OSINT Chrome extension that turns selected web pages into evidence-linked case reports. It captures readable text, tables and repeated records on demand, sends context in bounded batches to your chosen AI provider, and turns validated results into entity maps, timelines, claims and co-mentions. Model findings are leads, not verified facts: check the quoted evidence against the original source.

[![CaseLens illustration: a glass lens connecting source pages to evidence nodes](docs/media/caselens-cover.webp)](https://baktiaya.com/#selected-work)

[Product gallery](https://baktiaya.com/#selected-work) · [Case study](https://baktiaya.com/work/caselens) · [Privacy policy](https://baktiaya.com/privacy) · [Terms of use](https://baktiaya.com/caselens-terms)

**[Install CaseLens from the Chrome Web Store](https://chromewebstore.google.com/detail/caselens/nkecingpanlijkdokkbkioencenfblkn)** (v0.1.21). Open the side panel and choose **Try demo** to explore it without an API key. See the [changelog](CHANGELOG.md) for version details.

## Development preview: 0.1.46

This is the latest locally tested build, not the version currently distributed by the Chrome Web Store. The preview adds full-tab evidence views, local DOCX and XLSX text import, and optional translation through the selected AI provider. Its AI Search uses live provider search when the configured connection supports it, or selected public sources otherwise. Review source quotations before relying on a finding.

The ChatGPT and Grok subscription helper is for unpacked development on Apple Silicon Macs. It is not available to installs from the Chrome Web Store. API-key connections are separate.

## Preview CaseLens

The portfolio gallery uses five example screenshots from the extension. Choose a view below to open its screenshot full-size:

| View | What it shows |
| --- | --- |
| [Entities](https://baktiaya.com/assets/caselens-gallery/entities.png) | A relationship map of names, organisations and places found in the source material. |
| [Timeline](https://baktiaya.com/assets/caselens-gallery/timeline.png) | A chronological view of dated events, with expandable entries to inspect the evidence. |
| [Claims](https://baktiaya.com/assets/caselens-gallery/claims.png) | A stance matrix organised by speaker and subject. |
| [Correlations](https://baktiaya.com/assets/caselens-gallery/correlations.png) | Shared passages where entities are mentioned together, not proof of a connection. |
| [AI research](https://baktiaya.com/assets/caselens-gallery/research.png) | The optional public-source research panel. It uses your configured model and searches two supported indexes, not the entire web. |

The cover above is an illustration. To explore the interface without a key, use **Try demo** inside the extension; that separate built-in demo uses synthetic data.

## Developer setup (load unpacked)

Use a current desktop Chrome with side-panel support and Node.js 20+ for development and the optional bridge.

```sh
cd caselens
npm ci
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `caselens` directory (the one containing `manifest.json`, not `src/`).
3. Pin CaseLens from Chrome's Extensions menu if desired. Click its toolbar action to open the side panel on an ordinary HTTP(S) page.
4. After updating files, rebuild when necessary and click **Reload** on the extension card. Reopen the panel.

D3, PDF.js and the extraction bundle are packaged locally; no CDN scripts are loaded. Licence selection for the project remains TBD; dependency notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Provider options and storage

Open **Provider options** in the panel, choose a provider and enter its API key if required. Click **Test connection**, pick a model from the dropdown, then click **Save options**. The test lists models without sending a page or generating a completion. The seven choices are:

| Choice | Setup |
| --- | --- |
| LLMGate | API key |
| OpenRouter | API key; catalogue filtered by the account’s provider settings |
| ChatGPT (OpenAI) | OpenAI API key (not a ChatGPT subscription login) |
| Claude (Anthropic) | Anthropic API key |
| Local (Ollama, LM Studio…) | Running OpenAI-compatible server with a model installed; default base URL `http://127.0.0.1:11434/v1` |
| Remote over SSH | Save SSH settings and open the tunnel in the side panel before testing |
| Custom OpenAI-compatible | API base URL that supports model listing, and a key if required |

The dropdown shows the provider’s reported text-capable catalogue where capability data is available. A listed model is not a guarantee of inference access, balance, quota, or support for the analysis request format. If an endpoint does not list models, CaseLens reports that instead of guessing. Local/Custom URLs must use HTTPS, except explicit loopback HTTP, and end in `/v1` or `/api/v1`; embedded credentials, query strings and fragments are rejected. Testing or saving a Local/Custom HTTPS endpoint can ask Chrome for permission to reach that specific origin. The old optional origin is revoked when changed or switched away.

Read the privacy warnings in the actual [options page](src/options.html):

- Settings, API keys, bridge pairing tokens, SSH configuration, and stored cases use `chrome.storage.local`, not sync storage. These values are unencrypted in the browser profile. Masked inputs are not encryption; blank key/token fields retain the saved value at the same provider endpoint rather than redisplaying it.
- Keys go only to the selected provider endpoint; bridge pairing tokens go only to the loopback bridge. Hosted providers, and the remote AI endpoint reached through SSH, receive the page context you approve. Their retention policies are outside CaseLens's control.
- SSH passwords and key passphrases are entered in the panel and held in memory, never saved. Prefer SSH-agent authentication.
- The optional passphrase is a UI-convenience lock only, using salted SHA-256 and failed-attempt backoff. It does not encrypt keys or stop someone with browser-profile access.
- Raw live extraction is held in panel/service-worker memory; new capture results are held in memory. Successful analyses persist merged structured findings, page URL/title and namespaced evidence quotes in the active case, not full raw page text.

## Analyse a page and inspect results

1. Open a readable article, Wikipedia page or discussion thread; click CaseLens to open the side panel.
2. Click **Try demo** to view packaged synthetic data without a key or provider request. **Back to my case** returns to your active case. Demo findings are not real analysis.
3. Check the provider and model shown by **Analyse this page**. Clicking the button authorises the selected provider to receive the captured passages and relevant page information, in multiple requests when needed. There is no separate confirmation. If a hosted provider needs a key, the panel shows how to set one.
4. Keep the side panel open while the model works. **Cancel analysis** stops waiting and prevents that run from saving, but it cannot recall a request the provider already received.
5. Using a hosted provider may cost money. Long captures are sent in sequential batches, without sampling or skipping captured passages. Each batch can be billed by the provider. All successful batches save together as one page analysis. If any batch fails, the case is not changed. Extra calls may also be made to the same model for evidence repair or connection retries. A changed tab or provider configuration before dispatch prevents the pending request from being sent.
6. On success inspect the extraction status (strategy, confidence, size, warnings and truncation), expandable preview and chart tabs:
   - **Entities:** D3 relationship graph; bubble size reflects mentions. Click a bubble or link to open its full saved evidence, scroll, and close with × or Escape.
   - **Timeline:** dated events, unknown dates last. Click a date and event title to expand its evidence.
   - **Claims:** stance matrix by maker and subject.
   - **Correlations:** entity co-mentions in shared extraction blocks, not proof of causation.
   - **Raw JSON:** validated analysis as literal text.
7. Select a highlighted count in **Correlations** to open the shared passages in a scrollable reader. Close it with **Close** or Escape. In Timeline and Claims, hover or focus marks to preview evidence quotes. Sparse pages can legitimately produce empty states; schema validation does not establish factual accuracy.

## Optional public-source research

After a case has a saved analysis, open **Search public sources → Research with AI**. Choose an event or claim and review the proposed question; you do not have to write queries. Click **Start AI research**. If Chrome asks for access to the public indexes, allow it to continue. CaseLens searches English Wikipedia and the U.S. Federal Register in the background. Your existing configured AI model writes the queries and compares indexed text excerpts and abstracts. No visible tabs, extra search key, companion or Terminal setup are required. The separate SSH model option still needs its SSH connection. The search is not full-web coverage and does not open and read arbitrary pages. Results are leads, not verified facts. A **Date mentioned in excerpt** label refers to the quoted text; it does not establish when the event happened. Your AI provider may charge. Automated research never edits the case or export. To keep a finding, open its source, review it separately in CaseLens and choose **Save to case**.

For manual lookups, choose a tool, check the query or public URL, then select **Start**. The chosen site opens in a browser tab; the extension does not search in the background, need a new account, or send your whole case to the search site. Open a result you want to investigate, return to CaseLens, and use the source review action. The configured model may charge for the follow-up analysis. Save or discard the reviewed findings explicitly. For an archive result, distinguish the capture timestamp from the event date.

## Cases, export and Clear case

Use the case name input and **New case** to start an empty named case; the selector loads existing cases. A clean profile automatically starts one **Untitled case**, without a modal. The last selected case is restored on reopening. Each successful Analyse validates and saves into the active case before rendering the merged evidence: analysing a second page merges matching names/aliases, deduplicates events and appends claims with page provenance. The cap is 500 entities; identity merging is naive and needs review.

Click **Export case** to download one self-contained HTML report with the clickable entity network, full timeline, claims and co-mention heatmap, plus evidence and source details. It always uses the exact case snapshot displayed, regardless of the active tab. Large charts use labelled overviews. To keep the complete machine-readable record, switch to **Raw JSON** and click **Download JSON**. Demo fixtures are separate and cannot be exported as a real case.

Exports are unencrypted, outside browser storage and outside **Clear case**. The HTML is generated locally and contains no executable content or remote assets. Open it in Chrome and choose **Print → Save as PDF** for an A4 report with expanded evidence and a passage-led Correlations section in place of the wide heatmap.

**Clear case** deletes the selected stored case, clears capture storage, panel previews, tool context and pending analysis approval. It does not erase provider settings, keys, other cases or downloads. Already-dispatched provider requests cannot be recalled. After deletion the panel loads another existing case, or creates an empty Untitled case if none remain. Verify real persistence/deletion during dogfood.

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
   cd caselens
   npm ci --prefix bridge
   cp bridge/mcp.json.example bridge/mcp.json
   # Edit bridge/mcp.json before starting; see below.
   node bridge/server.js
   ```

   Do not overwrite an existing config. For bridge-only connection/SSH testing with no MCP servers, use `{"mcpServers":{}}`. The example filesystem server launches through `npx`; review its command and replace `/path/allowed/by/user` with a deliberately permitted directory. It may download a package. Never grant a sensitive directory just to complete a test. Restart the bridge after local config edits; the extension cannot add/change servers over WebSocket.
3. On first run the terminal says the pairing token was created in the owner-only `.token` file. **It does not print the token.** Read `bridge/.token` locally in an editor and paste it into the masked pairing field; never share it in bug reports. Its file mode is `0600`.
4. In **Provider options**, enable **MCP bridge**, use port `8765`, enter the token and save. Reopen the panel or use **Reconnect**; check the connection-status indicator. Selecting Remote over SSH also enables bridge connection use. Blank retains the saved token; it is never redisplayed.
5. For MCP, expand **MCP tools**, refresh, select a tool and enter JSON-object arguments. **Review tool call** shows the server/tool and editable canonical arguments. Only **Confirm once** sends it; Reject sends no call. Every call requires fresh confirmation; there is no persistent tool allowlist or autonomous model-to-tool loop. Treat descriptions/results as untrusted data. **Include this result in next analysis** opts in to sending that result once as untrusted context.
6. For SSH, select **Remote over SSH** in options; set host, port, user, auth mode, key path if applicable, remote AI port, then save the connection. The tunnel targets the remote AI service; the effective provider URL is assigned from the bridge's loopback port, not an arbitrary Base URL field. Use the panel's SSH controls to open it, review the host/user/port/auth connection card, then independently verify an unknown host's displayed SHA256 fingerprint before confirming. Then return to Options, test the connection and select a model. Changed keys are refused. Enter passwords/passphrases only in the masked panel field when needed.
7. Keep the bridge running while using SSH/MCP. Tunnel status can be refreshed; disconnect, token rotation and bridge shutdown close tunnels. There is no automatic reconnect loop after sleep/network change. Reconnect and explicitly reopen as needed.

To rotate a token, run `node bridge/server.js --rotate` in another terminal, then locally read the replacement, update options and reconnect. Never commit `bridge/.token`, `extension-id.txt`, `mcp.json` or `known_hosts.json`; these are ignored. See [bridge protocol/security details](bridge/README.md) for transport limits and accepted local-only risks, including other local processes accessing an open forwarded port and bounded availability disruption by local connection floods. Do not trust an arbitrary MCP server with credentials; token-echo suppression is defense-in-depth, not a general data-flow guarantee.

## Known limitations and failure states

- Text is capped at 60,000 characters; long threads truncate. Extraction is main-frame and bounded, not a complete archive of dynamic sites or embedded frames.
- Entity merging uses normalized names/aliases, not reliable identity resolution. Correlations and model evidence need human review.
- Capture-to-analysis integration remains incomplete: Analyse re-extracts the active page, not the optional capture result. Analyses do accumulate in the selected case. Automated panel/DOM tests do not replace end-to-end Chrome acceptance.
- Packaged PDF.js extracts text-layer PDFs, up to 100 pages plus the character cap. Scanned PDFs report `no-text-layer-ocr-not-supported`; no OCR. Direct PDF URLs and explicit PDF embeds are routed; a response served from an unrecognizable URL may not be detected.
- `file:` access needs **Allow access to file URLs** on the extension card. Browser-internal pages and Chrome Web Store pages cannot be analysed.
- Missing/wrong keys, local-server failures and malformed model responses surface errors. If a model times out, choose a faster model or use **Retry with smaller sample**, a new request that covers fewer source passages. No timeout automatically resends the page. JSON repair is bounded; a failed repair can expose raw output in a collapsed text-only section while retaining extraction for inspection.
- SSH requires the running bridge and remote AI server. Model availability, provider billing and network connectivity remain external dependencies.
- The website gallery shows the interface; install the published build from the Chrome Web Store. For future builds, run the manual Chrome acceptance checklist before tagging a release.

## Automated verification

From the project root (after installing root and bridge dependencies):

```sh
node --test tests/
node --test bridge/*.test.mjs bridge/test.mjs
npm run verify-bundle
```

Bridge tests use local mock MCP/SSH/HTTP services, not real provider credentials. For real-provider testing and pre-tag sign-off, use [the manual Chrome checklist](docs/DOGFOOD.md). Passing local tests does not establish live-provider or Chrome Web Store acceptance. Draft listing copy and reviewer instructions are in [store-listing/](store-listing/).

**Privacy and terms:** [Live privacy policy](https://baktiaya.com/privacy) · [Live terms of use](https://baktiaya.com/caselens-terms). Source copies: [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).
