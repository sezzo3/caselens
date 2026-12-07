# CaseLens — Chrome Web Store permissions justification

Paste the relevant line(s) into the Web Store developer dashboard's "Permissions justification" fields.

## activeTab / scripting
Used only when the user clicks "Analyse this page" or starts an opt-in capture. Reads the text/DOM of the current tab to extract readable content; never runs on a schedule or in the background.

## storage
Stores the user's own provider settings, API keys, MCP/SSH configuration and saved case data locally (chrome.storage.local). No sync, no remote storage.

## downloads
Lets the user export their case data (JSON/SVG/HTML) as a local file via the Export button.

## sidePanel
Hosts the extension's entire UI (analysis, charts, options) in Chrome's native side panel instead of a popup, so results stay visible alongside the page being analysed.

## offscreen
Used to run the bundled PDF.js worker for extracting text from PDF documents without blocking the UI thread.

## host_permissions (api.llmgate.co, openrouter.ai, api.openai.com, api.anthropic.com, 127.0.0.1, localhost)
These are the fixed API endpoints for the built-in AI provider choices and the optional local companion bridge/local model server. A request is only ever sent to one of these hosts after the user has selected that provider in options AND approved an explicit per-analysis confirmation card showing destination, size and cost.

## optional_host_permissions (http://*/*, https://*/*)
Requested ONLY if and when the user selects "Custom OpenAI-compatible" or "Local (Ollama/LM Studio)" as their provider and enters their own base URL — e.g. a self-hosted model server on their LAN, or a custom API gateway. Chrome prompts the user for this specific origin grant at save time; CaseLens never silently acquires broad host access, and the previous origin grant is revoked automatically when the user switches provider or changes the URL. No background requests are ever made to arbitrary sites while browsing.
