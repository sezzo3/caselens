# CaseLens — Chrome Web Store listing text

## Short description (110/132 chars)
Scrape a page, extract entities/events/claims with your own AI key, and chart them. OSINT-style case analysis.

## Full description

CaseLens helps you turn the readable parts of the active page into a case report, when you ask it to. No browsing-history collection.

**How it works**
1. Click the CaseLens icon to open the side panel on any article, discussion thread, Wikipedia page or text-layer PDF.
2. Click "Analyse this page." CaseLens extracts the readable text locally, then sends a bounded excerpt to the AI provider you configure, subject to the approval rules below.
3. The AI's response is validated against a strict schema and rendered as:
   - **Entity graph** — people, organisations, places and how they connect
   - **Timeline** — dated events extracted from the page
   - **Claim matrix** — who said what, and their stance
   - **Correlation heatmap** — which entities co-occur in the same passages
4. Findings include quotes from the captured source. Check them before relying on a claim or an inferred link.

**Bring your own AI**
CaseLens never bundles a hidden backend. Pick from LLMGate, OpenRouter, OpenAI, Anthropic, a local model (Ollama/LM Studio), a remote model over an SSH tunnel, or any OpenAI-compatible endpoint. Your API key lives only in local, unencrypted Chrome storage and is sent only to the provider you chose.

**Case tracking**
Analyses accumulate into named "cases": entities and claims merge across multiple pages you've visited, so you can build up an evidence picture over a real investigation, not just one page at a time. Export all case charts and evidence in one clickable offline HTML report, or download the case separately as JSON.

**Built for scepticism, not automation**
- The first analysis for each provider shows an approval card with the destination and an input cost estimate. Later requests can proceed without a fresh prompt for smaller payloads, local or SSH providers, or when you choose to remember approval for the session. The privacy policy explains when this happens.
- Model output is evidence to check, not verified fact — every chart element shows its source quote.
- An optional local companion app lets you connect MCP tools or a remote AI over SSH, but every single tool call still needs a fresh, one-time confirmation — there is no "always allow."
- No tracking or analytics. Extension code is bundled; the model response is treated as data, not executable code.

**Who it's for**
Journalists, researchers, OSINT practitioners, and anyone who wants to turn scattered reading across multiple pages into a structured, re-checkable case file — using whichever AI model they already trust and pay for.

Privacy policy: https://baktiaya.com/privacy

Source code: https://github.com/sezzo3/caselens
