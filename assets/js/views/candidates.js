import { db } from '../api.js';
import { state, t, esc, num, options, titleOptions, enumOptions, can, lockedSchool, visibleSchools, schoolName, titleName,
  yearLabel, stageBadge, ratingBadge, en, exportXlsx, candidateRow, specLabel, labOptions } from '../core.js';
import { ratingFor, ENUMS, RATING_BANDS } from '../i18n.js';
import { openCandidateForm } from './candidate_form.js';

const KEY = 'qstss_rec_cand_filters';
const BLANK = '__blank__';

// Labels for the column sort / filter controls (kept here so this page is self-contained)
const LBL = {
  en: { sort: 'Click to sort', filter: 'Filter', blank: '(Blank)', of: 'of' },
  ar: { sort: 'انقر للترتيب', filter: 'تصفية', blank: '(فارغ)', of: 'من' },
};
const L = (k) => (LBL[state.lang] || LBL.en)[k];

// Styles for sortable headers and the column-filter row
function ensureStyles() {
  if (document.getElementById('cand-table-css')) return;
  const s = document.createElement('style');
  s.id = 'cand-table-css';
  s.textContent = `
    .cand-table th.sortable { cursor: pointer; user-select: none; }
    .cand-table th.sortable:hover, .cand-table th.sortable:focus-visible { color: var(--brand); }
    .cand-table .sort-ind { display: inline-block; margin-inline-start: .3rem; opacity: .35; font-size: .85em; }
    .cand-table th[aria-sort=ascending] .sort-ind, .cand-table th[aria-sort=descending] .sort-ind { opacity: 1; color: var(--brand); }
    .cand-table tr.col-filters th { position: static; padding-top: 0; padding-bottom: .5rem; font-weight: 400; }
    .cand-table .col-filters input, .cand-table .col-filters select { min-width: 92px; font-size: .8rem; padding: .3rem .45rem; border-radius: 6px; }
    .cand-table .col-filters .on { border-color: var(--brand); background: var(--brand-soft); }
    .cand-table td.empty-row { padding: 2rem; text-align: center; color: var(--ink-3); cursor: default; }`;
  document.head.appendChild(s);
}

export async function render(el, ctx) {
  const ref = state.ref;
  const saved = JSON.parse(sessionStorage.getItem(KEY) || '{}');
  const f = { q: '', school: '', title: '', dept: '', stage: '', nat: '', src: '', year: '', rating: '', inside: '', lab: '', qgrad: '', ...saved, ...ctx.params };
  f.cf = { ...(saved.cf || {}) };                          // column filters  { colKey: value }
  f.sort = saved.sort && saved.sort.k ? saved.sort : null;  // column sort     { k, dir: 'asc' | 'desc' }
  const all = await db.list('candidates', { order: [['created_at', false]] });
  if (!ctx.seq()) return;
  ensureStyles();
  const nats = [...new Set(all.map(c => c.nationality).filter(Boolean))].sort();
  const pos = new Map(all.map((c, i) => [c.id, i]));      // original order (newest first) breaks ties

  // ---------- table columns: how each one is shown, sorted and filtered ----------
  const STAGE_ORDER = Object.keys(ENUMS.stage);
  const RATING_ORDER = RATING_BANDS.map(b => b.key).reverse();   // weak → excellent
  const YEAR_ORDER = ref.years.map(y => String(y.id));
  const score = (c) => (c.last_score === null || c.last_score === undefined || c.last_score === '' || isNaN(c.last_score) ? null : Number(c.last_score));
  const COLS = [
    { k: 'ref', head: t('ref_no'), kind: 'text', sortVal: c => (c.ref_no === null || c.ref_no === undefined ? null : Number(c.ref_no)),
      text: c => String(c.ref_no ?? '') },
    { k: 'name', head: t('full_name'), kind: 'text', sortVal: c => c.full_name || null,
      text: c => `${c.full_name || ''} ${c.specialization || ''} ${specLabel(c.specialization)}` },
    { k: 'title', head: t('job_title'), kind: 'select', val: c => (c.job_title_id ? String(c.job_title_id) : ''), label: v => titleName(v) },
    { k: 'school', head: t('school'), kind: 'select', val: c => (c.school_id ? String(c.school_id) : ''), label: v => schoolName(v) },
    { k: 'nat', head: t('nationality'), kind: 'select', val: c => c.nationality || '', label: v => v },
    { k: 'src', head: t('cv_source'), kind: 'select', val: c => c.cv_source || '', label: v => en('cv_source', v) },
    { k: 'rating', head: t('rating'), kind: 'select', val: c => ratingFor(c.last_score) || '', label: v => en('rating', v),
      order: RATING_ORDER, sortVal: score },
    { k: 'stage', head: t('stage'), kind: 'select', val: c => c.stage || '', label: v => en('stage', v), order: STAGE_ORDER },
    { k: 'year', head: t('year'), kind: 'select', val: c => (c.year_id ? String(c.year_id) : ''), label: v => yearLabel(v), order: YEAR_ORDER },
  ];
  const col = Object.fromEntries(COLS.map(c => [c.k, c]));
  // the dropdown choices for a column: the values that appear in the data
  const choices = (c) => {
    const vals = [...new Set(all.map(c.val).filter(Boolean))];
    if (c.order) vals.sort((a, b) => rank(c.order, a) - rank(c.order, b));
    else vals.sort((a, b) => c.label(a).localeCompare(c.label(b), state.lang, { numeric: true, sensitivity: 'base' }));
    return { vals, blank: all.some(x => !c.val(x)) };
  };
  const rank = (order, v) => { const i = order.indexOf(v); return i === -1 ? order.length : i; };
  const sortKey = (c, x) => {
    if (c.sortVal) return c.sortVal(x);
    const v = c.val(x);
    if (!v) return null;
    return c.order ? rank(c.order, v) : c.label(v);
  };
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').toLowerCase();

  el.innerHTML = `
    <div class="page-head"><div><h2>${esc(t('candidates'))}</h2></div>
      <div class="row">${can('interview') ? `<button class="btn" id="add">＋ ${esc(t('new_candidate'))}</button>
        <a class="btn primary" href="#/interview/new">＋ ${esc(t('new_interview'))}</a>` : ''}
        <button class="btn" id="xl">⇩ ${esc(t('export_excel'))}</button></div></div>
    <div class="toolbar" id="flt">
      <label class="wide">${esc(t('search'))}<input name="q" value="${esc(f.q)}" placeholder="${esc(t('search_candidate'))}"></label>
      <label>${esc(t('school'))}<select name="school" ${lockedSchool() ? 'disabled' : ''}>${options(visibleSchools(), f.school, { empty: t('all') })}<option value="none" ${f.school === 'none' ? 'selected' : ''}>— ${esc(t('not_set'))}</option></select></label>
      <label>${esc(t('department'))}<select name="dept">${options(ref.departments, f.dept, { empty: t('all') })}</select></label>
      <label>${esc(t('job_title'))}<select name="title">${titleOptions(f.title, t('all'))}</select></label>
      <label>${esc(t('lab'))}<select name="lab">${labOptions(f.lab, t('all'))}</select></label>
      <label>${esc(t('stage'))}<select name="stage">${enumOptions('stage', f.stage, t('all'))}</select></label>
      <label>${esc(t('rating'))}<select name="rating">${enumOptions('rating', f.rating, t('all'))}</select></label>
      <label>${esc(t('nationality'))}<select name="nat">${options(nats.map(n => ({ id: n, n })), f.nat, { empty: t('all'), label: o => o.n })}</select></label>
      <label>${esc(t('cv_source'))}<select name="src">${enumOptions('cv_source', f.src, t('all'))}</select></label>
      <label>${esc(t('year'))}<select name="year">${options(ref.planYears, f.year, { empty: t('all'), label: y => y.label })}</select></label>
      <label>${esc(t('inside_qatar'))}<select name="inside">${enumOptions('inside_qatar', f.inside, t('all'))}</select></label>
      ${state.ref.candQ ? `<label>${esc(t('qatar_graduate'))}<select name="qgrad">${enumOptions('yes_no', f.qgrad, t('all'))}</select></label>` : ''}
      <button class="btn ghost" id="clr">${esc(t('clear'))}</button>
    </div>
    <div class="row-between" style="margin-bottom:.5rem"><span class="muted" id="cnt"></span></div>
    <div id="list">
      <div class="table-wrap"><table class="cand-table"><thead>
        <tr>${COLS.map(c => `<th class="sortable" data-k="${c.k}" tabindex="0" aria-sort="none" title="${esc(L('sort'))}">${esc(c.head)}<span class="sort-ind" aria-hidden="true"></span></th>`).join('')}</tr>
        <tr class="col-filters">${COLS.map(c => `<th>${filterControl(c)}</th>`).join('')}</tr>
      </thead><tbody></tbody></table></div>
      <p class="muted" id="more"></p>
    </div>`;

  function filterControl(c) {
    const cur = f.cf[c.k] || '';
    const aria = `aria-label="${esc(`${L('filter')}: ${c.head}`)}"`;
    if (c.kind === 'text') {
      return `<input type="search" data-cf="${c.k}" value="${esc(cur)}" placeholder="${esc(L('filter'))}…" ${aria} class="${cur ? 'on' : ''}">`;
    }
    const { vals, blank } = choices(c);
    if (cur && cur !== BLANK && !vals.includes(cur)) vals.push(cur);
    return `<select data-cf="${c.k}" ${aria} class="${cur ? 'on' : ''}"><option value="">${esc(t('all'))}</option>` +
      vals.map(v => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(c.label(v) || v)}</option>`).join('') +
      (blank || cur === BLANK ? `<option value="${BLANK}" ${cur === BLANK ? 'selected' : ''}>${esc(L('blank'))}</option>` : '') + '</select>';
  }

  const flt = el.querySelector('#flt');
  flt.querySelectorAll('[name]').forEach(i => i.addEventListener(i.tagName === 'INPUT' ? 'input' : 'change', () => { f[i.name] = i.value; draw(); }));
  el.querySelector('#clr').onclick = () => { sessionStorage.removeItem(KEY); render(el, { ...ctx, params: {} }); };
  if (can('interview')) el.querySelector('#add').onclick = () => openCandidateForm(null, (c) => { location.hash = `#/candidate/${c.id}`; });
  let filtered = [];
  // Excel export follows the filters and the sort order shown on screen
  el.querySelector('#xl').onclick = () => exportXlsx([{ name: t('candidates'), rows: filtered.map(candidateRow) }], 'candidates');

  // column headers: click (or Enter) to sort ascending → descending → original order
  el.querySelectorAll('th.sortable').forEach(th => {
    const go = () => {
      const k = th.dataset.k;
      if (!f.sort || f.sort.k !== k) f.sort = { k, dir: 'asc' };
      else if (f.sort.dir === 'asc') f.sort = { k, dir: 'desc' };
      else f.sort = null;
      draw();
    };
    th.addEventListener('click', go);
    th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  // column filters
  el.querySelectorAll('[data-cf]').forEach(i => i.addEventListener(i.tagName === 'INPUT' ? 'input' : 'change', () => {
    if (i.value) f.cf[i.dataset.cf] = i.value; else delete f.cf[i.dataset.cf];
    i.classList.toggle('on', !!i.value);
    draw();
  }));

  function passesColumns(c) {
    for (const [k, v] of Object.entries(f.cf)) {
      const cd = col[k];
      if (!cd || !v) continue;
      if (cd.kind === 'text') { if (!norm(cd.text(c)).includes(norm(v.trim()))) return false; }
      else if (v === BLANK) { if (cd.val(c)) return false; }
      else if (cd.val(c) !== v) return false;
    }
    return true;
  }

  function sortRows(rows) {
    const cd = f.sort && col[f.sort.k];
    if (!cd) return rows;
    const dir = f.sort.dir === 'desc' ? -1 : 1;
    const keyed = rows.map(c => [c, sortKey(cd, c)]);
    keyed.sort(([a, ka], [b, kb]) => {
      const na = ka === null || ka === undefined || ka === '', nb = kb === null || kb === undefined || kb === '';
      if (na || nb) return na && nb ? pos.get(a.id) - pos.get(b.id) : na ? 1 : -1;   // blanks always last
      const d = typeof ka === 'number' && typeof kb === 'number' ? ka - kb
        : String(ka).localeCompare(String(kb), state.lang, { numeric: true, sensitivity: 'base' });
      return d ? d * dir : pos.get(a.id) - pos.get(b.id);
    });
    return keyed.map(([c]) => c);
  }

  function draw() {
    sessionStorage.setItem(KEY, JSON.stringify(f));
    const q = f.q.trim().toLowerCase();
    filtered = sortRows(all.filter(c =>
      (!q || [c.full_name, c.email, c.phone, c.specialization, String(c.ref_no)].some(x => (x || '').toLowerCase().includes(q))) &&
      (!f.school || (f.school === 'none' ? !c.school_id : String(c.school_id) === f.school)) &&
      (!f.title || String(c.job_title_id) === f.title) &&
      (!f.dept || (c.job_title_id && String(ref.title[c.job_title_id]?.department_id) === f.dept)) &&
      (!f.stage || c.stage === f.stage) && (!f.lab || c.specialization === f.lab) && (!f.nat || c.nationality === f.nat) && (!f.src || c.cv_source === f.src) &&
      (!f.year || String(c.year_id) === f.year) && (!f.rating || ratingFor(c.last_score) === f.rating) &&
      (!f.inside || String(c.inside_qatar) === f.inside) && (!f.qgrad || String(c.qatar_graduate) === f.qgrad) &&
      passesColumns(c)));
    const colFiltered = Object.keys(f.cf).length > 0;
    el.querySelector('#cnt').textContent = colFiltered
      ? `${num(filtered.length)} ${L('of')} ${num(all.length)} ${t('count_records')}`
      : `${num(filtered.length)} ${t('count_records')}`;

    // header arrows
    el.querySelectorAll('th.sortable').forEach(th => {
      const on = f.sort && f.sort.k === th.dataset.k;
      th.setAttribute('aria-sort', on ? (f.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      th.querySelector('.sort-ind').textContent = on ? (f.sort.dir === 'asc' ? '▲' : '▼') : '↕';
    });

    el.querySelector('tbody').innerHTML = filtered.length ? filtered.slice(0, 500).map(c => `<tr class="clickable" data-id="${c.id}">
        <td class="muted">${c.ref_no}</td><td><b>${esc(c.full_name)}</b>${c.specialization ? `<span class="cell-sub">${esc(specLabel(c.specialization))}</span>` : ''}</td>
        <td>${esc(titleName(c.job_title_id))}</td><td>${esc(schoolName(c.school_id))}</td><td>${esc(c.nationality || '')}</td>
        <td>${esc(en('cv_source', c.cv_source))}</td><td>${ratingBadge(c.last_score)}</td><td>${stageBadge(c.stage)}</td><td>${esc(yearLabel(c.year_id))}</td></tr>`).join('')
      : `<tr><td class="empty-row" colspan="${COLS.length}">${esc(t('no_records'))}</td></tr>`;
    el.querySelector('#more').textContent = filtered.length > 500 ? `… ${num(filtered.length - 500)} ${t('count_records')} (${t('export_excel')})` : '';
    el.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = `#/candidate/${tr.dataset.id}`; });
  }
  draw();
}
