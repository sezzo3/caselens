function escapeCss(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character.codePointAt(0).toString(16)} `);
}

function typeIndex(element) {
  if (!element.parentElement) return 1;
  return Array.from(element.parentElement.children)
    .filter((sibling) => sibling.localName === element.localName)
    .indexOf(element) + 1;
}

function xpathLiteral(value) {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  return `concat('${value.replace(/'/g, `', "'", '`)}')`;
}

/** Short, class-independent selectors are capture-session locators, never saved profiles. */
export function cssSelector(element, root = null) {
  if (!element || element.nodeType !== 1) return '';
  if (element.id) return `#${escapeCss(element.id)}`;
  const parts = [];
  for (let current = element; current?.nodeType === 1; current = current.parentElement) {
    if (current.id) {
      parts.unshift(`#${escapeCss(current.id)}`);
      break;
    }
    parts.unshift(`${current.localName}:nth-of-type(${typeIndex(current)})`);
    if (current === root || current.localName === 'body') break;
  }
  return parts.join(' > ');
}

/** XPath fallback for the same ephemeral capture-session locator. */
export function xpathSelector(element, root = null) {
  if (!element || element.nodeType !== 1) return '';
  if (element.id) return `//*[@id=${xpathLiteral(element.id)}]`;
  const parts = [];
  for (let current = element; current?.nodeType === 1; current = current.parentElement) {
    if (current.id) return `//*[@id=${xpathLiteral(current.id)}]${parts.length ? '/' : ''}${parts.reverse().join('/')}`;
    parts.unshift(`${current.localName}[${typeIndex(current)}]`);
    if (current === root || current.localName === 'html') break;
  }
  return `/${parts.join('/')}`;
}