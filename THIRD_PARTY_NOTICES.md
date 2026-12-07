# Third-party notices

CaseLens packages all runtime code locally. No runtime component is loaded from a CDN.

| Project | Version | Licence | Use |
| --- | --- | --- | --- |
| [Defuddle](https://github.com/kepano/defuddle) | 0.19.13 | MIT | Browser main-content extraction; bundled into `src/extract.iife.js` |
| [Mozilla Readability](https://github.com/mozilla/readability) | 0.6.0 | Apache-2.0 | Readability fallback; bundled into `src/extract.iife.js` |
| [PDF.js](https://github.com/mozilla/pdf.js) | 6.5.438 | Apache-2.0 | `vendor/pdfjs/pdf.mjs` and `pdf.worker.min.mjs` |
| [LinkeDOM](https://github.com/WebReflection/linkedom) | 0.18.15 | ISC | Development/test-only fixture DOM; not shipped in the extension runtime |
| [esbuild](https://github.com/evanw/esbuild) | 0.28.2 | MIT | Development/build-only bundler |
| [D3](https://d3js.org) chart modules | Pinned by `package-lock.json` | ISC | The panel loads the local `vendor/d3/charts.mjs` bundle. |

The chart bundle is built by `scripts/build.mjs` from the pinned npm packages
listed in `scripts/chart-deps.mjs` and their dependencies. It excludes the D3
data-loading and CSV/TSV parser packages that the extension does not use.

The unmodified copyright and licence texts are preserved in `vendor/licenses/`.
Defuddle is invoked with asynchronous optional fallbacks disabled when integrated;
Readability is used only on cloned documents. PDF.js remains Apache-2.0 licensed.
No GPL/AGPL-only source is included.
