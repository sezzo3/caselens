# CaseLens 0.1.5 — replacement Chrome Web Store fields

Single purpose: CaseLens helps users make evidence-linked case reports from pages they choose to analyse. It extracts readable content from the active tab on demand, sends a bounded excerpt and relevant page details to the AI provider chosen by the user, then validates and displays entities, timelines, claims and co-mentions.

activeTab: Gives temporary access to the current tab only when the user invokes CaseLens. It is used for the user-selected Analyse or optional capture action.

scripting: Runs the packaged extractor on the active tab when the user clicks Analyse or starts an optional capture. It reads visible page content; it does not monitor browsing on a schedule.

storage: Saves the user’s selected provider, authentication settings and case findings with source quotes in chrome.storage.local. New multi-page capture results are kept in memory, not in persistent storage.

downloads: Saves a self-contained HTML case report or a separate JSON file only when the user selects the corresponding export control.

sidePanel: Displays the active case, consent prompt, charts and export controls in Chrome’s side panel.

offscreen: Runs locally bundled PDF.js for on-demand extraction from text-layer PDFs.

Host permissions: The built-in API hosts are used only for the provider selected by the user, and 127.0.0.1/localhost support local providers and the optional local companion. When testing or saving a custom HTTPS endpoint, the extension requests only that origin. Test connection sends the provider’s API key if configured, but no page data. Analysis is user-initiated. The first analysis for a provider in the current extension session shows a confirmation, and later hosted/custom requests over the size threshold prompt unless the user remembers approval for the session. Individual MCP calls need fresh confirmation.

Privacy policy URL: https://baktiaya.com/privacy

Data disclosure: Authentication information and Website content apply. The extension has no browsing-history API or background history monitoring. It can send the URL/title of pages chosen for analysis and retain source URLs with case findings; disclose that handling plainly and review the dashboard's Web history category against Google's definition for the final upload. No credentials should be included in reviewer notes or the package.
