# CaseLens v0.1.21 manual Chrome checklist

**Manual acceptance: record the result for the exact build tested.** Use public, non-sensitive pages. Do not put API keys, pairing tokens or private case details in screenshots or bug logs. The [public gallery](https://baktiaya.com/#selected-work) illustrates the UI; it is not an acceptance test or a release.

## 1. Load unpacked and record the baseline

- [ ] In Terminal, run `cd caselens`, `npm ci`, `npm run build`.
- [ ] Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, choose the `caselens` directory.
- [ ] Record Chrome version, OS, extension version, extension ID and `git rev-parse --short HEAD` in the run log below.
- [ ] Verify the extension card/icon appears without load errors. Pin CaseLens in the toolbar, open an ordinary web page, click its icon and verify the side panel opens. Do not analyse `chrome://extensions` itself.

## 2. Demo with no key

- [ ] Before entering a key, open the panel and click **Try demo**. Confirm the visible **DEMO DATA** label says the fixture is not a live-page analysis.
- [ ] Visit Entities, Timeline, Claims, Correlations and Raw JSON. Confirm charts render and switching tabs does not leave a blank/broken panel. In Correlations, open a highlighted count, move the pointer away, scroll to the end, and close with Escape or Close.
- [ ] Click Analyse on a readable page without a hosted-provider key. Confirm a useful missing-key/options message, not a pretend live result. Demo data must remain clearly distinguished. Click **Back to my case** to leave the demo.

## 3. Real-provider smoke test and the three-page matrix

- [ ] Open **Provider options**. Choose LLMGate (or the provider you actually have), enter the key directly in its masked field, click **Test connection**, select a listed model and **Save options**. Confirm local-save status and that the key is not redisplayed. Read the storage/privacy warnings; the optional lock is not encryption.
- [ ] Choose one news article with dates and named people/organizations. Record its exact URL and title below. Open CaseLens on that tab and click **Analyse this page**.
- [ ] Verify the destination host and model are shown before the click. Click **Analyse this page** once, and confirm it starts without a second prompt. This is a real billable request if the provider charges.
- [ ] Confirm a live validated result replaces the demo. Entities and Timeline should populate where the source contains evidence; inspect at least one quote against the source. Record counts, warnings and truncation. Empty results need explanation, not fabricated dates/entities.
- [ ] Repeat on a Wikipedia article (suggested: `https://en.wikipedia.org/wiki/Apollo_11`) and a public forum/discussion thread with multiple posts. Prefer a thread readable without login. Record exact URLs; suggestions are not claims of tested accessibility. Return focus to the target tab after editing options. More real analyses can incur cost; every request starts on a deliberate click.
- [ ] On each page inspect all four chart tabs plus Raw JSON, extraction confidence/strategy, evidence and any friendly empty states. Confirm the displayed result belongs to the current source rather than the previous page/demo. Record each outcome separately.

| Page type | Exact URL/title | Entity/event counts | Evidence checked | Result/warnings |
| --- | --- | --- | --- | --- |
| News article | | | | NOT RUN |
| Wikipedia | | | | NOT RUN |
| Forum/discussion | | | | NOT RUN |

## 4. Deliberate error path

- [ ] In options, enter an intentionally invalid dummy key and click **Test connection**. Do not save it. Expect a readable provider authentication error and no model list for that key. The error must not reveal the key.
- [ ] Reopen options and run **Test connection** with the saved key. Model discovery does not send any page text.
- [ ] If a real analysis takes longer than expected, confirm the elapsed timer keeps counting without a CaseLens deadline. Click **Cancel analysis** if you want to stop; no new analysis should be saved. Cancelling does not recall a request the provider already received.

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

- [ ] Name a new case and click **New case**. Run **Analyse this page**. Wait for a validated result and verify the selected case shows one saved analysis.
- [ ] Close and reopen the panel. Select that case and verify the saved entities, events and evidence still match the source. Verify a separate case remains unchanged.
- [ ] Click **Export case**. Expect one clickable HTML report containing all four chart sections regardless of the selected tab. Raw JSON has a separate **Download JSON** button. Open the report and try a chart link and a source link. The demo itself cannot be exported.
- [ ] For a selected stored case, record its ID, then open **Capture & case tools** and click **Clear current case**. Expect previews/charts/context cleared and the selected case removed. Reopen the panel: that case must not reappear. Provider settings and other cases should remain; downloads intentionally remain.
- [ ] To verify actual deletion, open the extension service worker's **Inspect** link on `chrome://extensions` and use the console to inspect only case/capture storage: `chrome.storage.local.get(['caselens.cases', 'caselensCapture']).then(console.log)`. Verify the recorded ID is absent and capture is null. Do not dump all storage (it contains secrets). This is Sezgin's manual check, not an agent browser action.
- [ ] If the selector was empty, Clear case can only demonstrate transient/capture cleanup; mark selected-case storage deletion BLOCKED, not PASS. Check Clear during an in-progress analysis also suppresses late panel results; already-sent provider requests cannot be recalled.

## 8. Findings and tag gate

No checkboxes are pre-completed. Fill a finding for every failed/blocked step and attach redacted evidence if useful. P1 candidates include broken core analysis/persistence/export flows, lost or uncleared stored evidence, unexpected provider sends, secret exposure, consent bypass and wrong-case results. The project maintainer must triage severity; do not downgrade a blocker solely because component tests pass.

| ID | Step/URL | Expected | Actual/repro steps | Severity (proposed) | Evidence | Owner/status |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

Run log: date/time ___; Chrome/OS ___; commit ___; extension ID ___; provider/model (no key) ___; overall PASS/FAIL/BLOCKED ___; Sezgin sign-off ___ .

- [ ] Record findings for the project maintainer, resolve all confirmed P1s and repeat affected checks.
- [ ] Confirm automated suites still pass and the standing pre-tag full-diff audit requirement (Claude deep + a second coding agent, merged findings/fixes/counts) is satisfied or explicitly escalated.
- [ ] Only after maintainers sign off with no outstanding P1s may the `v0.1.21` tag be created in a separate, explicitly approved release step. Store submission is a separate decision.


## Isolated native Chrome smoke test

Run `npm run build` then `node scripts/chrome-smoke.mjs` (set `CASELENS_DELAY_MS=123000` to check a response taking more than two minutes) on macOS with current Chrome (or set `CHROME_BINARY`). The script installs the runtime in a fresh temporary test profile using DevTools' extension testing API. It runs a synthetic loopback page and mock local model, then checks the toolbar, side panel and one-click initiation, evidence saving, HTML download, two-page capture progress, and clearing the test case. It does not use your regular Chrome profile or contact an AI model service. Test files and the synthetic HTML report can be inspected in the temporary directory printed by the script. This is not provider acceptance testing or Chrome Web Store approval.

## Optional AI research (0.1.21)

- Use a fresh Chrome profile or remove previously granted research access. With a saved event or claim, choose Research with AI, check the public question, then deny the site's first-use access prompt. Confirm no search or model call starts.
- Start again and grant access. Use a public historical event and an approved model or fixture; the provider may charge for live testing. Do not run the companion for a hosted or directly connected local model.
- Confirm the same model writes queries and ranks evidence, no visible tab opens, and the saved case is unchanged. Check that excerpts remain exact, dates only appear when supported by the quoted text, and publication dates are not substituted for event dates.
- Test no results, a single reachable index, a refused permission, a provider change and Cancel. Manual link opening must happen only when explicitly clicked.
