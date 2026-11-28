// Job fairs dashboard: interviews, offers, acceptances and completed appointments for each fair and for all fairs
import { db } from '../api.js';
import { state, t, esc, num, pct, options, exportXlsx, chart, fairOf } from '../core.js';
import { FAIRS } from '../i18n.js';

const UNSPEC = '__unspecified__';
// light → dark navy for the four steps of the process (they are ordered, so one hue)
const STEP_COLORS = ['#a8b4d8', '#8490c0', '#5478b4', '#2e3d6b'];

export async function render(el, ctx) {
  const ref = state.ref;
  const f = { year: '', ...ctx.params };
  const [cands, ints] = await Promise.all([
    db.list('candidates', { select: 'id,cv_source,cv_source_detail,year_id,interview_result,last_interview_date,offer_status,documents_status,hire_status' }),
    db.list('interviews', { select: 'candidate_id,source,source_detail' }),
  ]);
  if (!ctx.seq()) return;

  // interviews per candidate (to find the fair when it was recorded on the interview only)
  const ivBy = {};
  ints.forEach(i => { (ivBy[i.candidate_id] = ivBy[i.candidate_id] || []).push(i); });

  // which fair each candidate came from (null = not a job-fair candidate)
  function fairKey(c) {
    const fromIv = (ivBy[c.id] || []).filter(i => i.source === 'job_fair');
    if (c.cv_source !== 'job_fair' && !fromIv.length) return null;
    const hit = fairOf(c.cv_source_detail) || fromIv.map(i => fairOf(i.source_detail)).find(Boolean);
    return hit ? hit.en : UNSPEC;
  }
  // the four steps (each one implies the ones before it)
  function steps(c) {
    const completed = c.hire_status === 'hired';
    const accepted = completed || c.offer_status === 'accepted' || c.documents_status === 'complete';
    const offered = accepted || !!c.offer_status;
    const interviewed = offered || !!(ivBy[c.id] || []).length || !!c.last_interview_date || (c.interview_result && c.interview_result !== 'pending');
    return { interviewed, offered, accepted, completed };
  }

  el.innerHTML = `
    <div class="page-head"><div><h2>${esc(t('fairs_title'))}</h2></div>
      <div class="row"><button class="btn" id="xl">⇩ ${esc(t('export_excel'))}</button></div></div>
    <div class="toolbar" id="flt">
      <label>${esc(t('year'))}<select name="year">${options(ref.planYears, f.year, { empty: t('all_years'), label: y => y.label })}</select></label>
    </div>
    <div id="body"></div>`;
  el.querySelector('[name=year]').onchange = (e) => { f.year = e.target.value; draw(); };

  let rows = [], total = null;

  function draw() {
    const list = cands.filter(c => !f.year || String(c.year_id) === f.year)
      .map(c => ({ fair: fairKey(c), ...steps(c) })).filter(c => c.fair);
    const tally = (arr) => ({
      interviewed: arr.filter(c => c.interviewed).length, offered: arr.filter(c => c.offered).length,
      accepted: arr.filter(c => c.accepted).length, completed: arr.filter(c => c.completed).length,
    });
    rows = FAIRS.map(fr => ({ key: fr.en, name: state.lang === 'ar' ? fr.ar : fr.en, ...tally(list.filter(c => c.fair === fr.en)) }));
    const unspec = list.filter(c => c.fair === UNSPEC);
    if (unspec.length) rows.push({ key: UNSPEC, name: t('fair_unspecified'), unspec: true, ...tally(unspec) });
    total = { key: 'all', name: t('all_fairs'), ...tally(list) };

    const p = (n, d) => (d ? `${pct(n, d)}%` : '—');
    const cell = (n, d) => `<td class="n"><b>${num(n)}</b> <span class="muted">${p(n, d)}</span></td>`;
    const rowHtml = (r, tag = 'td') => `<tr${r.unspec ? ' class="muted"' : ''}><${tag}>${esc(r.name)}</${tag}><td class="n"><b>${num(r.interviewed)}</b></td>
      ${cell(r.offered, r.interviewed)}${cell(r.accepted, r.interviewed)}${cell(r.completed, r.interviewed)}
      <td class="n">${p(r.accepted, r.offered)}</td></tr>`;
    const kpi = (label, n, sub, accent = false) => `<div class="kpi ${accent ? 'accent' : ''}"><div class="v">${num(n)}</div><div class="l">${esc(label)}</div>${sub ? `<small class="muted">${esc(sub)}</small>` : ''}</div>`;
    const rate = (label, n, d, hint) => `<div class="kpi"><div class="v">${p(n, d)}</div><div class="l">${esc(label)}</div><small class="muted">${esc(hint)} · ${num(n)} / ${num(d)}</small></div>`;

    el.querySelector('#body').innerHTML = `
      <div class="card"><h3>${esc(t('all_fairs'))}</h3>
        <div class="kpis" style="margin:0">
          ${kpi(t('f_interviewed'), total.interviewed, '', true)}
          ${kpi(t('f_offered'), total.offered, `${p(total.offered, total.interviewed)} ${t('pct_of_interviewed')}`)}
          ${kpi(t('f_accepted'), total.accepted, `${p(total.accepted, total.interviewed)} ${t('pct_of_interviewed')}`)}
          ${kpi(t('f_completed'), total.completed, `${p(total.completed, total.interviewed)} ${t('pct_of_interviewed')}`)}
        </div>
        <div class="kpis" style="margin:.75rem 0 0">
          ${rate(t('offer_rate'), total.offered, total.interviewed, t('offer_rate_hint'))}
          ${rate(t('acceptance_rate'), total.accepted, total.offered, t('acceptance_rate_hint'))}
          ${rate(t('completion_rate'), total.completed, total.accepted, t('completion_rate_hint'))}
        </div>
      </div>
      ${unspec.length ? `<div class="notice">${num(unspec.length)} ${esc(t('fairs_unspecified_hint'))}</div>` : ''}
      <div class="card"><h3>${esc(t('fair_results'))}</h3>
        <div class="table-wrap"><table><thead><tr><th>${esc(t('fair'))}</th><th class="n">${esc(t('f_interviewed'))}</th>
          <th class="n">${esc(t('f_offered'))}</th><th class="n">${esc(t('f_accepted'))}</th><th class="n">${esc(t('f_completed'))}</th>
          <th class="n">${esc(t('acceptance_rate'))}</th></tr></thead>
          <tbody>${rows.map(r => rowHtml(r)).join('')}</tbody>
          <tfoot>${rowHtml(total)}</tfoot></table></div>
        <p class="muted" style="margin:.6rem 0 0;font-size:.82rem">${esc(t('fairs_hint'))}</p>
      </div>
      <div class="card"><h3>${esc(t('fair_chart'))}</h3><div class="chart-box"><canvas id="fc"></canvas></div></div>`;

    const shown = rows.filter(r => !r.unspec || r.interviewed);
    const series = [['f_interviewed', 'interviewed'], ['f_offered', 'offered'], ['f_accepted', 'accepted'], ['f_completed', 'completed']];
    chart(el.querySelector('#fc'), {
      type: 'bar',
      data: {
        labels: shown.map(r => r.name),
        datasets: series.map(([lbl, k], i) => ({ label: t(lbl), data: shown.map(r => r[k]), backgroundColor: STEP_COLORS[i], borderRadius: 4, maxBarThickness: 22 })),
      },
      options: { maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } } },
    });
  }

  el.querySelector('#xl').onclick = () => {
    const out = (r) => ({
      [t('fair')]: r.name, [t('f_interviewed')]: r.interviewed,
      [t('f_offered')]: r.offered, [`${t('f_offered')} %`]: r.interviewed ? pct(r.offered, r.interviewed) : '',
      [t('f_accepted')]: r.accepted, [`${t('f_accepted')} %`]: r.interviewed ? pct(r.accepted, r.interviewed) : '',
      [t('f_completed')]: r.completed, [`${t('f_completed')} %`]: r.interviewed ? pct(r.completed, r.interviewed) : '',
      [`${t('acceptance_rate')} %`]: r.offered ? pct(r.accepted, r.offered) : '',
    });
    exportXlsx([{ name: t('nav_fairs'), rows: [...rows.map(out), out(total)] }], 'job_fairs');
  };

  draw();
}
