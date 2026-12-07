# CaseLens — Chrome Web Store permissions justification

Paste the relevant line(s) into the Web Store developer dashboard's "Permissions justification" fields.

## activeTab / scripting
Used only when the user clicks "Analyse this page" or starts an opt-in capture. Reads the text/DOM of the current tab to extract readable content; never runs on a schedule or in the background.

## storage
Stores the user's own provider settings, API keys, MCP/SSH configuration and saved case data locally (chrome.storage.local). No sync, no remote storage.

## downloads
Lets the user export their case data (HTML/JSON) as a local file via the Export button.

## sidePanel
Hosts the extension's entire UI (analysis, charts, options) in Chrome's native side panel instead of a popup, so results stay visible alongside the page being analysed.

## offscreen
Used to run the bundled PDF.js worker for extracting text from PDF documents without blocking the UI thread.

## host_permissions (llmgate.co, openrouter.ai, api.openai.com, api.anthropic.com, 127.0.0.1, localhost)
These are the fixed API endpoints for the built-in AI provider choices and the optional local companion bridge/local model server. Test connection loads the model list from the selected provider without sending page data. The panel shows the destination and model before Analyse. Clicking Analyse starts the user-selected request without another prompt. No analysis starts automatically. MCP tool calls still require one-time confirmation.

## optional_host_permissions (https://*/*)
Supports a user-entered HTTPS OpenAI-compatible endpoint. CaseLens requests only the HTTPS origin in the endpoint the user tests or saves, not a blanket grant, and revokes the previous optional origin when it is no longer selected. The app sends requests only to the configured scheme, host, port and API path. Plain HTTP is limited to the built-in loopback hosts for local models and the optional local companion.

For optional **Start AI research**, CaseLens requests access only to English Wikipedia and the U.S. Federal Register. It requests access only when the user starts the feature, reads the two public index APIs, and sends the selected AI model the public question and returned excerpts. No model credential is sent to an index, and no arbitrary result page is loaded in the background.
