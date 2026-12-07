# CaseLens 0.1.21 — replacement Chrome Web Store fields

Single purpose: CaseLens helps users make evidence-linked case reports from pages they choose to analyse. It extracts readable content from the active tab on demand, sends captured passages and relevant page details, in bounded batches when needed to the AI provider chosen by the user, then validates and displays entities, timelines, claims and co-mentions. Optional AI research supports the same case-report purpose by checking selected case details against public sources.

activeTab: Gives temporary access to the current tab only when the user invokes CaseLens. It is used for the user-selected Analyse or optional capture action.

scripting: Runs the packaged extractor on the active tab when the user clicks Analyse or starts an optional capture. It reads visible page content; it does not monitor browsing on a schedule.

storage: Saves the user’s selected provider, authentication settings and case findings with source quotes in chrome.storage.local. New multi-page capture results are kept in memory, not in persistent storage.

downloads: Saves a self-contained HTML case report or a separate JSON file only when the user selects the corresponding export control.

sidePanel: Displays the active case, provider disclosure, optional public-source controls, charts and exports in Chrome’s side panel.

offscreen: Runs locally bundled PDF.js for on-demand extraction from text-layer PDFs.

Host permissions: The built-in API hosts are used only for the provider selected by the user, and 127.0.0.1/localhost support local providers and the optional local companion. When testing or saving a custom HTTPS endpoint, the extension requests only that origin. Test connection sends the provider’s API key if configured, but no page data. The panel displays the planned destination and model before the user clicks Analyse. That explicit click initiates the request; no analysis happens automatically. Individual MCP calls need fresh confirmation.

Privacy policy URL: https://baktiaya.com/privacy

Data disclosure for the Store draft: Authentication information, Website content, and Web history (the URLs and titles of pages explicitly selected, not browsing history collected in the background). Declare additional categories if needed for the final reviewed package and data handling. Optional manual search sends a displayed query or public URL to the site selected by the user. Optional AI research uses the selected provider for the displayed question and public excerpts; the extension sends generated queries to English Wikipedia and the U.S. Federal Register, after the user starts research and allows any optional host-access prompt. The API key is not passed to those indexes. Research opens no visible tabs and no research result is saved automatically. Do not include credentials in reviewer notes or the package.

Terms URL (where relevant in copy): https://baktiaya.com/caselens-terms
