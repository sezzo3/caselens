# Changelog

## v0.1.0 candidate — untagged

Manual Chrome dogfood, P1 triage and release sign-off are pending. This is an implementation inventory, not a claim of end-to-end acceptance. See [README](README.md) for current integration gaps and [manual checklist](docs/DOGFOOD.md).

- **Phase 1 — scraping:** article/main-content extraction, metadata, tables, repeated records and text-layer PDF extraction; bounded opt-in pagination and infinite-scroll capture.
- **Phase 2 — BYO-LLM:** seven provider choices (LLMGate, OpenRouter, OpenAI, Anthropic, Local, Remote over SSH, Custom OpenAI-compatible); strict bounded response schema, evidence validation and repair; local case-store API with merging and entity cap. Panel case creation/persistence wiring remains incomplete.
- **Phase 3 — charts:** packaged D3 entity graph, timeline, claims matrix and correlations heatmap; labelled demo fixtures, evidence inspection, JSON/static SVG/static HTML export paths. Export currently requires an existing stored case; displayed charts are not loaded by case selection.
- **Phase 4 — companion bridge:** authenticated loopback MCP and SSH transport, local-only MCP configuration, token rotation, host-key confirmation/pinning and bounded RPC/tool results; explicit per-call tool confirmation. Capture results are not yet consumed by the Analyse action.
- **Phase 5 — gates and hardening:** provider preflight/cost cards, session-scoped approvals, SSH connection review, exact provider-endpoint checks, sender/request binding, packaged executable assets, UI-only options lock, Clear case behavior and friendly missing-key/connectivity/schema/empty-data errors.

### Audit history

Two security-audit FAIL → fix → PASS cycles preceded this candidate: the bridge cycle addressed TOFU races, token rotation, authentication starvation and data-plane issues; the Task 4.2 cycle removed the persistent MCP tool allowlist so every tool call needs fresh approval. Bounded local pre-auth availability disruption remains an accepted residual, not a claim that all denial of service is eliminated. Task 5.2 also received a pre-audit plan-conformance correction. Audit closure does not substitute for the user's Chrome session or the standing pre-tag full-diff review requirement.
