import { textElement } from './charts/shared.js';
import { safeEvidenceUrl } from '../src/source-url.js';

const routes = {
  google: { destination: 'Google Search (google.com)', label: 'Search terms', hint: 'Search public websites for an event, date or source.' },
  wayback: { destination: 'Wayback Machine (web.archive.org)', label: 'Public page URL', hint: 'Look for existing snapshots of a known public page.' },
  archive: { destination: 'archive.ph', label: 'Public page URL', hint: 'Look up existing snapshots. This does not create a new archive.' },
};
const PRIVATE_HOST_SUFFIX = /(?:\.(?:localhost|local|internal|lan|test|invalid|onion)|\.home\.arpa)$/i;
const PRIVATE_INPUT = 'Enter a public page URL beginning with https:// or http://. Do not include sign-in details.';

export function reviewablePublicUrl(input) {
  let target;
  try { target = new URL(input); } catch { throw new Error(PRIVATE_INPUT); }
  const host = target.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^https?:$/.test(target.protocol) || target.username || target.password ||
      target.port || !host.includes('.') || /^\d+(?:\.\d+){3}$/.test(host) || host.includes(':') ||
      PRIVATE_HOST_SUFFIX.test(host)) throw new Error(PRIVATE_INPUT);
  const safe = safeEvidenceUrl(input);
  if (!safe) throw new Error('Use a public link without sign-in or access parameters.');
  target = new URL(safe);
  target.hash = '';
  return target.href;
}

export function researchDestination(id, rawValue) {
  if (!Object.hasOwn(routes,id)) throw new Error('Choose a search tool first.');
  const input = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!input) throw new Error(id === 'google' ? 'Enter a public search query.' : PRIVATE_INPUT);
  if (input.length > 2000 || /[\u0000-\u001f\u007f]/.test(input)) throw new Error('Enter a shorter search query or URL without line breaks.');
  if (id === 'google') {
    if (input.length > 240) throw new Error('Use 240 characters or fewer for your search.');
    const url = new URL('https://www.google.com/search');
    const sensitive = /\b(?:[\w-]*token|password|pwd|passphrase|bearer|jwt|otp|session(?:id)?|secret|auth|api[_-]?key|code|signature)\s*[=:]\s*\S+|\bbearer\s+[\w.-]+/i;
    if (sensitive.test(input)) throw new Error('Remove sign-in or access details before searching.');
    const query = input.replace(/https?:\/\/[^\s<>"']+/gi, link => reviewablePublicUrl(link));
    url.searchParams.set('q', query);
    return url.href;
  }
  const target = reviewablePublicUrl(input);
  return (id === 'wayback' ? 'https://web.archive.org/web/*/' : 'https://archive.ph/') + target;
}

export function createPublicSources(root, {openTab, review, save}) {
  const get = name => root.querySelector('[data-research="' + name + '"]');
  const automated = get('automated');
  const toggle = get('toggle'), form = get('options'), input = get('input'), label = get('label');
  const destination = get('destination'), notice = get('notice'), start = get('start'), reviewButton = get('review');
  const candidate = get('candidate'), candidateBody = get('candidate-body'), saveButton = get('save'), discard = get('discard');
  const choices = [...form.querySelectorAll('input[type="radio"]')];
  let staged = null;
  let working = false;
  let available = false;
  let opening = false;
  let saving = false;
  let generation = 0;

  const chosen = () => choices.find(choice => choice.checked)?.value;
  function sync() {
    const busy = working || opening || saving;
    reviewButton.disabled = !available || busy || Boolean(staged);
    toggle.disabled = busy;
    start.disabled = busy || !Object.hasOwn(routes, chosen());
    choices.forEach(choice => { choice.disabled = busy; });
    input.disabled = busy || !Object.hasOwn(routes, chosen());
    saveButton.disabled = busy;
    discard.disabled = busy;
  }
  function configure() {
    const route = routes[chosen()];
    label.textContent = route?.label || 'Search terms or public page URL';
    input.value = '';
    input.type = route?.label === 'Public page URL' ? 'url' : 'text';
    input.maxLength = input.type === 'url' ? 2000 : 240;
    destination.textContent = route ? 'Start sends only what you enter to ' + route.destination + '. ' + route.hint :
      'Choose a tool to see where your input goes.';
    notice.textContent = '';
    sync();
  }
  choices.forEach(choice => choice.addEventListener('change', configure));
  toggle.addEventListener('click', () => {
    form.hidden = !form.hidden;
    if (automated) automated.hidden = form.hidden;
    toggle.setAttribute('aria-expanded', String(!form.hidden));
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!available || working || saving || opening) return;
    const revision = generation;
    try {
      const url = researchDestination(chosen(), input.value);
      opening = true;
      sync();
      await openTab(url);
      if (revision === generation) {
        notice.textContent = 'Search opened in a new tab. Open the public source you want to use, then choose Review this source in CaseLens.';
        input.value = '';
      }
    } catch (error) {
      if (revision === generation) notice.textContent = opening ? 'Could not open the search tab. Try again.' : error.message;
    } finally {
      opening = false;
      sync();
    }
  });
  reviewButton.addEventListener('click', () => {
    if (available && !staged && !working && !opening && !saving) review();
  });
  function dismiss() {
    staged = null;
    candidate.hidden = true;
    candidateBody.replaceChildren();
    sync();
  }
  discard.addEventListener('click', () => {
    if (saving) return;
    dismiss();
    notice.textContent = 'Draft discarded. Nothing was added to the case.';
  });
  saveButton.addEventListener('click', async () => {
    if (!available || saving || !staged || working) return;
    saving = true;
    sync();
    try {
      await save(staged);
      dismiss();
      notice.textContent = 'Reviewed source saved to the case.';
    } catch {
      notice.textContent = 'Could not save this draft. Review or discard it.';
    } finally {
      saving = false;
      sync();
    }
  });

  function setAvailable(value) {
    available = Boolean(value);
    root.hidden = !available;
    sync();
  }

  function reset() {
    generation++;
    dismiss();
    form.hidden = true;
    if (automated) automated.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    choices.forEach(choice => { choice.checked = false; });
    configure();
  }

  function stage(result, caseId) {
    if (!available) return false;
    const doc = root.ownerDocument;
    const source = result.extraction;
    const drafts = [
      ['Events', 'events', (row) => (row.date ? row.date : 'Date not stated') + ' · ' + row.description],
      ['Claims', 'claims', (row) => row.statement],
      ['Entities', 'entities', (row) => row.name + ' · ' + row.type],
      ['Relationships', 'relations', (row) => row.label],
    ];
    const analysis = result.analysisParts || [result.analysis];
    const sourceTitle = textElement(doc, 'p', '', source.title || source.url || 'Selected public source');
    const sourceUrl = textElement(doc, 'p', 'research-source-url', source.url || '');
    candidateBody.replaceChildren(sourceTitle, sourceUrl);
    if (result.discardedFindings > 0) candidateBody.append(textElement(doc,'p','', 'Some model findings did not pass evidence verification and are not shown.'));
    if (source.truncated || result.focused) candidateBody.append(textElement(doc,'p','', 'This analysis used only part of the source.'));
    let count = 0;
    for (const [title,key,summary] of drafts) {
      const rows = analysis.flatMap(part => part?.[key] || []);
      if (!rows.length) continue;
      count += rows.length;
      const group = textElement(doc,'details','', '');
      if (key === 'events') group.open = true;
      group.append(textElement(doc,'summary','',title + ' (' + rows.length + ')'));
      for (const row of rows) {
        const item = textElement(doc,'article','research-finding','');
        item.append(textElement(doc,'strong','',summary(row)));
        for (const anchor of row.evidence_spans || row.evidence || []) item.append(textElement(doc,'blockquote','',anchor.quote));
        group.append(item);
      }
      candidateBody.append(group);
    }
    staged = count ? {result,caseId} : null;
    candidate.hidden = !count;
    if (count) {
      notice.textContent = 'Review the findings below. Nothing has been saved yet.';
      form.hidden = false;
      toggle.setAttribute('aria-expanded','true');
    } else {
      notice.textContent = 'No source-backed findings to save.';
      candidateBody.replaceChildren();
    }
    sync();
    return Boolean(count);
  }

  configure();
  return {setAvailable, reset, stage, setWorking(value) { working = value; sync(); }, hasDraft: () => Boolean(staged), isSaving: () => saving};
}
