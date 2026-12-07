# CaseLens — Chrome Web Store listing draft

## Short description (from the manifest)
OSINT case reports with source quotes, timelines, entity maps and claims. Use your chosen AI model.

## Full description

CaseLens turns webpages you choose into evidence-linked OSINT case reports. It works in Chrome’s side panel and doesn’t monitor your browsing in the background.

**Analyse the page you choose**
Click Analyse this page to send captured passages and relevant page details to your selected AI provider. CaseLens validates the response and shows an entity map, timeline, claims and co-mentions with evidence quotes and links back to the sources.

**Use the AI model you configure**
Use OpenAI, Anthropic, LLMGate, OpenRouter, a compatible local or custom endpoint, or a remote model through the optional companion’s SSH connection. CaseLens stores provider settings locally in Chrome and does not add its own hosted AI backend. Your provider may charge for requests.

**Optionally research a missing detail**
After an analysis, pick an event or claim and select Start AI research. Your selected model writes search queries, then compares indexed excerpts from English Wikipedia and the U.S. Federal Register. On first use, Chrome may ask you to grant access to these two sites. The search opens no visible tabs and does not save findings to your case. It is not a full web search and does not read arbitrary result pages. No separate search key or companion is required. Manual search and archive links are separate.

**Keep an evidence trail**
Add reviewed findings to a local case. Export a clickable offline HTML report, or download case data as JSON. Exports are not encrypted. Check evidence in context before relying on AI-generated findings.

Try the bundled demo without a provider key. No ads or analytics.

Privacy policy: https://baktiaya.com/privacy
Terms of use: https://baktiaya.com/caselens-terms
Source and documentation: https://github.com/sezzo3/caselens

## Listing assets and public preview

- Use the [current 1280 × 800 screenshot](screenshots/screenshot-1-panel-demo.png) and [128 × 128 icon](screenshots/icon-128.png) for the Store listing. The bundled demo shown in the screenshot uses synthetic data.
- The [website gallery](https://baktiaya.com/#selected-work) has a separate illustrated cover and four feature screenshots. Those gallery files are not replacement Store assets.
- See the [reviewer instructions](reviewer-instructions.md), [privacy fields](dashboard-field-copy.md) and [permissions rationale](permissions-justification.md) for the dashboard draft.
