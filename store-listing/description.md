# CaseLens — Chrome Web Store listing text

## Short description (110/132 chars)
Scrape a page, extract entities/events/claims with your own AI key, and chart them. OSINT-style case analysis.

## Full description

CaseLens turns any readable web page into structured, chartable intelligence — on demand, nothing automatic.

**How it works**
1. Click the CaseLens icon to open the side panel on any article, discussion thread, Wikipedia page or text-layer PDF.
2. Click "Analyse this page." CaseLens extracts the readable text locally, then — only after you explicitly approve a cost-and-destination confirmation card — sends a bounded excerpt to an AI provider you configure.
3. The AI's response is validated against a strict schema and rendered as:
   - **Entity graph** — people, organisations, places and how they connect
   - **Timeline** — dated events extracted from the page
   - **Claim matrix** — who said what, and their stance
   - **Correlation heatmap** — which entities co-occur in the same passages
4. Every chart element links back to the exact quoted evidence on the page, so findings are always traceable — not just taken on faith.

**Bring your own AI**
CaseLens never bundles a hidden backend. Pick from LLMGate, OpenRouter, OpenAI, Anthropic, a local model (Ollama/LM Studio), a remote model over an SSH tunnel, or any OpenAI-compatible endpoint. Your API key lives only in local, unencrypted Chrome storage and is sent only to the provider you chose.

**Case tracking**
Analyses accumulate into named "cases": entities and claims merge across multiple pages you've visited, so you can build up an evidence picture over a real investigation, not just one page at a time. Export any case as JSON, or its charts as sanitised standalone SVG/HTML.

**Built for scepticism, not automation**
- Nothing is sent anywhere without your explicit, per-request approval — there's a visible cost/destination estimate first.
- Model output is evidence to check, not verified fact — every chart element shows its source quote.
- An optional local companion app lets you connect MCP tools or a remote AI over SSH, but every single tool call still needs a fresh, one-time confirmation — there is no "always allow."
- No tracking, no analytics, no remote code execution. Everything you can inspect is in the open-source repository.

**Who it's for**
Journalists, researchers, OSINT practitioners, and anyone who wants to turn scattered reading across multiple pages into a structured, re-checkable case file — using whichever AI model they already trust and pay for.

Source code: https://github.com/sezzo3/caselens
