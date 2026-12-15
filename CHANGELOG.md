# Changelog

## 0.1.46 (local development preview; not released on the Chrome Web Store)

- Separate Analyse, AI Search, Case and Tools workspaces, with full-tab evidence views.
- Local DOCX and XLSX text import and optional translation through the selected model.
- Optional provider-native public research on supported connections, selected-source lookups and citation-linked follow-up on case questions.
- The unpacked Mac development helper requests text-only Grok analyses instead of allowing file-write actions.

## Documentation and portfolio

- Added the [CaseLens product gallery](https://baktiaya.com/#selected-work) with four interface views and a cover illustration. Updated the README, manual Chrome checklist and Store draft guidance for v0.1.21. This is a documentation update, not a new extension version or Store release.

## v0.1.21 — development candidate

- Run optional public-source research from the extension itself using English Wikipedia and U.S. Federal Register indexed passages. Keep the selected model for query planning and evidence comparison; no research companion, new search key, visible tabs or automatic case edits.

## v0.1.20 — development candidate

- Use the chosen model provider for query writing and synthesis, with separate public search and independently checked quotes in headless Chromium. No built-in provider web-search tool is required.

## v0.1.19 — development candidate

- Add opt-in AI research from case events and claims. Web search returns cited suggestions in the panel; the paired companion checks original source pages in headless Chromium without opening a visible tab.

## v0.1.18 — development build

- Reject unsafe public-source lookups before navigation. Omit unsupported URL fields from exported HTML and JSON while retaining common public document identifiers.

## v0.1.17 — development build

- Add optional browser-based public source research after analysis, with a separate Start step and explicit local review before saving a follow-up source.
- Make timeline entries collapsible and clarify how to date events described in relative terms without guessing.
- Label exported co-mention columns, preview the meaning of counts, and group printed Correlations by shared passage. Keep direct evidence source links without a separate source register.

## v0.1.16 — development build

- Structure the HTML case report with a case overview and linked source register. Chrome print output uses A4, expands saved evidence and replaces the wide heatmap with a compact pair index and deduplicated evidence.

## v0.1.15 — development build

- Open saved entity and relationship evidence in a stable, scrollable reader with a fixed close button instead of a hover card.

## v0.1.14 — development build

- Treat whitespace-only SSH hosts as unconfigured and show JSON validation errors inside the tool confirmation, without dispatching anything.

## v0.1.13 — development build

- Show SSH setup guidance in the panel when no host is configured; catch local bridge action errors without replacing tool output.

## v0.1.12 — development build

- Correlations opens shared passages in a stable, scrollable reader on click or keyboard activation. Exact excerpts are highlighted in context without repeating the same text.

## v0.1.11 — development build

- Stance Matrix opens at the top of Claims, with smaller sideways headings, pinned speaker labels and intact stance text.

## v0.1.10 — development build

- Timeline now opens with the chart and reset control above the chronological evidence list.

## v0.1.9 — development build

- Added depth and less label clutter to Entities, plus shaded Timeline markers, collision-avoiding lanes, and compact clusters for dense dates.
- Smaller Correlations headings wrap unusually long names within the rotated header instead of clipping them.
- Normal analysis sends every captured passage in bounded batches, instead of sampling long pages. Batch progress is visible and complete results are saved as one analysis; a failed batch does not write a partial case.

## v0.1.8 — development build

- Rotated Correlations column names without breaking words, pinned row labels while scrolling and kept full names in hover text and accessible cell labels.

## v0.1.7 — development build

- Analyse starts on a single click, with the provider host, model and sharing disclosure shown beforehand. Separate MCP and SSH confirmations are unchanged.

## v0.1.6 — development build

- Redesigned the side panel with a compact case console, evidence totals and a separate area for capture and case tools.
- Removed the CaseLens-imposed analysis deadline. The visible panel reports elapsed time, and Cancel analysis remains available. Provider-side and network limits still apply.

## v0.1.5 — development build

- Runs the approved analysis in the visible panel rather than Chrome's short-lived extension worker. Replaces the 25-second cutoff with a two-minute total deadline and a Cancel analysis control, without reducing source coverage.

## v0.1.4 — development build

- Provider timeouts now have a distinct message and an opt-in focused retry that uses a smaller selection of evidence from the same page. No automatic resend on timeout.

## v0.1.3 — development build

- Replaced the full D3 bundle with only the packaged chart modules CaseLens uses. The new bundle excludes the unused CSV/TSV parser and dynamic code generation.
- Added live chart rendering and browser exception checks to the isolated Chrome smoke test.

## v0.1.2 — development build

- Added **Test connection** and a model dropdown populated from the chosen provider. Model discovery sends no page text or analysis prompt.
- A saved API key is no longer reused when switching to a different provider or endpoint.
- Previous fixes included in this candidate: clickable offline HTML case reports, separate JSON downloads, an explicit no-key demo, improved extraction of tables and repeated records, tighter evidence validation, and clearer review disclosures.
- The Chrome Web Store submission remains pending.

## v0.1.0 candidate — untagged

Manual Chrome dogfood, P1 triage and release sign-off are pending. This is an implementation inventory, not a claim of end-to-end acceptance. See [README](README.md) for current integration gaps and [manual checklist](docs/DOGFOOD.md).

- **Phase 1 — scraping:** article/main-content extraction, metadata, tables, repeated records and text-layer PDF extraction; bounded opt-in pagination and infinite-scroll capture.
- **Phase 2 — BYO-LLM:** seven provider choices (LLMGate, OpenRouter, OpenAI, Anthropic, Local, Remote over SSH, Custom OpenAI-compatible); strict bounded response schema, evidence validation and repair; live named/implicit case creation, selector restore, validated persistence and merged evidence charts with entity cap.
- **Phase 3 — charts:** packaged D3 entity graph, timeline, claims matrix and correlations heatmap; labelled demo fixtures, evidence inspection, JSON/static SVG/static HTML export paths. Charts, Raw JSON and exports share the same loaded merged case snapshot; demo fixtures cannot enter or export a real case.
- **Phase 4 — companion bridge:** authenticated loopback MCP and SSH transport, local-only MCP configuration, token rotation, host-key confirmation/pinning and bounded RPC/tool results; explicit per-call tool confirmation. Capture results are not yet consumed by the Analyse action.
- **Phase 5 — gates and hardening:** provider preflight/cost cards, session-scoped approvals, SSH connection review, exact provider-endpoint checks, sender/request binding, packaged executable assets, UI-only options lock, Clear case behavior and friendly missing-key/connectivity/schema/empty-data errors.

### Known limitations

- Arbitrary Next-button picker is not exposed in the panel; pagination follows same-origin `rel="next"` anchors only. The plan (Task 1.8 and dependency decision) includes a picker, so this is an unimplemented UI requirement, not an explicitly deferred v0.1 simplification. It needs a separate user-picked-control flow and is not added by the case-store fix.
- Optional capture results are not consumed by Analyse; manual Chrome acceptance remains pending.
- Single active panel per profile is the supported usage model; concurrent multi-window panels writing to the same case store can overwrite each other's saved analyses or a case-management action (uncoordinated read-modify-write in `src/store.js`). Not a regression in the normal single-panel flow.

### Audit history

Two security-audit FAIL → fix → PASS cycles preceded this candidate: the bridge cycle addressed TOFU races, token rotation, authentication starvation and data-plane issues; the Task 4.2 cycle removed the persistent MCP tool allowlist so every tool call needs fresh approval. Bounded local pre-auth availability disruption remains an accepted residual, not a claim that all denial of service is eliminated. Task 5.2 also received a pre-audit plan-conformance correction. Audit closure does not substitute for the user's Chrome session or the standing pre-tag full-diff review requirement.
