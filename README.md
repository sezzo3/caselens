CaseLens is a Manifest V3 Chrome extension that scrapes web pages on demand, extracts case-relevant entities, claims and events with a user-selected AI provider, and presents interactive evidence charts; to install the development build, open `chrome://extensions`, enable Developer mode, choose Load unpacked, and select the `caselens/` directory. Licence TBD.

## Optional bounded capture

Ordinary analysis is single-page and read-only. Only **Start capture** enables Next-page navigation or native infinite scrolling; Stop cancels the session. Pagination is capped at five pages, infinite scrolling at 20 scrolls/500 harvested rows/three unchanged samples, and all captured pages share one 60,000-character serialization budget. Capture stops on repeated URLs/content, disabled or missing Next controls, cross-origin targets, URL/tab changes, or cancellation. No consent, login, or subscription control is activated, no synthetic events or network interception are used, and scrolling may trigger page-initiated network activity. Scroll positions are restored when infinite-scroll capture ends.

## Active-tab analysis and PDFs

Click **Analyse this page** for read-only extraction of the active tab. CaseLens injects its packaged extractor into ordinary HTML pages; direct `.pdf` URLs, PDF responses, and explicit PDF embeds are routed to one reusable offscreen document backed by the packaged PDF.js worker. Results show strategy/confidence, page/block/character/table/record counts, truncation and warnings, with a collapsible metadata and structured-row preview. PDF text is capped at 100 pages and the same 60,000-character budget. Scanned PDFs return `no-text-layer-ocr-not-supported`; OCR is not attempted, and Chrome's internal PDF viewer DOM is never scraped. Local `file:` pages and PDFs require **Allow access to file URLs** for CaseLens in `chrome://extensions`. Browser-internal pages and the Chrome Web Store cannot be analysed.

