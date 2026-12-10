import { renderMarkdown, toggleTask } from './markdown.js';

const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
const LABELS = {
  sourced: 'Sourced', trash: 'Trash', saved: 'Saved', outreach: 'Outreach', applied: 'Applied', screening: 'Screening',
  interviewing: 'Interviewing', offer: 'Offer', rejected: 'Rejected',
};
const HELP = {
  sourced: 'Found by an AI search, waiting for you to triage: save it or trash it.',
  trash: 'Not interested. Kept so the same posting is never sourced again.',
  saved: 'Found it and interested. No work done yet.',
  outreach: 'Before applying: finding an internal referral or contact, and prepping (tailored resume, letter, company research).',
  applied: 'Application (or referral) submitted. Waiting to hear back.',
  screening: 'Early filters before the team: recruiter or HR call, questionnaires, online assessments, take-homes.',
  interviewing: 'Live rounds with the team: hiring manager, technical, panel or onsite loop.',
  offer: 'An offer is on the table: negotiating or deciding.',
  rejected: 'Closed without an offer: rejected, ghosted, withdrawn, or position filled.',
};
// Statuses that share one board slot, stacked top to bottom, to keep the board narrow.
const STACKS = [['screening', 'interviewing']];
// These statuses have their own pages (#/sourced, #/trash) and never show on the board.
const OFF_BOARD = ['sourced', 'trash'];
const WORK_TYPES = ['', 'Remote', 'Hybrid', 'On-site'];

let state = { statuses: [], rejectionReasons: [], features: {}, jobs: [] };

const $ = (sel, el = document) => el.querySelector(sel);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
};

async function req(method, path, body) {
  const r = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { data, status: r.status });
  return data;
}

let toastTimer;
function toast(msg, isError) {
  toastEl.textContent = msg;
  toastEl.className = isError ? 'error' : '';
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 3500);
}

async function load() {
  state = await req('GET', '/jobs');
}

/* ---------- Add flow ---------- */

const form = $('#add-form');
const urlInput = $('#add-url');

async function addUrl(url) {
  url = url.trim();
  if (!url) return;
  if (location.hash !== '' && location.hash !== '#/') location.hash = '#/';
  urlInput.value = '';
  const placeholder = h('div', { class: 'card loading' }, h('div', { class: 'spinner' }), h('span', {}, `Scraping ${new URL(url).hostname}…`));
  $('.column[data-status="saved"] .cards')?.prepend(placeholder);
  try {
    const { job, scrapeError, promoted } = await req('POST', '/jobs', { url });
    if (promoted) {
      state.jobs = state.jobs.map((j) => (j.id === job.id ? job : j));
      toast(`Moved “${job.title}” to Saved`);
    } else {
      state.jobs.unshift(job);
    }
    if (!promoted) toast(scrapeError ? `Added, but scrape was partial (${scrapeError})` : `Added “${job.title}”`, !!scrapeError);
  } catch (e) {
    toast(e.status === 409 ? 'That job is already tracked' : e.message, true);
  }
  render();
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  addUrl(urlInput.value);
});

// Pasting a URL anywhere (outside editable fields) adds it.
document.addEventListener('paste', (e) => {
  if (e.target.closest('input, textarea, [contenteditable]')) return;
  const text = e.clipboardData.getData('text').trim();
  if (/^https?:\/\/\S+$/.test(text)) {
    e.preventDefault();
    addUrl(text);
  }
});
// Dropping a link onto the page works too.
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer.types.includes('text/uri-list')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  const uri = e.dataTransfer.getData('text/uri-list');
  if (uri && !e.defaultPrevented) {
    e.preventDefault();
    addUrl(uri.split('\n')[0]);
  }
});

/* ---------- Board ---------- */

function renderBoard() {
  const board = h('div', { class: 'board' });
  for (const status of state.statuses.filter((s) => !OFF_BOARD.includes(s))) {
    const jobs = state.jobs.filter((j) => j.status === status).sort((a, b) => a.order - b.order);
    const cards = h('div', { class: 'cards' }, jobs.map(card));
    const col = h(
      'section',
      { class: `column s-${status}`, 'data-status': status },
      h('h2', { title: HELP[status] }, LABELS[status], h('span', { class: 'count' }, String(jobs.length))),
      cards
    );
    wireDropZone(col, cards);
    const stack = STACKS.find((g) => g.includes(status));
    if (!stack) board.append(col);
    else if (stack[0] === status) board.append(h('div', { class: 'stack' }, col));
    else board.lastElementChild.append(col);
  }
  app.replaceChildren(board);
}

const metaChips = (job) => {
  const meta = [job.workType, job.location, job.pay].filter(Boolean);
  return meta.length ? h('div', { class: 'chips' }, meta.map((m) => h('span', { class: `chip ${m === job.workType ? 'wt-' + m.toLowerCase() : ''}` }, m))) : null;
};

// Moves a job to the top of another status and saves it.
function moveTo(job, status) {
  const order = Math.min(0, ...state.jobs.filter((j) => j.status === status).map((j) => j.order)) - 1;
  return patch(job, { status, order });
}

const trashButton = (job, after) =>
  h('button', {
    class: 'trash-btn', title: 'Not interested: move to Trash', draggable: 'false',
    onclick: async (e) => {
      e.stopPropagation();
      await moveTo(job, 'trash');
      toast(`Moved “${job.title}” to Trash`);
      after();
    },
  }, '🗑');

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code) => {
  try {
    return regionNames.of(code);
  } catch {
    return code;
  }
};

// Fewer than 10 reviews is too thin to color a score: it means little.
const MIN_REVIEWS = 10;
const tone = (c, value, good, ok) => (c.reviewCount < MIN_REVIEWS ? 'thin' : value >= good ? 'high' : value >= ok ? 'mid' : 'low');

// The headline: share of reviewers who would recommend the employer to a friend. Green at 70%+, red below 55%.
function recommendChip(c) {
  if (!c.recommend) return null;
  return h('span', { class: `chip rating r-${tone(c, c.recommend, 0.7, 0.55)}`, title: `${Math.round(c.recommend * 100)}% of Glassdoor reviewers would recommend it to a friend (${c.reviewCount.toLocaleString('en')} reviews)` },
    `👍 ${Math.round(c.recommend * 100)}% `, h('small', {}, 'recommend'));
}

// The star rating. Colored only when there is no recommend figure to lead with.
function ratingChip(c) {
  if (!c.rating) return null;
  const cls = c.recommend ? 'r-plain' : `r-${tone(c, c.rating, 4, 3)}`;
  return h('span', { class: `chip rating ${cls}`, title: `${c.rating.toFixed(1)} out of 5 on Glassdoor, ${c.reviewCount.toLocaleString('en')} reviews` },
    `★ ${c.rating.toFixed(1)} `, h('small', {}, `(${c.reviewCount.toLocaleString('en')})`));
}

// Pills for the company's recommend share, rating, segment, HQ country and size. `compact` (narrow board cards) leaves out country and size.
function companyChips(job, { compact = false } = {}) {
  const c = job.companyInfo;
  if (c?.status !== 'found') return null;
  const pills = [
    recommendChip(c),
    ratingChip(c),
    c.industry && h('span', { class: 'chip co', title: 'Industry' }, c.industry),
    !compact && c.hqCountry && h('span', { class: 'chip co', title: 'HQ country' }, `📍 ${countryName(c.hqCountry)}`),
    !compact && c.size && h('span', { class: 'chip co', title: 'Company size' }, c.size),
  ].filter(Boolean);
  return pills.length ? h('div', { class: 'chips company-chips' }, pills) : null;
}

// Glassdoor overview URLs carry the employer id, plus the position of the name inside the slug.
function glassdoorUrl(c) {
  const slug = c.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'company';
  return `https://www.glassdoor.com/Overview/Working-at-${slug}-EI_IE${encodeURIComponent(c.glassdoorId)}.11,${11 + slug.length}.htm`;
}

// The matched name and links, to spot a lookup that picked the wrong company.
function companyLinks(c) {
  const link = (href, label) => h('a', { href, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, label);
  return h('p', { class: 'muted' },
    `Matched “${c.name}”`,
    c.glassdoorId && [' · ', link(glassdoorUrl(c), 'Glassdoor')],
    c.website && [' · ', link(c.website, 'Website')]);
}

function companySummary(job) {
  const c = job.companyInfo;
  if (c?.status !== 'found') return null;
  return h('div', { class: 'company-brief' },
    c.summary && h('p', {}, c.summary),
    companyChips(job),
    companyLinks(c));
}

function companyPanel(job) {
  const c = job.companyInfo;
  const found = c?.status === 'found';
  const extra = found && [
    c.founded && `Founded ${c.founded}`,
    c.workLife && `Work-life balance ${c.workLife.toFixed(1)}`,
  ].filter(Boolean).join(' · ');
  const btn = state.features?.company && h('button', { class: 'secondary' }, c ? '↻ Refresh company info' : 'Look up company');
  if (btn) {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Looking up…';
      try {
        const { job: fresh } = await req('POST', `/jobs/${job.id}/company`);
        job.companyInfo = fresh.companyInfo;
        if (location.hash === `#/job/${job.id}`) renderDetail(job.id);
      } catch (e) {
        toast(e.message, true);
        renderDetail(job.id);
      }
    });
  }
  if (!c && !btn) return null;
  return h('div', {},
    h('h3', {}, 'Company'),
    h('div', { class: 'match' },
      found
        ? h('div', {},
            companySummary(job),
            extra && h('p', { class: 'muted' }, extra),
            h('p', { class: 'muted' }, `Looked up ${new Date(c.at).toLocaleDateString()}`))
        : h('p', { class: 'muted' }, c ? `No confident match for “${c.query}”. Correct the company name and look it up again.` : 'No company info yet.'),
      btn));
}

function card(job) {
  return h(
    'article',
    {
      class: 'card', draggable: 'true', 'data-id': job.id,
      onclick: () => (location.hash = `#/job/${job.id}`),
      ondragstart: (e) => {
        e.dataTransfer.setData('text/plain', job.id);
        e.dataTransfer.effectAllowed = 'move';
        requestAnimationFrame(() => e.target.classList.add('dragging'));
      },
      ondragend: (e) => e.target.classList.remove('dragging'),
    },
    h('div', { class: 'card-title' }, job.title),
    h('div', { class: 'card-company' }, job.company),
    metaChips(job),
    companyChips(job, { compact: true }),
    job.status === 'rejected' && job.rejectionReason && h('div', { class: 'reject-reason', title: job.rejectionNotes || '' }, `✕ ${job.rejectionReason}`),
    job.ats && h('div', { class: 'ats' }, job.ats),
    job.match && h('div', { class: `score-badge v-${job.match.verdict}`, title: `Match: ${job.match.verdict}` }, String(job.match.score)),
    trashButton(job, render),
    h('button', {
      class: `referral-btn${job.referral ? ' on' : ''}`,
      title: job.referral ? 'Has an insider referral (click to unset)' : 'Mark as referred by an insider',
      draggable: 'false',
      onclick: (e) => {
        e.stopPropagation();
        patch(job, { referral: !job.referral });
        e.currentTarget.classList.toggle('on', job.referral);
        e.currentTarget.title = job.referral ? 'Has an insider referral (click to unset)' : 'Mark as referred by an insider';
      },
    }, '🤝'),
    job.notes && h('div', { class: 'has-notes', title: 'Has notes' }, '📝')
  );
}

function dropIndex(container, y) {
  const els = [...container.querySelectorAll('.card[data-id]:not(.dragging)')];
  for (let i = 0; i < els.length; i++) {
    const r = els[i].getBoundingClientRect();
    if (y < r.top + r.height / 2) return els[i];
  }
  return null;
}

function wireDropZone(col, cards) {
  col.addEventListener('dragover', (e) => {
    if (!document.querySelector('.card.dragging')) return;
    e.preventDefault();
    col.classList.add('over');
    const dragging = document.querySelector('.card.dragging');
    const before = dropIndex(cards, e.clientY);
    if (before) cards.insertBefore(dragging, before);
    else cards.append(dragging);
  });
  col.addEventListener('dragleave', (e) => {
    if (!col.contains(e.relatedTarget)) col.classList.remove('over');
  });
  col.addEventListener('drop', async (e) => {
    const dragging = document.querySelector('.card.dragging');
    if (!dragging) return;
    e.preventDefault();
    e.stopPropagation();
    document.querySelectorAll('.column.over').forEach((c) => c.classList.remove('over'));
    const moved = state.jobs.find((x) => x.id === dragging.dataset.id);
    const prevStatus = moved?.status;
    // Persist every column that might have changed (cheap, and server skips no-ops).
    const columns = {};
    document.querySelectorAll('.column').forEach((c) => {
      columns[c.dataset.status] = [...c.querySelectorAll('.card[data-id]')].map((x) => x.dataset.id);
    });
    for (const [status, ids] of Object.entries(columns)) {
      ids.forEach((id, i) => {
        const j = state.jobs.find((x) => x.id === id);
        if (j) Object.assign(j, { status, order: i });
      });
    }
    document.querySelectorAll('.column').forEach((c) => {
      c.querySelector('.count').textContent = columns[c.dataset.status].length;
    });
    try {
      await req('POST', '/jobs/reorder', { columns });
      if (moved?.status === 'rejected' && prevStatus !== 'rejected') rejectDialog(moved);
    } catch (err) {
      toast(`Save failed: ${err.message}`, true);
      await load();
      render();
    }
  });
}

/* ---------- Detail page ---------- */

const reasonSelect = (current) =>
  h('select', {},
    h('option', { value: '' }, '— select a reason —'),
    state.rejectionReasons.map((r) => h('option', { value: r, selected: r === current }, r)));

// Shown when a card is dropped into Rejected. Skippable; can be filled in later on the job page.
function rejectDialog(job) {
  const select = reasonSelect(job.rejectionReason);
  const note = h('input', { type: 'text', placeholder: 'Notes (optional)', value: job.rejectionNotes || '' });
  const dlg = h('dialog', { class: 'reject-dialog' },
    h('form', { method: 'dialog' },
      h('h3', {}, `Rejected: ${job.title}`),
      h('label', { class: 'field' }, h('span', {}, 'Reason'), select),
      h('label', { class: 'field' }, h('span', {}, 'Notes'), note),
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'secondary', onclick: () => dlg.close('skip') }, 'Skip'),
        h('button', { type: 'submit', value: 'save' }, 'Save'))));
  dlg.addEventListener('close', async () => {
    if (dlg.returnValue === 'save') {
      await patch(job, { rejectionReason: select.value, rejectionNotes: note.value });
      render();
    }
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  select.focus();
}

function rejectionSection(job) {
  if (job.status !== 'rejected') return null;
  const select = reasonSelect(job.rejectionReason);
  select.addEventListener('change', () => patch(job, { rejectionReason: select.value }));
  const note = h('input', { type: 'text', value: job.rejectionNotes || '', placeholder: 'What happened? Feedback, who said it, dates…' });
  note.addEventListener('blur', () => patch(job, { rejectionNotes: note.value }));
  note.addEventListener('keydown', (e) => e.key === 'Enter' && note.blur());
  return h('div', { class: 'rejection' },
    h('h3', {}, 'Rejection'),
    h('div', { class: 'fields' },
      h('label', { class: 'field' }, h('span', {}, 'Reason'), select),
      h('label', { class: 'field wide' }, h('span', {}, 'Notes'), note)));
}

function field(label, key, job, opts = {}) {
  const input = opts.options
    ? h('select', {}, opts.options.map(([v, l]) => h('option', { value: v, selected: v === job[key] }, l)))
    : h('input', { type: 'text', value: job[key] || '', placeholder: opts.placeholder || '' });
  const save = async () => {
    const renamed = key === 'company' && input.value !== job.company;
    if (renamed) delete job.companyInfo; // the server drops it too
    await patch(job, { [key]: input.value });
    if (key === 'status' || renamed) renderDetail(job.id); // shows/hides the rejection and company sections
  };
  input.addEventListener(opts.options ? 'change' : 'blur', save);
  if (!opts.options) input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

const saveTimers = new Map();
async function patch(job, changes, { debounce = 0 } = {}) {
  Object.assign(job, changes);
  const run = async () => {
    setSaveState('Saving…');
    try {
      await req('PATCH', `/jobs/${job.id}`, changes);
      setSaveState('Saved');
      updateNav();
    } catch (e) {
      setSaveState('Save failed');
      toast(e.message, true);
    }
  };
  if (!debounce) return run();
  clearTimeout(saveTimers.get(job.id));
  saveTimers.set(job.id, setTimeout(run, debounce));
}

function setSaveState(text) {
  const el = $('#save-state');
  if (el) el.textContent = text;
}

function rescrapeButton(job) {
  const btn = h('button', { class: 'secondary', title: 'Re-fetch title, company, pay, location and description from the URL (notes and status are kept)' }, '↻ Re-scrape');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Scraping…';
    try {
      const { job: fresh, scrapeError } = await req('POST', `/jobs/${job.id}/rescrape`);
      for (const k of ['title', 'company', 'ats', 'pay', 'workType', 'location', 'description', 'companyInfo']) job[k] = fresh[k];
      toast(scrapeError ? `Partial re-scrape (${scrapeError})` : 'Re-scraped', !!scrapeError);
      if (location.hash === `#/job/${job.id}`) renderDetail(job.id);
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false;
      btn.textContent = '↻ Re-scrape';
    }
  });
  return btn;
}

// Rendered markdown that turns into a textarea on click; blur / Esc / Cmd+Enter renders again. Autosaves job[key].
function mdEditor(job, key, placeholder, { minHeight = 240 } = {}) {
  const view = h('div', { class: 'md', title: 'Click to edit' });
  const editor = h('textarea', { class: 'editor', placeholder, spellcheck: 'true' });
  editor.value = job[key] || '';
  const box = h('div', { class: 'notes' }, view, editor);
  box.style.setProperty('--min-h', minHeight + 'px');

  const autosize = () => {
    editor.style.height = 'auto';
    editor.style.height = Math.max(minHeight, editor.scrollHeight + 4) + 'px';
  };
  const showView = () => {
    view.innerHTML = (job[key] || '').trim() ? renderMarkdown(job[key]) : `<p class="placeholder">${placeholder}</p>`;
    view.hidden = false;
    editor.hidden = true;
  };
  const showEditor = () => {
    view.hidden = true;
    editor.hidden = false;
    autosize();
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
  };
  view.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    if (e.target.matches('input[type=checkbox]')) {
      job[key] = toggleTask(job[key], Number(e.target.dataset.task));
      editor.value = job[key];
      patch(job, { [key]: job[key] });
      return;
    }
    showEditor();
  });
  editor.addEventListener('input', () => {
    job[key] = editor.value;
    autosize();
    patch(job, { [key]: editor.value }, { debounce: 500 });
  });
  editor.addEventListener('blur', showView);
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) editor.blur();
    if (e.key === 'Tab') {
      e.preventDefault();
      document.execCommand('insertText', false, '  ');
    }
  });
  showView();
  return { el: box, showEditor, isEmpty: () => !(job[key] || '').trim() };
}

// Runs a NotebookLM-backed action; on success copies `fields` from the response onto job and re-renders.
function aiButton(label, job, endpoint, fields) {
  const btn = h('button', { class: 'secondary' }, label);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Asking NotebookLM…';
    try {
      const { job: fresh } = await req('POST', `/jobs/${job.id}/${endpoint}`);
      for (const k of fields) job[k] = fresh[k];
      if (location.hash === `#/job/${job.id}`) renderDetail(job.id);
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false;
      btn.textContent = label;
    }
  });
  return btn;
}

function matchPanel(job) {
  const m = job.match;
  const list = (title, items, cls) =>
    items?.length ? h('div', { class: `m-list ${cls}` }, h('h4', {}, title), h('ul', {}, items.map((i) => h('li', {}, i)))) : null;
  return h('div', { class: 'match' },
    m
      ? h('div', {},
          h('div', { class: 'match-head' },
            h('span', { class: `score v-${m.verdict}` }, String(m.score)),
            h('span', { class: 'verdict' }, m.verdict),
            h('span', { class: 'muted' }, `scored ${new Date(m.at).toLocaleDateString()}`)),
          h('p', {}, m.summary),
          h('div', { class: 'm-cols' }, list('Strengths', m.strengths, 'good'), list('Gaps', m.gaps, 'warn'), list('Red flags', m.redFlags, 'bad')))
      : h('p', { class: 'muted' }, 'Not scored yet.'),
    aiButton(m ? '↻ Re-run match' : 'Analyze match', job, 'match', ['match'])
  );
}

// The scraped posting text, editable. Open (with a hint) when scraping found nothing, so the text can be pasted in.
function postingBox(job) {
  const failed = !job.description || job.title === 'Untitled role';
  const area = h('textarea', { class: 'posting', rows: 12, spellcheck: 'false', placeholder: 'Paste the job posting text here…' });
  area.value = job.description || '';
  const btn = h('button', { class: 'secondary', title: 'Save this text as the description and fill in pay, work type, location and, if missing, title and company from it' }, 'Extract from this text');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Extracting…';
    try {
      const { job: fresh, filled } = await req('POST', `/jobs/${job.id}/parse`, { text: area.value });
      for (const k of ['title', 'company', 'pay', 'workType', 'location', 'description', 'companyInfo']) job[k] = fresh[k];
      toast(filled.length ? `Filled in: ${filled.join(', ')}` : 'Saved the text; nothing new to fill in');
      renderDetail(job.id);
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false;
      btn.textContent = 'Extract from this text';
    }
  });
  return h('details', { class: 'desc', open: failed },
    h('summary', {}, failed ? 'Scraped description: empty or partial, paste the posting here' : 'Scraped description'),
    area, h('div', { class: 'row' }, btn));
}

function renderDetail(id) {
  const job = state.jobs.find((j) => j.id === id);
  if (!job) {
    app.replaceChildren(h('div', { class: 'detail' }, h('p', {}, 'Job not found. '), h('a', { href: '#/' }, '← Back to board')));
    return;
  }

  const titleInput = h('input', { class: 'title-input', value: job.title });
  titleInput.addEventListener('blur', () => patch(job, { title: titleInput.value }));
  titleInput.addEventListener('keydown', (e) => e.key === 'Enter' && titleInput.blur());

  const ai = state.features?.notebooklm;
  const notes = mdEditor(job, 'notes', 'Click to add notes (Markdown supported)…');
  const letter = mdEditor(job, 'coverLetter', 'No cover letter yet. Generate one, or click to write your own…', { minHeight: 160 });

  const desc = postingBox(job);

  const page = h(
    'div',
    { class: 'detail' },
    h(
      'div', { class: 'detail-bar' },
      h('a', { href: '#/', class: 'back' }, '← Board'),
      h('span', { id: 'save-state' }, ''),
      job.status === 'sourced' && h('button', { onclick: async () => { await moveTo(job, 'saved'); renderDetail(job.id); } }, '★ Save'),
      job.status === 'trash'
        ? h('button', { class: 'secondary', onclick: async () => { await moveTo(job, 'saved'); renderDetail(job.id); } }, 'Restore')
        : h('button', { class: 'secondary', onclick: async () => { await moveTo(job, 'trash'); toast(`Moved “${job.title}” to Trash`); location.hash = '#/'; } }, '🗑 Not interested'),
      rescrapeButton(job),
      h('button', {
        class: 'danger',
        onclick: async () => {
          if (!confirm(`Delete “${job.title}”?`)) return;
          await req('DELETE', `/jobs/${job.id}`);
          state.jobs = state.jobs.filter((j) => j.id !== job.id);
          location.hash = '#/';
        },
      }, 'Delete')
    ),
    titleInput,
    job.sourceNote && h('p', { class: 'source-note' }, h('strong', {}, 'Why it was sourced: '), job.sourceNote),
    h('div', { class: 'sub' }, h('a', { href: job.url, target: '_blank', rel: 'noopener' }, job.url)),
    h(
      'div', { class: 'fields' },
      field('Company', 'company', job),
      field('Status', 'status', job, { options: state.statuses.map((s) => [s, LABELS[s]]) }),
      field('Type', 'workType', job, { options: WORK_TYPES.map((t) => [t, t || '—']) }),
      field('Location', 'location', job),
      field('Pay', 'pay', job, { placeholder: 'e.g. $150k – $180k' }),
      field('Recruitment system', 'ats', job),
      h('div', { class: 'field' }, h('span', {}, 'Insider referral'),
        h('label', { class: 'switch' },
          h('input', { type: 'checkbox', checked: !!job.referral, onchange: (e) => patch(job, { referral: e.target.checked }) }),
          h('span', { class: 'slider' }), h('span', { class: 'switch-label' }, '🤝 Someone is recommending me')))
    ),
    rejectionSection(job),
    companyPanel(job),
    ai && h('h3', {}, 'Match'),
    ai && matchPanel(job),
    h('h3', {}, 'Cover letter'),
    letter.el,
    h('div', { class: 'row' },
      ai && aiButton(job.coverLetter ? '↻ Regenerate letter' : 'Generate cover letter', job, 'cover-letter', ['coverLetter', 'coverLetterAt']),
      job.coverLetter && h('button', { class: 'secondary', onclick: async (e) => {
        await navigator.clipboard.writeText(job.coverLetter);
        e.target.textContent = 'Copied ✓';
      } }, 'Copy')),
    h('h3', {}, 'Notes'),
    notes.el,
    desc
  );
  app.replaceChildren(page);
  if (notes.isEmpty()) notes.showEditor();
}

/* ---------- Routing ---------- */

/* ---------- Sourced + Trash pages ---------- */

const countOf = (status) => state.jobs.filter((j) => j.status === status).length;

function updateNav() {
  for (const s of OFF_BOARD) {
    const link = $(`#nav-${s}`);
    link.querySelector('.count').textContent = countOf(s);
    link.classList.toggle('active', location.hash === `#/${s}`);
  }
}

const EMPTY = {
  sourced: 'Nothing sourced yet. AI agents can add jobs here with POST /api/jobs/source (see the README).',
  trash: 'Trash is empty.',
};

function renderList(status) {
  const jobs = state.jobs.filter((j) => j.status === status).sort((a, b) => a.order - b.order);
  const rows = jobs.map((job) =>
    h('article', { class: 'row-card' },
      h('div', { class: 'rc-main', onclick: () => (location.hash = `#/job/${job.id}`) },
        h('div', { class: 'card-title' }, job.title),
        h('div', { class: 'card-company' }, job.company),
        metaChips(job),
        companySummary(job),
        job.sourceNote && h('p', { class: 'source-note' }, job.sourceNote)),
      h('div', { class: 'rc-actions' },
        h('button', {
          class: status === 'sourced' ? '' : 'secondary',
          onclick: async () => { await moveTo(job, 'saved'); toast(`Moved “${job.title}” to Saved`); render(); },
        }, status === 'sourced' ? '★ Save' : 'Restore'),
        status === 'sourced'
          ? h('button', {
              class: 'secondary',
              onclick: async () => { await moveTo(job, 'trash'); toast(`Moved “${job.title}” to Trash`); render(); },
            }, '🗑 Trash')
          : h('button', {
              class: 'danger',
              onclick: async () => {
                if (!confirm(`Delete “${job.title}” forever? It could be sourced again.`)) return;
                await req('DELETE', `/jobs/${job.id}`);
                state.jobs = state.jobs.filter((j) => j.id !== job.id);
                render();
              },
            }, 'Delete'),
        h('a', { href: job.url, target: '_blank', rel: 'noopener' }, 'Open ↗'))));
  app.replaceChildren(h('div', { class: 'list-page' },
    h('h2', { title: HELP[status] }, LABELS[status], h('span', { class: 'count' }, String(jobs.length))),
    h('p', { class: 'muted' }, HELP[status]),
    rows.length ? rows : h('p', { class: 'muted empty' }, EMPTY[status])));
}

function render() {
  updateNav();
  const m = /^#\/job\/([\w-]+)/.exec(location.hash);
  const list = /^#\/(sourced|trash)$/.exec(location.hash);
  if (m) renderDetail(m[1]);
  else if (list) renderList(list[1]);
  else renderBoard();
}

// Jobs can arrive from an AI while the tab is open: refresh when returning to it and every 30s,
// but never while editing a job, dragging, or in a dialog.
async function refresh() {
  if (document.hidden || /^#\/job\//.test(location.hash)) return;
  if (document.querySelector('.card.dragging, .card.loading, dialog[open]')) return;
  try {
    await load();
    render();
  } catch {}
}
window.addEventListener('focus', refresh);
setInterval(refresh, 30000);

window.addEventListener('hashchange', render);
await load();
render();
