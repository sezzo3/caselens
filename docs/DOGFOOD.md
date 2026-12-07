# CaseLens v0.1.4 manual Chrome dogfood

**Owner: project maintainer. Status: NOT RUN.** Atlas prepared these instructions only; no browser session or tag is authorized by this document. Use public, non-sensitive pages. Do not put keys/tokens in screenshots or bug logs. A failed step is a finding, not permission to change source code during this docs task.

## 1. Load unpacked and record the baseline

- [ ] In Terminal, run `cd caselens`, `npm ci`, `npm run build`.
- [ ] Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, choose the `caselens` directory.
- [ ] Record Chrome version, OS, extension version, extension ID and `git rev-parse --short HEAD` in the run log below.
- [ ] Verify the extension card/icon appears without load errors. Pin CaseLens in the toolbar, open an ordinary web page, click its icon and verify the side panel opens. Do not analyse `chrome://extensions` itself.

## 2. Demo with no key

- [ ] Before entering a key, open a fresh panel. Confirm the visible **DEMO DATA** label says the fixture is not a live-page analysis.
- [ ] Visit Entities, Timeline, Claims, Correlations and Raw JSON. Confirm charts render, hover/focus evidence works and switching tabs does not leave a blank/broken panel.
- [ ] Click Analyse on a readable page without a hosted-provider key. Confirm a useful missing-key/options message, not a pretend live result. Demo data must remain clearly distinguished. Reopen the panel if needed to reload startup fixtures.

## 3. Real-provider smoke test and the three-page matrix

- [ ] Open **Provider options**. Choose LLMGate (or the provider you actually have), enter the key directly in its masked field, select an available model and **Save options**. Confirm local-save status and that the key is not redisplayed. Read the storage/privacy warnings; the optional lock is not encryption.
- [ ] Choose one news article with dates and named people/organizations. Record its exact URL and title below. Open CaseLens on that tab and click **Analyse this page**.
- [ ] Confirm the first-request cost/consent card appears with provider, model, destination host, payload characters and approximate cost (or unknown price). Do not select **Remember for this session**. First click **Deny**: expect cancellation/no provider send. Click Analyse again; review then **Allow**. This is a real billable request if the provider charges.
- [ ] Confirm a live validated result replaces the demo. Entities and Timeline should populate where the source contains evidence; inspect at least one quote against the source. Record counts, warnings and truncation. Empty results need explanation, not fabricated dates/entities.
- [ ] Repeat on a Wikipedia article (suggested: `https://en.wikipedia.org/wiki/Apollo_11`) and a public forum/discussion thread with multiple posts. Prefer a thread readable without login. Record exact URLs; suggestions are not claims of tested accessibility. Return focus to the target tab after editing options. More real analyses can incur cost; later small requests may not ask again by design.
- [ ] On each page inspect all four chart tabs plus Raw JSON, extraction confidence/strategy, evidence and any friendly empty states. Confirm the displayed result belongs to the current source rather than the previous page/demo. Record each outcome separately.

| Page type | Exact URL/title | Entity/event counts | Evidence checked | Result/warnings |
| --- | --- | --- | --- | --- |
| News article | | | | NOT RUN |
| Wikipedia | | | | NOT RUN |
| Forum/discussion | | | | NOT RUN |

## 4. Deliberate error path

- [ ] Keep the real key outside the extension in your normal secure store. In options replace it with an intentionally invalid dummy key, save, return to the article and Analyse; review/Allow if asked.
- [ ] Expect a readable provider/authentication failure, no key leakage, no false success, and no new live result attributed to that failed request. Raw output, if shown, must be literal text.
- [ ] Restore the real key directly in options and save. A blank field retains the wrong key; it does not clear it. Optionally retry if another paid request is acceptable.

## 5. Bridge pairing and confirmation gates

- [ ] Stop any old bridge on port 8765 first if necessary. From the root run `npm ci --prefix bridge`.
- [ ] Put the exact extension ID from its Chrome card into local `bridge/extension-id.txt` using an editor. If `bridge/mcp.json` does not exist, create it as `{"mcpServers":{}}` for a connection-only test, or copy `bridge/mcp.json.example` and deliberately configure a trusted MCP server with a safe allowed directory. Do not overwrite existing user config or use the example's placeholder path unchanged.
- [ ] Run `node bridge/server.js` from the `caselens` repo root and leave it running. Read the first-run message: a token is created in owner-only `bridge/.token`, **not printed**. On subsequent runs no creation message is expected. Read the file locally; do not paste it into this checklist.
- [ ] In options enable **MCP bridge**, set port 8765, paste the token into its masked field and Save. Reopen the panel or click **Reconnect**. Verify its status indicator is connected; record the exact status or friendly failure. Empty MCP configuration should connect with no tools, not invent tools.
- [ ] If a trusted tool is configured, expand MCP tools, Refresh, select one harmless read-only call and supply JSON-object arguments. Review tool call; verify server/tool/canonical editable args. Reject first, then review and **Confirm once**. Repeat review of the same call: fresh confirmation is required. Do not run a destructive tool for this test.
- [ ] Optional SSH (only with a server you control): configure Remote over SSH, agent auth if available, remote AI port/model. Open the tunnel, inspect the separate connection card, independently verify the first-use fingerprint before confirming, refresh status, close. Never approve an unknown/changed key to make the test pass. If unavailable mark SSH NOT RUN, not PASS.
- [ ] Stop the bridge with Ctrl-C; verify the panel reports disconnection/error and offers Reconnect without leaking wire data. Restart/reconnect if continuing.

## 6. Capture checks (opt-in)

- [ ] On a suitable public paginated page, verify ordinary Analyse does not navigate automatically. Choose **Next pages**, Start capture, observe progress/stop reason; Stop should cancel. Same-origin `rel=next` links are supported; the panel currently has no arbitrary Next-button picker.
- [ ] On a suitable infinite-scroll page, explicitly Start capture, observe scroll/progress, then Stop. Check restoration and caps/warnings. Scrolling can trigger the site's network activity; do not use sensitive pages.
- [ ] Record that capture previews are separate: Analyse currently re-extracts the active page, not the saved capture. Report this integration gap for triage rather than assuming a multipage analysis ran.

## 7. Case persistence, exports and Clear case

**Known source-level gap:** the panel has no create-case control and does not call the store to save successful analyses. The selector lists existing stored cases only and does not load their charts. A clean profile may therefore block this section. Record BLOCKED and send it to Atlas as a release-blocker candidate; do not seed storage to disguise the missing workflow.

- [ ] After a successful live analysis, inspect the case selector. Can you create/select its persisted case using the UI, reopen the panel and recover it? Record the actual behavior. A live chart alone is not proof of storage.
- [ ] If a stored case exists, select it, verify its identity matches displayed charts, then Export case. Expect one HTML report containing all four chart sections regardless of the selected tab. Raw JSON has a separate Download JSON button. Inspect downloaded files without publishing sensitive evidence. If no case exists, expect “Select a case before exporting” and mark meaningful export BLOCKED.
- [ ] For a selected stored case, record its ID, then click **Clear case**. Expect previews/charts/context cleared and the selected case removed. Reopen the panel: that case must not reappear. Provider settings and other cases should remain; downloads intentionally remain.
- [ ] To verify actual deletion, open the extension service worker's **Inspect** link on `chrome://extensions` and use the console to inspect only case/capture storage: `chrome.storage.local.get(['caselens.cases', 'caselensCapture']).then(console.log)`. Verify the recorded ID is absent and capture is null. Do not dump all storage (it contains secrets). This is Sezgin's manual check, not an agent browser action.
- [ ] If the selector was empty, Clear case can only demonstrate transient/capture cleanup; mark selected-case storage deletion BLOCKED, not PASS. Check Clear during an in-progress analysis also suppresses late panel results; already-sent provider requests cannot be recalled.

## 8. Findings and tag gate

No checkboxes are pre-completed. Fill a finding for every failed/blocked step and attach redacted evidence if useful. P1 candidates include broken core analysis/persistence/export flows, lost or uncleared stored evidence, unexpected provider sends, secret exposure, consent bypass and wrong-case results. Atlas must triage severity; do not downgrade a blocker solely because component tests pass.

| ID | Step/URL | Expected | Actual/repro steps | Severity (proposed) | Evidence | Owner/status |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

Run log: date/time ___; Chrome/OS ___; commit ___; extension ID ___; provider/model (no key) ___; overall PASS/FAIL/BLOCKED ___; Sezgin sign-off ___ .

- [ ] Send findings to Atlas, resolve all confirmed P1s and repeat affected checks.
- [ ] Confirm automated suites still pass and the standing pre-tag full-diff audit requirement (Claude deep + a second coding agent, merged findings/fixes/counts) is satisfied or explicitly escalated.
- [ ] Only after Sezgin's dogfood sign-off with no outstanding P1s may a separate authorized step create `v0.1.4`. **Do not tag as part of this documentation task.**


## Isolated native Chrome smoke test

Run `npm run build` then `node scripts/chrome-smoke.mjs` on macOS with current Chrome (or set `CHROME_BINARY`). The script installs the runtime in a fresh temporary test profile using DevTools' extension testing API. It runs a synthetic loopback page and mock local model, then checks the toolbar, side panel and approval card, evidence saving, HTML download, two-page capture progress, and clearing the test case. It does not use your regular Chrome profile or contact an AI model service. Test files and the synthetic HTML report can be inspected in the temporary directory printed by the script. This is not provider acceptance testing or Chrome Web Store approval.
