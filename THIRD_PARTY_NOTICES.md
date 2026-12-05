# Third-party notices

CaseLens packages all runtime code locally. No runtime component is loaded from a CDN.

| Project | Version | Licence | Use |
| --- | --- | --- | --- |
| [Defuddle](https://github.com/kepano/defuddle) | 0.19.13 | MIT | Browser main-content extraction; bundled into `src/extract.iife.js` |
| [Mozilla Readability](https://github.com/mozilla/readability) | 0.6.0 | Apache-2.0 | Readability fallback; bundled into `src/extract.iife.js` |
| [PDF.js](https://github.com/mozilla/pdf.js) | 6.5.438 | Apache-2.0 | `vendor/pdfjs/pdf.mjs` and `pdf.worker.min.mjs` |
| [LinkeDOM](https://github.com/WebReflection/linkedom) | 0.18.15 | ISC | Development/test-only fixture DOM; not shipped in the extension runtime |
| [esbuild](https://github.com/evanw/esbuild) | 0.28.2 | MIT | Development/build-only bundler |
| [D3](https://d3js.org) | 7.9.2 | ISC | Panel-only charts; vendored at `vendor/d3/d3.v7.min.js`, never included in `src/extract.iife.js` |

D3 source: `https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js` (downloaded once and committed).
D3 v7 minified SHA-256: `912111098ea99503a6f4967361d2bbdc9dbf58cf9c678c8e27e5b02d1a07f0c1`.
Its unmodified ISC licence is preserved at `vendor/licenses/d3-LICENSE`.


The unmodified copyright and licence texts are preserved in `vendor/licenses/`.
Defuddle is invoked with asynchronous optional fallbacks disabled when integrated;
Readability is used only on cloned documents. PDF.js remains Apache-2.0 licensed.
No GPL/AGPL-only source is included.
