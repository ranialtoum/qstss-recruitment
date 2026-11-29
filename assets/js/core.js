// Shared state & helpers used by every view
import { DICT, ENUMS, ratingFor, LABS, SCIENCES, UNIVERSITIES, FAIRS } from './i18n.js';
import { db } from './api.js';

export const state = {
  lang: localStorage.getItem('qstss_rec_lang') || 'en',
  session: null,
  profile: null,
  ref: null,
};

// ---------- text ----------
export const t = (k) => (DICT[state.lang] && DICT[state.lang][k]) ?? DICT.en[k] ?? k;
export function en(group, val) {
  if (val === null || val === undefined || val === '') return '';
  const m = ENUMS[group] && ENUMS[group][String(val)];
  return m ? m[state.lang === 'ar' ? 1 : 0] : String(val);
}
export const nm = (o) => (o ? (state.lang === 'ar' ? (o.name_ar || o.name_en) : (o.name_en || o.name_ar)) : '');
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString(state.lang === 'ar' ? 'ar-QA-u-nu-latn' : 'en-GB'));
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(state.lang === 'ar' ? 'ar-QA-u-nu-latn' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' }) : '');
export const today = () => new Date().toISOString().slice(0, 10);

export function setLang(l) {
  state.lang = l;
  localStorage.setItem('qstss_rec_lang', l);
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
}

// ---------- permissions ----------
export const role = () => (state.profile && state.profile.status === 'approved' ? state.profile.role : 'none');
export function can(what) {
  const r = role();
  return {
    admin: r === 'admin',
    manage: r === 'admin',                                       // change any candidate or interview
    offer: ['admin', 'hr'].includes(r),                          // the offer, offer details and withdrawal
    interview: ['admin', 'interviewer'].includes(r),             // record interviews / add candidates
    onboarding: ['admin', 'hr', 'principal'].includes(r),        // documents → confirmation steps
    stats: ['admin', 'hr', 'principal', 'viewer'].includes(r),   // candidates list, dashboard, reports
    read: r !== 'none',
  }[what];
}
export const lockedSchool = () => (role() === 'principal' ? state.profile.school_id : null);

// ---------- reference data ----------
export async function loadRef() {
  const [schools, departments, titles, years, rubrics, criteria, labs] = await Promise.all([
    db.list('schools', { order: [['sort'], ['id']] }),
    db.list('departments', { order: [['sort']] }),
    db.list('job_titles', { order: [['sort'], ['id']] }),
    db.list('academic_years', { order: [['start_year']] }),
    db.list('rubrics', { order: [['sort']] }),
    db.list('rubric_criteria', { order: [['sort'], ['id']] }),
    db.list('school_labs', { order: [['school_id'], ['name']] }),
  ]);
  const byId = (a) => Object.fromEntries(a.map(x => [x.id, x]));
  state.ref = {
    schools, departments, titles, years, rubrics, criteria, labs,
    school: byId(schools), dept: byId(departments), title: byId(titles), yearById: byId(years),
    rubric: Object.fromEntries(rubrics.map(r => [r.key, r])),
    planYears: years.filter(y => !y.is_baseline),
    currentYear: years.find(y => y.is_current) || years.find(y => !y.is_baseline) || years[0],
  };
  // does the database have update 03 (lab on each interview) and update 05 (panel with job titles)?
  try { await db.list('interviews', { select: 'specialization', limit: 1 }); state.ref.ivLab = true; } catch (e) { state.ref.ivLab = false; }
  try { await db.list('interviews', { select: 'panel', limit: 1 }); state.ref.ivPanel = true; } catch (e) { state.ref.ivPanel = false; }
  // update 10: marks for each subject-mastery question
  try { await db.list('interviews', { select: 'question_marks', limit: 1 }); state.ref.ivQ = true; } catch (e) { state.ref.ivQ = false; }
  // update 08: date of birth / born in Qatar / Qatari mother / Qatar graduate
  try { await db.list('candidates', { select: 'qatar_university', limit: 1 }); state.ref.candQ = true; } catch (e) { state.ref.candQ = false; }
}
// specialisation / lab name in the current language (labs are stored by English name)
export function specLabel(v) {
  if (!v) return '';
  const l = [...LABS, ...SCIENCES].find(x => x[0].toLowerCase() === String(v).toLowerCase());
  return l ? l[state.lang === 'ar' ? 1 : 0] : v;
}
export const isLabTitle = (tid) => (state.ref.title[tid] || {}).category === 'lab';
// titles whose hiring plan is entered per lab / specialisation
export const planBySpec = (ti) => !!ti && (ti.per_lab || ti.rubric_key === 'lab_technician');
export function labOptions(selected, empty = t('choose_lab')) {
  const known = [...LABS, ...SCIENCES].some(l => l[0] === selected);
  const opt = (l) => `<option value="${esc(l[0])}" ${l[0] === selected ? 'selected' : ''}>${esc(l[state.lang === 'ar' ? 1 : 0])}</option>`;
  return `<option value="">${esc(empty)}</option>` +
    (selected && !known ? `<option value="${esc(selected)}" selected>${esc(selected)}</option>` : '') +
    `<optgroup label="${esc(t('labs'))}">${LABS.map(opt).join('')}</optgroup>` +
    `<optgroup label="${esc(t('specialization'))}">${SCIENCES.map(opt).join('')}</optgroup>`;
}
// interview panel: [{name, title}] (falls back to the old "interviewers" text)
export function panelOf(iv) {
  if (iv && Array.isArray(iv.panel) && iv.panel.length) return iv.panel.filter(p => p && (p.name || p.title));
  return String(iv?.interviewers || '').split(';').map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^(.*?)\s*\(([^()]*)\)$/);   // "Name (Title)"
    return m ? { name: m[1].trim(), title: m[2].trim() } : { name: s, title: '' };
  });
}
export const panelText = (rows) => rows.filter(r => r.name).map(r => (r.title ? `${r.name} (${r.title})` : r.name)).join('; ');
export const panelHtml = (iv) => panelOf(iv).map(p => `<span class="panel-chip"><b>${esc(p.name)}</b>${p.title ? ` <small>${esc(p.title)}</small>` : ''}</span>`).join(' ');
// ---------- job fairs ----------
const fold = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0131/g, 'i').toLowerCase();
// which fair a saved name refers to (also recognises older free-text entries such as "Search Associates Istanbul")
export function fairOf(text) {
  const n = fold(text);
  return n ? FAIRS.find(f => f.match.some(m => n.includes(fold(m)))) || null : null;
}
export const fairLabel = (v) => { const f = fairOf(v); return f ? (state.lang === 'ar' ? f.ar : f.en) : (v || ''); };
// "Fair / agency name": a dropdown of the fairs when the source is a job fair, free text otherwise
export function sourceDetailField(name, source, value, label, cls = '') {
  const fair = source === 'job_fair', f = fairOf(value);
  const custom = fair && value && !f;
  return `<label class="${cls}" data-srcdetail="${name}">${esc(label)}
    <select name="${name}" class="${fair ? '' : 'hidden'}" ${fair ? '' : 'disabled'}><option value="">${esc(t('choose_fair'))}</option>
      ${FAIRS.map(x => `<option value="${esc(x.en)}" ${fair && f === x ? 'selected' : ''}>${esc(state.lang === 'ar' ? x.ar : x.en)}</option>`).join('')}
      ${custom ? `<option value="${esc(value)}" selected>${esc(value)}</option>` : ''}</select>
    <input name="${name}" class="${fair ? 'hidden' : ''}" ${fair ? 'disabled' : ''} value="${esc(fair ? '' : (value || ''))}"></label>`;
}
// switch between the dropdown and the text box when the source changes
export function wireSourceDetail(root, srcName, name) {
  const src = root.querySelector(`[name=${srcName}]`), box = root.querySelector(`[data-srcdetail=${name}]`);
  if (!src || !box) return;
  box._sync = () => {
    const fair = src.value === 'job_fair', sel = box.querySelector('select'), inp = box.querySelector('input');
    sel.classList.toggle('hidden', !fair); inp.classList.toggle('hidden', fair);
    sel.disabled = !fair || src.disabled; inp.disabled = fair || src.disabled;
  };
  src.addEventListener('change', box._sync);
  box._sync();
}
// set the fair / agency name from code (e.g. copied from the candidate onto the interview)
export function setSourceDetail(root, name, value) {
  const box = root.querySelector(`[data-srcdetail=${name}]`);
  if (!box) return;
  if (box._sync) box._sync();
  const sel = box.querySelector('select'), inp = box.querySelector('input');
  if (!sel.disabled) {
    const f = fairOf(value);
    if (value && !f && ![...sel.options].some(o => o.value === value)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(value)}">${esc(value)}</option>`);
    sel.value = f ? f.en : (value || '');
  } else inp.value = value || '';
}
export const uniLabel = (v) => { const u = UNIVERSITIES.find(x => x[0] === v); return u ? u[state.lang === 'ar' ? 1 : 0] : (v || ''); };
export function ageOf(d) {
  if (!d) return null;
  const b = new Date(d), n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a >= 0 && a < 120 ? a : null;
}
const yn = (v) => (v === null || v === undefined ? '' : en('yes_no', v));
export const schoolName = (id) => nm(state.ref.school[id]) || '';
export const titleName = (id) => nm(state.ref.title[id]) || '';
export const deptName = (id) => nm(state.ref.dept[id]) || '';
export const yearLabel = (id) => (state.ref.yearById[id] || {}).label || '';
export const visibleSchools = () => (lockedSchool() ? state.ref.schools.filter(s => s.id === lockedSchool()) : state.ref.schools);

// ---------- html snippets ----------
export function options(list, selected, { empty = null, value = 'id', label = nm } = {}) {
  let html = empty !== null ? `<option value="">${esc(empty)}</option>` : '';
  for (const o of list) {
    const v = typeof value === 'function' ? value(o) : o[value];
    html += `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(label(o))}</option>`;
  }
  return html;
}
export function enumOptions(group, selected, empty = '') {
  const keys = Object.keys(ENUMS[group]);
  return (empty !== null ? `<option value="">${esc(empty)}</option>` : '') +
    keys.map(k => `<option value="${k}" ${String(selected ?? '') === k ? 'selected' : ''}>${esc(en(group, k))}</option>`).join('');
}
export function titleOptions(selected, empty = '') {
  // grouped by department
  let html = empty !== null ? `<option value="">${esc(empty)}</option>` : '';
  for (const d of state.ref.departments) {
    const ts = state.ref.titles.filter(x => x.department_id === d.id && x.active !== false);
    if (!ts.length) continue;
    html += `<optgroup label="${esc(nm(d))}">${options(ts, selected)}</optgroup>`;
  }
  return html;
}

const STAGE_TONE = {
  new: 'grey', accepted: 'blue', reserve: 'amber', rejected: 'red', offer_sent: 'blue', offer_accepted: 'teal',
  offer_declined: 'red', documents_complete: 'teal', hired: 'green', not_hired: 'red', started: 'green',
  probation_passed: 'green', probation_failed: 'red', confirmed: 'dkgreen', resigned: 'red', withdrawn: 'grey',
};
export const stageBadge = (s) => s ? `<span class="badge tone-${STAGE_TONE[s] || 'grey'}">${esc(en('stage', s))}</span>` : '';
export const resultBadge = (r) => r ? `<span class="badge tone-${{ accepted: 'green', rejected: 'red', reserve: 'amber', pending: 'grey' }[r]}">${esc(en('result', r))}</span>` : '';
export function ratingBadge(score, rating) {
  const r = rating || ratingFor(score);
  if (!r) return '';
  return `<span class="rating rating-${r}">${score !== null && score !== undefined && score !== '' ? `<b>${esc(Math.round(score))}</b>` : ''}${esc(en('rating', r))}</span>`;
}
export function vacancyBadge(remaining) {
  if (remaining > 0) return `<span class="badge tone-amber">${esc(t('vac_open'))} ${num(remaining)}</span>`;
  if (remaining < 0) return `<span class="badge tone-red">${esc(t('vac_over'))} ${num(-remaining)}</span>`;
  return `<span class="badge tone-green">${esc(t('vac_filled'))}</span>`;
}
export function bar(value, max, tone = '') {
  const p = Math.max(0, Math.min(100, pct(value, max)));
  return `<div class="meter ${tone}" title="${p}%"><span style="width:${p}%"></span></div>`;
}

// ---------- feedback ----------
export function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, type === 'err' ? 6000 : 2800);
}
export const fail = (e) => { console.error(e); toast(`${t('error')}: ${e.message || e}`, 'err'); };

export function modal({ title, body, onSave, saveLabel, wide = false, onOpen }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <header><h3>${esc(title)}</h3><button class="icon-btn" data-x aria-label="${esc(t('close'))}">✕</button></header>
      <div class="modal-body">${body}</div>
      <footer>${onSave ? `<button class="btn primary" data-save>${esc(saveLabel || t('save'))}</button>` : ''}
      <button class="btn" data-x>${esc(onSave ? t('cancel') : t('close'))}</button></footer></div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelectorAll('[data-x]').forEach(b => b.onclick = close);
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
  if (onSave) {
    const btn = wrap.querySelector('[data-save]');
    btn.onclick = async () => {
      btn.disabled = true;
      try { if ((await onSave(wrap)) !== false) close(); } catch (e) { fail(e); } finally { btn.disabled = false; }
    };
  }
  if (onOpen) onOpen(wrap);
  const first = wrap.querySelector('input,select,textarea');
  if (first) first.focus();
  return { el: wrap, close };
}

// Read <form> fields: data-type="int|num|bool" control conversion; empty → null
export function readForm(root) {
  const out = {};
  root.querySelectorAll('[name]').forEach(f => {
    if (f.disabled) return;
    let v = f.type === 'checkbox' ? f.checked : f.value.trim();
    const type = f.dataset.type;
    if (f.type !== 'checkbox' && v === '') v = null;
    else if (type === 'int') v = parseInt(v, 10);
    else if (type === 'num') v = Number(v);
    else if (type === 'bool' && f.type !== 'checkbox') v = v === 'true';
    out[f.name] = v;
  });
  return out;
}
export function validate(root) {
  let ok = true;
  root.querySelectorAll('[required]').forEach(f => {
    const bad = !String(f.value || '').trim();
    f.classList.toggle('invalid', bad);
    if (bad) ok = false;
  });
  if (!ok) toast(t('required'), 'err');
  return ok;
}

// ---------- Excel export ----------
export function exportXlsx(sheets, filename) {
  const wb = window.XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = window.XLSX.utils.json_to_sheet(s.rows.length ? s.rows : [{}]);
    if (state.lang === 'ar') ws['!views'] = [{ RTL: true }];
    ws['!cols'] = Object.keys(s.rows[0] || {}).map(k => ({ wch: Math.min(40, Math.max(10, String(k).length + 2)) }));
    window.XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  }
  window.XLSX.writeFile(wb, `${filename}_${today()}.xlsx`);
}

// candidate → flat row for exports (column names in the current language)
export function candidateRow(c) {
  return {
    [t('ref_no')]: c.ref_no, [t('full_name')]: c.full_name, [t('cv_source')]: en('cv_source', c.cv_source),
    [t('cv_source_detail')]: c.cv_source_detail || '', [t('specialization')]: specLabel(c.specialization),
    [t('job_title')]: titleName(c.job_title_id), [t('department')]: c.job_title_id ? deptName(state.ref.title[c.job_title_id]?.department_id) : '',
    [t('school')]: schoolName(c.school_id), [t('year')]: yearLabel(c.year_id), [t('gender')]: en('gender', c.gender),
    [t('nationality')]: c.nationality || '', [t('email_addr')]: c.email || '', [t('phone')]: c.phone || '',
    [t('inside_qatar')]: c.inside_qatar === null || c.inside_qatar === undefined ? '' : en('inside_qatar', c.inside_qatar),
    [t('residence_country')]: c.residence_country || '', [t('visa_status')]: en('visa_status', c.visa_status),
    ...(state.ref.candQ ? { [t('birth_date')]: c.birth_date || '', [t('age')]: ageOf(c.birth_date) ?? '', [t('born_in_qatar')]: yn(c.born_in_qatar),
      [t('qatari_mother')]: yn(c.qatari_mother), [t('qatar_graduate')]: yn(c.qatar_graduate), [t('qatar_university')]: uniLabel(c.qatar_university) } : {}),
    [t('marital_status')]: en('marital_status', c.marital_status), [t('sons')]: c.sons, [t('daughters')]: c.daughters,
    [t('total_children')]: c.total_children, [t('qualification')]: c.qualification || '', [t('years_experience')]: c.years_experience ?? '',
    [t('result')]: en('result', c.interview_result), [t('last_score')]: c.last_score ?? '', [t('rating')]: en('rating', ratingFor(c.last_score)),
    [t('stage')]: en('stage', c.stage),
    ...('offer_basic_salary' in c ? { [t('salary_rank')]: c.offer_salary_rank || '', [t('basic_salary')]: c.offer_basic_salary ?? '',
      [t('work_allowance')]: c.offer_work_allowance ?? '', [t('transport_allowance')]: c.offer_transport_allowance ?? '',
      [t('housing')]: en('housing_type', c.offer_housing_type), [t('housing_allowance')]: c.offer_housing_allowance ?? '' } : {}),
    [t('notes')]: c.notes || '',
  };
}

// Simple chart helper (Chart.js). Palette: validated categorical slots (see README → design notes)
export const SERIES = ['#2a78d6', '#eb6834', '#1baf7a'];
const charts = new WeakMap();
export function chart(canvas, config) {
  if (!canvas || !window.Chart) return;
  if (charts.get(canvas)) charts.get(canvas).destroy();
  const css = getComputedStyle(document.documentElement);
  window.Chart.defaults.font.family = css.getPropertyValue('--font').trim();
  window.Chart.defaults.color = css.getPropertyValue('--ink-2').trim();
  window.Chart.defaults.borderColor = css.getPropertyValue('--line').trim();
  if (state.lang === 'ar') {
    const o = config.options = config.options || {};
    o.plugins = o.plugins || {}; o.plugins.legend = { ...(o.plugins.legend || {}), rtl: true };
    o.plugins.tooltip = { ...(o.plugins.tooltip || {}), rtl: true };
    if (o.scales && o.scales.x) o.scales.x.reverse = true;   // mirror for right-to-left reading
    if (o.indexAxis === 'y' && o.scales && o.scales.y) o.scales.y.position = 'right';
  }
  const c = new window.Chart(canvas, config);
  charts.set(canvas, c);
  return c;
}
