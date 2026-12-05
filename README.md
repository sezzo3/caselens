CaseLens is a Manifest V3 Chrome extension that scrapes web pages on demand, extracts case-relevant entities, claims and events with a user-selected AI provider, and presents interactive evidence charts; to install the development build, open `chrome://extensions`, enable Developer mode, choose Load unpacked, and select the `caselens/` directory. Licence TBD.

## Optional bounded capture

Ordinary analysis is single-page and read-only. Only **Start capture** enables Next-page navigation or native infinite scrolling; Stop cancels the session. Pagination is capped at five pages, infinite scrolling at 20 scrolls/500 harvested rows/three unchanged samples, and all captured pages share one 60,000-character serialization budget. Capture stops on repeated URLs/content, disabled or missing Next controls, cross-origin targets, URL/tab changes, or cancellation. No consent, login, or subscription control is activated, no synthetic events or network interception are used, and scrolling may trigger page-initiated network activity. Scroll positions are restored when infinite-scroll capture ends.

