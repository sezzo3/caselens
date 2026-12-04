import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

const fixtures = new URL('../fixtures/', import.meta.url);

/**
 * Parse a saved fixture and expose explicit test-only layout adapters.
 * LinkeDOM has no browser layout engine; tests must provide geometry/visibility.
 */
export async function loadFixture(name, { url = 'https://example.test/article' } = {}) {
  if (!/^[\w-]+\.html$/.test(name)) throw new TypeError('Invalid fixture name');
  const html = await readFile(new URL(name, fixtures), 'utf8');
  const { document, window } = parseHTML(html);

  const styleOf = (element) => {
    const hidden = element?.hasAttribute?.('data-test-hidden') ?? false;
    return {
      display: hidden ? 'none' : 'block',
      visibility: hidden ? 'hidden' : 'visible',
      position: element?.getAttribute?.('data-test-position') || 'static',
    };
  };

  const rectOf = (element) => {
    const width = Number(element?.getAttribute?.('data-test-width') || 0);
    return {
      x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0,
      width, height: 0,
    };
  };

  return {
    document,
    window,
    url,
    html,
    filePath: fileURLToPath(new URL(name, fixtures)),
    adapters: { styleOf, rectOf },
    // Explicit aliases keep call sites clear that these are adapters, not layout.
    styleOf,
    rectOf,
  };
}

export default loadFixture;
