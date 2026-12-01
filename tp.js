/*
 * TP Quick-Fill — a helper for the LMS Teaching Plan form.
 *
 * Runs ON the Teaching Plan page (opened by a bookmark), so it uses the session
 * you are already logged in with. It never asks for or stores a password.
 *
 * What it does:
 *   - Lets you record a lecture live on your phone: start/end time, topics, attendance.
 *   - Saves a draft on this device after every tap (survives a reload).
 *   - When you're done, fills the real Teaching Plan form.
 *   - It NEVER submits. You check the form and press the LMS's own Submit.
 *
 * Student names are read from the page each time; they are only kept in this
 * phone's browser storage for the draft, never sent anywhere.
 */
(function () {
  'use strict';

  // Re-tapping the bookmark just re-opens the panel.
  if (window.__tpqf) { window.__tpqf.open(); return; }

  const VERSION = '1.4';
  const form = document.querySelector('form[action$="add.php"]');
  const onTpPage = !!(form && form.querySelector('[name="classroom_students[]"]'));

  // ---------- small helpers ----------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const pad = n => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const toMin = hm => { if (!hm) return null; const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  const fmtDur = mins => mins == null || mins < 0 ? '—' : `${Math.floor(mins / 60)} h ${pad(mins % 60)} m`;
  const fmt12 = hm => { if (!hm) return '—'; let [h, m] = hm.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${pad(m)} ${ap}`; };
  const fmtDate = iso => { if (!iso) return '—'; const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------- UI shell (Shadow DOM keeps LMS styles out) ----------
  const host = document.createElement('div');
  host.id = '__tpqf_host';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483600;pointer-events:none;';
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });

  root.innerHTML = `<style>
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap { position: fixed; inset: 0; pointer-events: auto; background: #0b0b0d; color: #ece7dd;
      font: 16px/1.4 -apple-system, system-ui, "Segoe UI", Roboto, sans-serif; display: flex; flex-direction: column;
      padding-top: env(safe-area-inset-top); -webkit-text-size-adjust: 100%; }
    .wrap.hidden { display: none; }
    header { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid #26262b;
      background: linear-gradient(180deg, #17171b, #0f0f12); }
    header .t { flex: 1; min-width: 0; }
    header .t b { display: block; font-size: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    header .t small { color: #8d877d; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; }
    .live { font: 700 15px ui-monospace, Menlo, Consolas, monospace; color: #ff4655; padding: 4px 8px; border: 1px solid #5a1d22; border-radius: 6px; display: none; }
    .live.on { display: inline-block; }
    .live.done { color: #e9c46a; border-color: #5a4a1d; }
    .x { border: 0; background: #1f1f24; color: #ece7dd; width: 38px; height: 38px; border-radius: 10px; font-size: 18px; }
    nav { display: flex; gap: 4px; padding: 8px 10px; border-bottom: 1px solid #26262b; overflow-x: auto; }
    nav button { flex: 1; border: 1px solid #2a2a30; background: #141418; color: #a8a297; padding: 9px 6px; border-radius: 10px;
      font: 600 13px -apple-system, system-ui, sans-serif; font-family: inherit; white-space: nowrap; }
    nav button.on { background: #c1121f; border-color: #c1121f; color: #fff; }
    nav button .n { display: inline-block; min-width: 18px; padding: 0 5px; margin-left: 4px; border-radius: 9px; background: rgba(255,255,255,.15); font-size: 11px; }
    main { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 14px 14px 110px; }
    .card { background: #141418; border: 1px solid #26262b; border-radius: 14px; padding: 14px; margin-bottom: 12px; }
    .card h3 { margin: 0 0 10px; font-size: 12px; letter-spacing: .12em; text-transform: uppercase; color: #c9a14a; }
    label.f { display: block; font-size: 12px; color: #8d877d; margin: 10px 0 4px; text-transform: uppercase; letter-spacing: .06em; }
    select, input[type=date], input[type=time], input[type=search], textarea {
      width: 100%; font: 16px -apple-system, system-ui, sans-serif; font-family: inherit; color: #ece7dd; background: #0b0b0d; border: 1px solid #2f2f36;
      border-radius: 10px; padding: 11px 12px; -webkit-appearance: none; appearance: none; }
    textarea { min-height: 90px; resize: vertical; }
    .seg { display: flex; flex-wrap: wrap; gap: 6px; }
    .seg button { flex: 1 1 auto; border: 1px solid #2f2f36; background: #0b0b0d; color: #ece7dd; padding: 10px 12px; border-radius: 10px; font: 600 14px -apple-system, system-ui, sans-serif; font-family: inherit; }
    .seg button.on { background: #ece7dd; color: #0b0b0d; border-color: #ece7dd; }
    .big { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .bigbtn { border: 0; border-radius: 14px; padding: 16px 10px; font: 800 17px -apple-system, system-ui, sans-serif; font-family: inherit; color: #fff; }
    .bigbtn small { display: block; font-weight: 500; font-size: 12px; opacity: .85; margin-top: 2px; }
    .go { background: linear-gradient(180deg, #1f9d55, #157a40); }
    .stop { background: linear-gradient(180deg, #e0392b, #a8161f); }
    .bigbtn:disabled { opacity: .35; }
    .times { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .dur { margin-top: 10px; font-size: 14px; color: #8d877d; }
    .dur b { color: #ece7dd; }
    .topic { display: flex; align-items: center; gap: 12px; padding: 13px 12px; border: 1px solid #2a2a30; border-radius: 12px; margin-bottom: 8px; background: #0f0f12; }
    .topic.on { border-color: #1f9d55; background: rgba(31,157,85,.12); }
    .topic .box { width: 24px; height: 24px; flex: none; border-radius: 7px; border: 2px solid #4a4a52; display: grid; place-items: center; font-weight: 900; color: #fff; }
    .topic.on .box { background: #1f9d55; border-color: #1f9d55; }
    .muted { color: #8d877d; font-size: 14px; }
    .counts { position: sticky; top: -14px; z-index: 2; margin: -14px -14px 12px; padding: 10px 14px; background: #0b0b0d; border-bottom: 1px solid #26262b; display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .pill { font: 700 13px -apple-system, system-ui, sans-serif; font-family: inherit; padding: 5px 10px; border-radius: 99px; }
    .pc { background: rgba(31,157,85,.18); color: #4ade80; }
    .po { background: rgba(59,130,246,.2); color: #7fb0ff; }
    .pa { background: #1f1f24; color: #a8a297; }
    .tools { display: flex; gap: 6px; margin: 10px 0; }
    .tools button { flex: 1; border: 1px solid #2f2f36; background: #141418; color: #ece7dd; padding: 9px; border-radius: 10px; font: 600 13px -apple-system, system-ui, sans-serif; font-family: inherit; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .stu { position: relative; border: 1px solid #2a2a30; background: #0f0f12; color: #ece7dd; border-radius: 12px; padding: 12px 10px 12px 40px;
      text-align: left; font: 600 14px -apple-system, system-ui, sans-serif; font-family: inherit; min-height: 52px; line-height: 1.2; }
    .stu::before { content: ""; position: absolute; left: 10px; top: 50%; width: 20px; height: 20px; margin-top: -10px; border-radius: 6px; border: 2px solid #4a4a52; }
    .stu.C { border-color: #1f9d55; background: rgba(31,157,85,.14); }
    .stu.C::before { content: "C"; background: #1f9d55; border-color: #1f9d55; color: #fff; font-size: 12px; display: grid; place-items: center; }
    .stu.O { border-color: #3b82f6; background: rgba(59,130,246,.14); }
    .stu.O::before { content: "O"; background: #3b82f6; border-color: #3b82f6; color: #fff; font-size: 12px; display: grid; place-items: center; }
    .list { display: flex; flex-direction: column; gap: 6px; }
    .srow { display: flex; align-items: center; gap: 8px; border: 1px solid #2a2a30; background: #0f0f12; border-radius: 12px; padding: 8px 8px 8px 12px; }
    .srow.C { border-color: #1f9d55; background: rgba(31,157,85,.10); }
    .srow.O { border-color: #3b82f6; background: rgba(59,130,246,.10); }
    .sname { flex: 1; min-width: 0; font-weight: 600; font-size: 15px; line-height: 1.25; }
    .sname small { display: block; font-weight: 500; font-size: 11px; color: #8d877d; letter-spacing: .04em; text-transform: uppercase; margin-top: 2px; }
    .mb { flex: none; width: 76px; padding: 10px 0; border-radius: 10px; border: 1px solid #3a3a42; background: #16161a; color: #a8a297;
      font: 700 13px -apple-system, system-ui, sans-serif; }
    .mb.off.on { background: #1f9d55; border-color: #1f9d55; color: #fff; }
    .mb.onl.on { background: #3b82f6; border-color: #3b82f6; color: #fff; }
    .legend { font-size: 12px; color: #8d877d; margin-bottom: 8px; }
    footer { position: fixed; left: 0; right: 0; bottom: 0; padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
      background: linear-gradient(180deg, rgba(11,11,13,0), #0b0b0d 30%); display: flex; gap: 8px; pointer-events: auto; }
    footer button { border: 0; border-radius: 14px; padding: 15px; font: 800 16px -apple-system, system-ui, sans-serif; font-family: inherit; }
    .primary { flex: 1; background: #c9a14a; color: #1a1408; }
    .ghost { background: #1f1f24; color: #ece7dd; }
    .sum { width: 100%; border-collapse: collapse; font-size: 15px; }
    .sum td { padding: 8px 4px; border-bottom: 1px solid #222227; vertical-align: top; }
    .sum td:first-child { color: #8d877d; width: 38%; }
    .warn { border: 1px solid #7a2a1f; background: rgba(193,18,31,.12); color: #ffb4a8; border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; font-size: 14px; }
    .ok { border: 1px solid #1f6b3f; background: rgba(31,157,85,.12); color: #9be7b8; border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; font-size: 14px; }
    .danger { background: none; border: 1px solid #5a1d22; color: #ff8a93; padding: 10px; border-radius: 10px; width: 100%; font: 600 14px -apple-system, system-ui, sans-serif; font-family: inherit; margin-top: 6px; }
    .fab { position: fixed; right: 14px; bottom: calc(18px + env(safe-area-inset-bottom)); pointer-events: auto; border: 0; border-radius: 99px;
      padding: 14px 18px; font: 800 15px -apple-system, system-ui, sans-serif; color: #fff; background: #c1121f; box-shadow: 0 8px 30px rgba(0,0,0,.45); display: none; }
    .fab.show { display: block; }
    .toast { position: fixed; left: 50%; bottom: calc(90px + env(safe-area-inset-bottom)); transform: translateX(-50%); background: #000; color: #fff; border: 1px solid #c9a14a;
      padding: 10px 16px; border-radius: 12px; font: 600 14px -apple-system, system-ui, sans-serif; opacity: 0; transition: opacity .2s; pointer-events: none; max-width: 90vw; text-align: center; }
    .toast.show { opacity: 1; }
  </style>
  <div class="wrap hidden" id="wrap"></div>
  <button class="fab" id="fab">⚡ TP Quick-Fill</button>
  <div class="toast" id="toast"></div>`;

  const wrap = root.getElementById('wrap');
  const fab = root.getElementById('fab');
  const toastEl = root.getElementById('toast');
  let toastT;
  function toast(msg, ms) {
    toastEl.textContent = msg; toastEl.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), ms || 2200);
  }

  fab.onclick = () => open();
  function open() { wrap.classList.remove('hidden'); fab.classList.remove('show'); render(); }
  function minimize() { wrap.classList.add('hidden'); fab.classList.add('show'); }
  window.__tpqf = { open, version: VERSION };

  // Shortcuts to your batches' Teaching Plan pages (same LMS site you're on).
  const MY_BATCHES = [
    { name: 'FR Andheri WE Dec 26', group: 297, course: 4 },
    { name: 'AFM Andheri WE Dec 26', group: 863, course: 5 }
  ];

  if (!onTpPage) {
    const onLms = /\/(my|course|local|user|grade|calendar)\b|^\/$/.test(location.pathname) && !!document.querySelector('#page, #page-wrapper, .navbar');
    wrap.innerHTML = `<header><div class="t"><b>⚡ TP Quick-Fill</b><small>${onLms ? 'Choose a batch' : 'Wrong page'}</small></div><button class="x" id="close">✕</button></header>
      <main>
      ${onLms ? `<div class="card"><h3>Go to a Teaching Plan</h3>
        ${MY_BATCHES.map(b => `<a href="${location.origin}/local/teachingplan/view.php?id=${b.group}&courseid=${b.course}"
          style="display:block;text-decoration:none;text-align:center;margin-bottom:10px;background:#c9a14a;color:#1a1408;border-radius:14px;padding:16px;font:800 17px -apple-system,system-ui,sans-serif">${esc(b.name)}</a>`).join('')}
        <p class="muted">After the page opens, tap the ⚡ bookmark again.</p></div>` : ''}
      <div class="card"><h3>How it works</h3>
      <p>Quick-Fill works on a batch's <b>Teaching Plan Form</b> page in the LMS.</p>
      <p class="muted">Log in to the LMS, then tap ⚡ on any LMS page to jump to your batch — or open the batch's Teaching Plan page and tap ⚡ there.</p></div></main>`;
    wrap.classList.remove('hidden');
    root.getElementById('close').onclick = () => { host.remove(); delete window.__tpqf; };
    return;
  }

  // ---------- read the page ----------
  const page = {
    batch: ($('#batchname') || {}).value || document.title,
    courseid: (form.courseid || {}).value || '',
    groupid: (form.groupid || {}).value || '',
    centres: Array.from(form.centre.options).filter(o => o.value).map(o => ({ v: o.value, t: o.text.trim() })),
    modules: Array.from(form.module.options).filter(o => o.value).map(o => ({ v: o.value, t: o.text.trim() })),
    faculty: Array.from(form.facultyid.options).filter(o => o.value).map(o => ({ v: o.value, t: o.text.trim() })),
    batchtypes: $$('[name="batchtype"]', form).map(r => r.value),
    modes: $$('[name="deliverymode"]', form).map(r => r.value),
    students: $$('[name="classroom_students[]"]', form).map(cb => {
      const row = cb.closest('[data-studentid]') || cb.closest('li, tr, div');
      const nameEl = row && (row.querySelector('.attn-name') || row);
      return { id: cb.value, name: (nameEl ? nameEl.textContent : cb.value).trim().replace(/\s+/g, ' ') };
    }).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))   // A → Z
  };

  // ---------- smart defaults from the batch name ----------
  // e.g. "FR Andheri WE Dec 26" → module FR, centre Andheri, Weekend
  function guessDefaults() {
    const name = page.batch;
    const code = (name.split(/\s+/)[0] || '').toUpperCase();
    const mod = page.modules.find(m => m.v.toUpperCase() === code || m.v.toUpperCase().startsWith(code + ' ') || m.v.toUpperCase().startsWith(code + '('));
    const centre = page.centres.find(c => new RegExp('\\b' + c.v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(name));
    const bt = /\bWE\b/i.test(name) ? 'Weekend' : /\bWD\b/i.test(name) ? 'Weekday' : '';
    return {
      module: mod ? mod.v : '',
      centre: centre ? centre.v : '',
      batchtype: page.batchtypes.includes(bt) ? bt : '',
      mode: page.modes.includes('Classroom') ? 'Classroom' : (page.modes[0] || '')
    };
  }

  // ---------- storage (this device only) ----------
  // ---------- fixed settings per batch ----------
  // Built-in settings for the batches you run. They can be changed on the phone
  // (⚙ Settings tab); a change made there is saved on that device and wins.
  const PRESETS = [
    { batch: /^AFM Andheri WE Dec 26$/i, centre: 'Andheri', module: /^AFM\b/i, faculty: /binoy\s+thomas/i,
      batchtype: 'Weekend', mode: 'Hybrid', start: '09:30', end: '13:30', days: [6, 0] },
    { batch: /^FR Andheri WE Dec 26$/i, centre: 'Andheri', module: /^FR\b/i, faculty: /binoy\s+thomas/i,
      batchtype: 'Weekend', mode: 'Hybrid', start: '14:00', end: '18:00', days: [6, 0] }
  ];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // ---------- study-text chapters (written into Notes) ----------
  // Each entry: [chapter no., chapter name, matching LMS topic or null if unclear].
  // The matching topic is ticked automatically when the chapter is picked.
  const CHAPTERS = {
    FR: [
      [1, 'Published financial statements', 'Published Financial Statements'],
      [2, 'Tangible non-current assets', 'Reporting of Assets'],
      [3, 'Intangible assets', 'Reporting of Assets'],
      [4, 'Impairment of assets', 'Reporting of Assets'],
      [5, 'Non-current assets held for sale and discontinued operations', 'Reporting of Assets'],
      [6, 'A conceptual and regulatory framework', 'Conceptual & Regulatory Framework'],
      [7, 'Conceptual framework: Measurement', 'Conceptual & Regulatory Framework'],
      [8, 'Other standards', null],
      [9, 'Foreign currency', 'Taxation and Foreign Exchange'],
      [10, 'Revenue', 'Reporting of Revenue & other concepts'],
      [11, 'Leases', null],
      [12, 'Financial assets and financial liabilities', 'Reporting of Financial assets & liabilities'],
      [13, 'Taxation', 'Taxation and Foreign Exchange'],
      [14, 'Earnings per share', null],
      [15, 'IAS 37 and IAS 10', null],
      [16, 'Statement of cash flows', 'Statement of Cash Flows'],
      [17, 'Principles of consolidated financial statements', 'Consolidation and Group Disposal'],
      [18, 'Consolidated statement of financial position', 'Consolidation and Group Disposal'],
      [19, 'Consolidated statement of profit or loss', 'Consolidation and Group Disposal'],
      [20, 'Associates', 'Consolidation and Group Disposal'],
      [21, 'Group disposals', 'Consolidation and Group Disposal'],
      [22, 'Interpretation of financial statements', 'Interpretation of FInancial Statements'],
      [23, 'Employability and technology skills', null],
      [24, 'Appendix 1: Published financial statements', 'Published Financial Statements'],
      [25, 'Appendix 2: Objective case questions', null],
      [26, 'References', null]
    ],
    AFM: [
      [1, 'The role and responsibility of the financial manager', 'Financial Management & Investment Decisions'],
      [2, 'Investment appraisal', 'Financial Management & Investment Decisions'],
      [3, 'International operations and international investment appraisal', 'Financial Management & Investment Decisions'],
      [4, 'The financing decision', 'Financing & Dividend Policy'],
      [5, 'The dividend decision', 'Financing & Dividend Policy'],
      [6, 'The weighted average cost of capital (WACC)', 'Cost of Capital & Valuation Techniques'],
      [7, 'Risk adjusted WACC and adjusted present value', 'Cost of Capital & Valuation Techniques'],
      [8, 'Option pricing', null],
      [9, 'An introduction to risk management', 'Risk Management & Derivatives'],
      [10, 'Hedging foreign exchange risk', 'Risk Management & Derivatives'],
      [11, 'Hedging interest rate risk', 'Risk Management & Derivatives'],
      [12, 'Strategic aspects of acquisitions', 'Strategic Corporate Finance & Reconstruction'],
      [13, 'Business valuation', 'Cost of Capital & Valuation Techniques'],
      [14, 'Corporate failure and reconstruction', 'Strategic Corporate Finance & Reconstruction'],
      [15, 'Professional skills', null],
      [16, 'Employability and technology skills', null],
      [17, 'Questions and Answers', null]
    ]
  };
  const modCode = m => ((m || '').split(/[\s(]/)[0] || '').toUpperCase();
  const chaptersFor = m => CHAPTERS[modCode(m)] || [];
  const chapterText = c => `CHP - ${c[0]} - ${c[1]}`;
  const pickOpt = (list, test) => {
    if (!test) return '';
    const o = list.find(x => test instanceof RegExp ? (test.test(x.v) || test.test(x.t)) : (x.v === test || x.t === test));
    return o ? o.v : '';
  };
  function builtInSettings() {
    const g = guessDefaults();
    const p = PRESETS.find(x => x.batch.test(page.batch.trim()));
    if (!p) return Object.assign({ faculty: '', start: '', end: '', days: [] }, g);
    return {
      centre: pickOpt(page.centres, p.centre) || g.centre,
      module: pickOpt(page.modules, p.module) || g.module,
      faculty: pickOpt(page.faculty, p.faculty),
      batchtype: page.batchtypes.includes(p.batchtype) ? p.batchtype : g.batchtype,
      mode: page.modes.includes(p.mode) ? p.mode : g.mode,
      start: p.start, end: p.end, days: p.days.slice()
    };
  }

  const KEY = `tpqf:${page.courseid}:${page.groupid}`;
  const SET = `tpqf-set:${page.courseid}:${page.groupid}`;
  const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  let settings = Object.assign(builtInSettings(), load(SET) || {});
  const FIXED = ['centre', 'module', 'faculty', 'batchtype', 'mode'];

  function freshDraft() {
    const x = { date: todayISO(), start: settings.start || '', end: settings.end || '', liveStart: null, liveEnd: null,
      topics: [], chapters: [], att: {}, notes: '', filledAt: null };
    FIXED.forEach(k => x[k] = settings[k] || '');
    return x;
  }
  let d = load(KEY) || freshDraft();
  if (!Array.isArray(d.chapters)) d.chapters = [];

  // What goes into the LMS Notes box: the chapter line(s), then any extra note.
  function composedNotes() {
    const list = chaptersFor(d.module);
    const lines = d.chapters.slice().sort((a, b) => a - b)
      .map(n => list.find(c => c[0] === n)).filter(Boolean).map(chapterText);
    const extra = (d.notes || '').trim();
    return lines.concat(extra ? [extra] : []).join('\n');
  }
  // A new day means a new lecture: start fresh (with today's date) if the old
  // draft was already filled into the form, or was never really used.
  if (d.date !== todayISO()) {
    const untouched = !d.liveStart && !Object.keys(d.att || {}).length && !(d.topics || []).length;
    if (d.filledAt || untouched) d = freshDraft();
  }
  let tab = d.liveStart && !d.liveEnd ? 'att' : 'lecture';
  let editDetails = false;   // change fixed details for this lecture only
  let editSettings = false;  // unlock the ⚙ Settings tab

  function save() { localStorage.setItem(KEY, JSON.stringify(d)); }
  function saveSettings() { localStorage.setItem(SET, JSON.stringify(settings)); }
  const label = (k, v) => {
    if (!v) return '—';
    if (k === 'faculty') { const f = page.faculty.find(o => o.v === v); return f ? f.t : v; }
    if (k === 'module') { const m = page.modules.find(o => o.v === v); return m ? m.t : v; }
    if (k === 'batchtype' && v === 'CollegeWorkshop') return 'College/Workshop';
    return v;
  };
  const NAMES = { centre: 'Centre', module: 'Module', faculty: 'Faculty', batchtype: 'Batch type', mode: 'Mode' };

  // ---------- topics come from the LMS itself ----------
  // We set the page's own Module dropdown; the page then loads that module's
  // topics. We read them from there, so names/ids always match the LMS.
  let topicList = [];
  let topicsFor = null;
  let topicsLoading = false;
  async function loadTopics() {
    if (!d.module) { topicList = []; topicsFor = null; return; }
    if (topicsFor === d.module && topicList.length) return;
    topicsLoading = true; render();
    form.module.value = d.module;
    form.module.dispatchEvent(new Event('change', { bubbles: true }));
    let list = [];
    for (let i = 0; i < 40; i++) {           // wait up to ~8s
      await sleep(200);
      list = $$('[name="topicname[]"]', form);
      if (list.length) break;
    }
    topicList = list.map(cb => ({ id: cb.value, name: ((cb.closest('label') || cb.parentElement).textContent || cb.value).trim() }));
    topicsFor = d.module;
    d.topics = d.topics.filter(id => topicList.some(t => t.id === id));
    topicsLoading = false; save(); render();
  }

  // ---------- live timer ----------
  setInterval(() => {
    const el = root.getElementById('live');
    if (!el || !d.liveStart) return;
    const end = d.liveEnd ? toMin(d.liveEnd) : toMin(nowHM());
    el.textContent = (d.liveEnd ? '■ ' : '● ') + fmtDur(end - toMin(d.liveStart));
  }, 15000);

  // ---------- counts & checks ----------
  function counts() {
    let C = 0, O = 0;
    page.students.forEach(s => { if (d.att[s.id] === 'C') C++; else if (d.att[s.id] === 'O') O++; });
    return { C, O, A: page.students.length - C - O, total: page.students.length };
  }
  function problems() {
    const p = [];
    const c = counts();
    if (!d.date) p.push('Lecture date is missing.');
    else if (d.date !== todayISO()) p.push(`Date is ${fmtDate(d.date)}, not today. Make sure that's intended.`);
    if (!d.start) p.push('Start time is missing.');
    if (!d.end) p.push('End time is missing.');
    if (d.start && d.end) {
      const m = toMin(d.end) - toMin(d.start);
      if (m <= 0) p.push('End time is before (or equal to) the start time.');
      else if (m > 6 * 60) p.push(`Lecture length is ${fmtDur(m)} — longer than 6 hours. Please double-check.`);
      else if (m < 30) p.push(`Lecture length is only ${fmtDur(m)}. Please double-check.`);
    }
    if (!d.centre) p.push('Centre is not selected.');
    if (!d.module) p.push('Module is not selected.');
    if (!d.faculty) p.push('Faculty is not selected.');
    if (!d.batchtype) p.push('Batch type is not selected.');
    if (!d.mode) p.push('Mode of delivery is not selected.');
    if (!d.topics.length) p.push('No topic selected (the LMS requires at least one).');
    if (chaptersFor(d.module).length && !d.chapters.length) p.push('No chapter picked — management needs the chapter number in Notes.');
    if (!c.C && !c.O) p.push('No student marked present (the LMS requires at least one).');
    return p;
  }

  // ---------- render ----------
  function opt(list, val, ph) {
    return `<option value="">${esc(ph)}</option>` + list.map(o => `<option value="${esc(o.v)}"${o.v === val ? ' selected' : ''}>${esc(o.t)}</option>`).join('');
  }
  function seg(name, values, val) {
    return `<div class="seg" data-seg="${name}">` + values.map(v =>
      `<button type="button" data-v="${esc(v)}" class="${v === val ? 'on' : ''}">${esc(v === 'CollegeWorkshop' ? 'College/Workshop' : v)}</button>`).join('') + `</div>`;
  }

  function chapterCard() {
    const list = chaptersFor(d.module);
    if (!list.length) return '';
    const chosen = d.chapters.slice().sort((a, b) => a - b).map(n => list.find(c => c[0] === n)).filter(Boolean);
    return `<div class="card"><h3>Chapter(s) covered · written into Notes</h3>
      <select id="chapterPick"><option value="">＋ Add a chapter…</option>${list.filter(c => !d.chapters.includes(c[0]))
        .map(c => `<option value="${c[0]}">Ch ${c[0]} · ${esc(c[1])}</option>`).join('')}</select>
      <div style="margin-top:10px">${chosen.length
        ? chosen.map(c => `<div class="topic on" data-chap="${c[0]}"><span class="box">✓</span><span style="flex:1">${esc(chapterText(c))}</span><span class="muted" style="font-size:18px">✕</span></div>`).join('')
        : '<p class="muted" style="margin:0">No chapter yet. Confirm it with the faculty, then add it here.</p>'}</div>
    </div>`;
  }

  async function addChapter(n) {
    const c = chaptersFor(d.module).find(x => x[0] === n);
    if (!c || d.chapters.includes(n)) return;
    d.chapters.push(n); save(); render();
    if (!c[2]) { toast(`Ch ${n} added · pick its topic yourself`); return; }
    await loadTopics();
    const t = topicList.find(x => x.name.toLowerCase() === c[2].toLowerCase());
    if (!t) { toast(`Ch ${n} added`); return; }
    if (!d.topics.includes(t.id)) { d.topics.push(t.id); save(); render(); toast(`Ch ${n} added · also ticked topic “${t.name}”`, 3200); }
    else toast(`Ch ${n} added`);
  }

  function render() {
    const c = counts();
    const liveTxt = d.liveStart ? (d.liveEnd ? '■ ' + fmtDur(toMin(d.liveEnd) - toMin(d.liveStart)) : '● ' + fmtDur(toMin(nowHM()) - toMin(d.liveStart))) : '';
    let body = '';

    if (tab === 'lecture') {
      const dow = d.date ? (() => { const [y, m, dd] = d.date.split('-').map(Number); return new Date(y, m - 1, dd).getDay(); })() : null;
      const offDay = settings.days && settings.days.length && dow != null && !settings.days.includes(dow);
      const plannedTimes = settings.start && d.start === settings.start && d.end === settings.end;
      const changed = FIXED.filter(k => (d[k] || '') !== (settings[k] || ''));
      body = `
      <div class="card"><h3>Lecture</h3>
        <label class="f">Date</label><input type="date" id="date" value="${esc(d.date)}">
        ${offDay ? `<div class="warn" style="margin-top:8px">${DAYS[dow]} is not a usual lecture day (usual: ${settings.days.map(x => DAYS[x]).join(' & ')}). Check the timings below.</div>` : ''}
        <div class="times">
          <div><label class="f">Start time</label><input type="time" id="start" value="${esc(d.start)}"></div>
          <div><label class="f">End time</label><input type="time" id="end" value="${esc(d.end)}"></div>
        </div>
        <div class="dur">Duration: <b>${d.start && d.end ? fmtDur(toMin(d.end) - toMin(d.start)) : '—'}</b>
          ${plannedTimes ? ' · usual timings' : settings.start ? ` · <a href="#" id="usualTimes" style="color:#c9a14a">use usual ${fmt12(settings.start)}–${fmt12(settings.end)}</a>` : ''}</div>
        <label class="f" style="margin-top:14px">Live clock (optional)</label>
        <div class="big">
          <button class="bigbtn go" id="startNow" ${d.liveStart ? 'disabled' : ''}>▶ Start<small>${d.liveStart ? 'Started ' + fmt12(d.liveStart) : 'Sets start to now'}</small></button>
          <button class="bigbtn stop" id="endNow" ${!d.liveStart || d.liveEnd ? 'disabled' : ''}>■ End<small>${d.liveEnd ? 'Ended ' + fmt12(d.liveEnd) : 'Sets end to now'}</small></button>
        </div>
        <div class="dur">Only use these if the lecture starts or ends at a different time than planned.</div>
      </div>
      <div class="card"><h3>🔒 Fixed for this batch</h3>
        ${editDetails ? `
          <div class="muted">Changes here apply to <b>this lecture only</b>. To change them for good, use ⚙ Settings.</div>
          <label class="f">Centre</label><select id="centre">${opt(page.centres, d.centre, 'Select a centre')}</select>
          <label class="f">Module</label><select id="module">${opt(page.modules, d.module, 'Select a module')}</select>
          <label class="f">Faculty</label><select id="faculty">${opt(page.faculty, d.faculty, 'Select a faculty')}</select>
          <label class="f">Batch type</label>${seg('batchtype', page.batchtypes, d.batchtype)}
          <label class="f">Mode of delivery</label>${seg('mode', page.modes, d.mode)}
          <div class="tools"><button id="doneDetails">✓ Done</button>${changed.length ? '<button id="restoreDetails">↺ Back to fixed settings</button>' : ''}</div>`
        : `<table class="sum">${FIXED.map(k => `<tr><td>${NAMES[k]}</td><td>${esc(label(k, d[k]))}${changed.includes(k) ? ' <span style="color:#e9c46a;font-size:12px">(changed for today)</span>' : ''}</td></tr>`).join('')}</table>
          <div class="tools"><button id="editDetails">✎ Change for this lecture only</button></div>`}
      </div>
      <div class="card"><h3>Draft</h3>
        <p class="muted">Everything is saved on this phone after each tap. ${d.filledAt ? `Last filled into the form at <b>${esc(d.filledAt)}</b>.` : ''}</p>
        <button class="danger" id="reset">Start a new lecture (clear this draft)</button>
      </div>`;
    }

    if (tab === 'topics') {
      if (!d.module) body = `<div class="card"><h3>Topics</h3><p class="muted">Pick a module on the Lecture tab first.</p></div>`;
      else if (topicsLoading) body = `<div class="card"><h3>Topics</h3><p class="muted">Loading topics from the LMS…</p></div>`;
      else if (!topicList.length) body = `<div class="card"><h3>Topics</h3><p class="muted">No topics loaded yet.</p><div class="tools"><button id="reloadTopics">↻ Load topics</button></div></div>`;
      else body = chapterCard() + `<div class="card"><h3>Topics taught · ${esc(d.module)}</h3>` +
        topicList.map(t => `<div class="topic ${d.topics.includes(t.id) ? 'on' : ''}" data-topic="${esc(t.id)}"><span class="box">${d.topics.includes(t.id) ? '✓' : ''}</span><span>${esc(t.name)}</span></div>`).join('') +
        `</div>`;
    }

    if (tab === 'att') {
      const q = (root.getElementById('q') || {}).value || '';
      body = `<div class="counts">
          <span class="pill pc">Offline ${c.C}</span><span class="pill po">Online ${c.O}</span><span class="pill pa">Absent ${c.A}</span>
          <span class="muted" style="margin-left:auto">${c.total} students</span></div>
        <div class="legend">Tap <b style="color:#4ade80">Offline</b> (in class — “Classroom” in the LMS) or <b style="color:#7fb0ff">Online</b> beside each name. Tap again to clear. No tap = absent.</div>
        <input type="search" id="q" placeholder="Search a name…" value="${esc(q)}">
        <div class="tools"><button id="allC">All Offline</button><button id="allO">All Online</button><button id="clearAll">Clear all</button></div>
        <div class="list">` +
        page.students.filter(s => !q || s.name.toLowerCase().includes(q.toLowerCase())).map(s => {
          const m = d.att[s.id] || '';
          return `<div class="srow ${m}" data-row="${esc(s.id)}">
            <span class="sname">${esc(s.name)}<small>${m === 'C' ? 'Offline' : m === 'O' ? 'Online' : 'Absent'}</small></span>
            <button class="mb off ${m === 'C' ? 'on' : ''}" data-sid="${esc(s.id)}" data-m="C">Offline</button>
            <button class="mb onl ${m === 'O' ? 'on' : ''}" data-sid="${esc(s.id)}" data-m="O">Online</button>
          </div>`;
        }).join('') +
        `</div>`;
    }

    if (tab === 'notes') {
      const cn = composedNotes();
      body = chapterCard() +
        `<div class="card"><h3>Extra note (optional)</h3><textarea id="notes" placeholder="Anything else to record about this lecture…">${esc(d.notes)}</textarea></div>
        <div class="card"><h3>Goes into the LMS Notes box</h3>
          <div id="notesPreview" style="white-space:pre-wrap;font:14px ui-monospace,Menlo,Consolas,monospace;color:#9be7b8;background:#000;border-radius:10px;padding:10px;min-height:40px">${cn ? esc(cn) : '<span class="muted">(empty)</span>'}</div>
        </div>`;
    }

    if (tab === 'settings') {
      const s = settings;
      body = editSettings ? `
        <div class="card"><h3>🔓 Edit fixed settings</h3>
          <div class="muted">Saved on this phone for <b>${esc(page.batch)}</b>. New lectures start with these.</div>
          <label class="f">Centre</label><select id="sCentre">${opt(page.centres, s.centre, 'Select a centre')}</select>
          <label class="f">Module</label><select id="sModule">${opt(page.modules, s.module, 'Select a module')}</select>
          <label class="f">Faculty</label><select id="sFaculty">${opt(page.faculty, s.faculty, 'Select a faculty')}</select>
          <label class="f">Batch type</label>${seg('s-batchtype', page.batchtypes, s.batchtype)}
          <label class="f">Mode of delivery</label>${seg('s-mode', page.modes, s.mode)}
          <div class="times">
            <div><label class="f">Usual start</label><input type="time" id="sStart" value="${esc(s.start)}"></div>
            <div><label class="f">Usual end</label><input type="time" id="sEnd" value="${esc(s.end)}"></div>
          </div>
          <label class="f">Usual days</label>
          <div class="seg" id="sDays">${[1, 2, 3, 4, 5, 6, 0].map(i => `<button type="button" data-day="${i}" class="${(s.days || []).includes(i) ? 'on' : ''}">${DAYS[i]}</button>`).join('')}</div>
          <div class="tools" style="margin-top:14px"><button id="saveSettings" style="background:#c9a14a;color:#1a1408;border-color:#c9a14a">🔒 Save &amp; lock</button><button id="cancelSettings">Cancel</button></div>
          <button class="danger" id="resetSettings">Reset to built-in settings</button>
        </div>`
      : `<div class="card"><h3>🔒 Fixed settings · ${esc(page.batch)}</h3>
          <table class="sum">
            ${FIXED.map(k => `<tr><td>${NAMES[k]}</td><td>${esc(label(k, s[k]))}</td></tr>`).join('')}
            <tr><td>Usual timings</td><td>${s.start ? fmt12(s.start) + ' – ' + fmt12(s.end) + '<br><b>' + fmtDur(toMin(s.end) - toMin(s.start)) + '</b>' : '—'}</td></tr>
            <tr><td>Usual days</td><td>${(s.days || []).length ? s.days.map(x => DAYS[x]).join(' & ') : '—'}</td></tr>
            <tr><td>Start date</td><td>Today's date, automatically</td></tr>
          </table>
          <div class="tools" style="margin-top:12px"><button id="unlockSettings">🔓 Unlock to edit</button></div>
        </div>
        <div class="card"><h3>Version</h3><p class="muted">TP Quick-Fill ${VERSION}</p></div>`;
    }

    if (tab === 'review') {
      const p = problems();
      const names = topicList.filter(t => d.topics.includes(t.id)).map(t => t.name);
      const fac = page.faculty.find(f => f.v === d.faculty);
      const absent = page.students.filter(s => !d.att[s.id]).map(s => s.name);
      body = (p.length ? p.map(x => `<div class="warn">⚠ ${esc(x)}</div>`).join('') : `<div class="ok">✓ Everything required is filled in.</div>`) +
        `<div class="card"><h3>Summary</h3><table class="sum">
          <tr><td>Batch</td><td>${esc(page.batch)}</td></tr>
          <tr><td>Date</td><td>${esc(fmtDate(d.date))}</td></tr>
          <tr><td>Time</td><td>${fmt12(d.start)} – ${fmt12(d.end)}<br><b>${d.start && d.end ? fmtDur(toMin(d.end) - toMin(d.start)) : '—'}</b></td></tr>
          <tr><td>Centre</td><td>${esc(d.centre || '—')}</td></tr>
          <tr><td>Module</td><td>${esc(d.module || '—')}</td></tr>
          <tr><td>Topics</td><td>${names.length ? names.map(esc).join('<br>') : '—'}</td></tr>
          <tr><td>Faculty</td><td>${esc(fac ? fac.t : '—')}</td></tr>
          <tr><td>Batch type</td><td>${esc(d.batchtype || '—')}</td></tr>
          <tr><td>Mode</td><td>${esc(d.mode || '—')}</td></tr>
          <tr><td>Attendance</td><td><b>${c.C}</b> Offline (Classroom) · <b>${c.O}</b> Online · <b>${c.A}</b> absent</td></tr>
          ${absent.length && absent.length <= 15 ? `<tr><td>Absent</td><td class="muted">${absent.map(esc).join(', ')}</td></tr>` : ''}
          <tr><td>Notes</td><td style="white-space:pre-wrap">${composedNotes() ? esc(composedNotes()) : '—'}</td></tr>
        </table></div>
        <div class="card"><h3>What happens next</h3><p class="muted">“Fill the form” copies this into the LMS form below. <b>Nothing is submitted.</b> You then check the form and tap the LMS's own <b>Submit</b> button.</p></div>`;
    }

    const tabs = [['lecture', 'Lecture'], ['topics', 'Topics', d.topics.length], ['att', 'Attendance', c.C + c.O], ['notes', 'Notes'], ['review', 'Review'], ['settings', '⚙']];
    wrap.innerHTML = `
      <header><div class="t"><b>${esc(page.batch)}</b><small>⚡ TP Quick-Fill</small></div>
        <span class="live ${d.liveStart ? 'on' : ''} ${d.liveEnd ? 'done' : ''}" id="live">${liveTxt}</span>
        <button class="x" id="min" title="Hide">✕</button></header>
      <nav>${tabs.map(([k, t, n]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}${n ? `<span class="n">${n}</span>` : ''}</button>`).join('')}</nav>
      <main id="main">${body}</main>
      <footer>${tab === 'review'
        ? `<button class="ghost" data-tab="att">◀ Back</button><button class="primary" id="fill">Fill the form ▶</button>`
        : `<button class="primary" data-tab="review">Review &amp; fill ▶</button>`}</footer>`;
    bind();
  }

  // ---------- events ----------
  function bind() {
    const g = id => root.getElementById(id);
    $$('[data-tab]', wrap).forEach(b => b.onclick = () => {
      tab = b.dataset.tab;
      if (tab === 'topics' || tab === 'review') loadTopics();
      render();
      g('main') && (g('main').scrollTop = 0);
    });
    g('min').onclick = minimize;

    if (g('startNow')) g('startNow').onclick = () => { d.start = d.liveStart = nowHM(); if (!d.date) d.date = todayISO(); save(); toast('Lecture started at ' + fmt12(d.start)); tab = 'att'; render(); };
    if (g('endNow')) g('endNow').onclick = () => { d.end = d.liveEnd = nowHM(); save(); toast('Lecture ended · ' + fmtDur(toMin(d.end) - toMin(d.start))); tab = 'review'; loadTopics(); render(); };
    ['date', 'start', 'end'].forEach(k => { if (g(k)) g(k).onchange = e => { d[k] = e.target.value; save(); render(); }; });
    if (g('usualTimes')) g('usualTimes').onclick = e => { e.preventDefault(); d.start = settings.start; d.end = settings.end; save(); render(); };
    ['centre', 'faculty'].forEach(k => { if (g(k)) g(k).onchange = e => { d[k] = e.target.value; save(); }; });
    if (g('module')) g('module').onchange = e => { d.module = e.target.value; d.topics = []; d.chapters = []; topicList = []; topicsFor = null; save(); loadTopics(); };
    $$('[data-seg]', wrap).forEach(s => $$('button', s).forEach(b => b.onclick = () => {
      const k = s.dataset.seg;
      if (k.startsWith('s-')) { $$('button', s).forEach(x => x.classList.toggle('on', x === b)); return; } // settings form: applied on Save
      d[k] = b.dataset.v; save(); render();
    }));
    if (g('editDetails')) g('editDetails').onclick = () => { editDetails = true; render(); };
    if (g('doneDetails')) g('doneDetails').onclick = () => { editDetails = false; render(); };
    if (g('restoreDetails')) g('restoreDetails').onclick = () => {
      const modChanged = d.module !== settings.module;
      FIXED.forEach(k => d[k] = settings[k] || '');
      if (modChanged) { d.topics = []; topicList = []; topicsFor = null; loadTopics(); }
      editDetails = false; save(); render();
    };

    // ⚙ Settings
    if (g('unlockSettings')) g('unlockSettings').onclick = () => { editSettings = true; render(); };
    if (g('cancelSettings')) g('cancelSettings').onclick = () => { editSettings = false; render(); };
    if (g('sDays')) $$('[data-day]', g('sDays')).forEach(b => b.onclick = () => b.classList.toggle('on'));
    if (g('saveSettings')) g('saveSettings').onclick = () => {
      const old = Object.assign({}, settings);
      const segVal = n => { const b = wrap.querySelector(`[data-seg="${n}"] .on`); return b ? b.dataset.v : ''; };
      settings = {
        centre: g('sCentre').value, module: g('sModule').value, faculty: g('sFaculty').value,
        batchtype: segVal('s-batchtype'), mode: segVal('s-mode'),
        start: g('sStart').value, end: g('sEnd').value,
        days: $$('[data-day].on', g('sDays')).map(b => Number(b.dataset.day))
      };
      saveSettings();
      // Carry the change into today's draft wherever it still had the old value.
      FIXED.concat(['start', 'end']).forEach(k => { if ((d[k] || '') === (old[k] || '')) d[k] = settings[k] || ''; });
      if (d.module !== old.module) { d.topics = []; topicList = []; topicsFor = null; }
      save(); editSettings = false; render(); toast('Settings saved & locked');
    };
    if (g('resetSettings')) g('resetSettings').onclick = () => {
      if (!confirm('Go back to the built-in settings for this batch?')) return;
      localStorage.removeItem(SET); settings = builtInSettings(); editSettings = false; render(); toast('Built-in settings restored');
    };
    if (g('reset')) g('reset').onclick = () => {
      if (!confirm('Clear this draft and start a new lecture? (The LMS is not affected.)')) return;
      d = freshDraft(); save(); tab = 'lecture'; render(); toast('New lecture ready');
    };

    $$('[data-topic]', wrap).forEach(el => el.onclick = () => {
      const id = el.dataset.topic;
      d.topics = d.topics.includes(id) ? d.topics.filter(x => x !== id) : d.topics.concat(id);
      save(); render();
    });
    if (g('reloadTopics')) g('reloadTopics').onclick = () => { topicsFor = null; loadTopics(); };
    if (g('chapterPick')) g('chapterPick').onchange = e => { const n = Number(e.target.value); if (n) addChapter(n); };
    $$('[data-chap]', wrap).forEach(el => el.onclick = () => {
      const n = Number(el.dataset.chap);
      d.chapters = d.chapters.filter(x => x !== n); save(); render();
      toast(`Ch ${n} removed (its topic stays ticked — untick it if needed)`, 3000);
    });

    $$('[data-sid]', wrap).forEach(el => el.onclick = () => {
      const id = el.dataset.sid, mode = el.dataset.m;
      if (d.att[id] === mode) delete d.att[id]; else d.att[id] = mode;   // same button again = clear
      save();
      const m = d.att[id] || '';
      const row = el.closest('[data-row]');
      row.className = 'srow ' + m;
      row.querySelector('small').textContent = m === 'C' ? 'Offline' : m === 'O' ? 'Online' : 'Absent';
      row.querySelector('.mb.off').classList.toggle('on', m === 'C');
      row.querySelector('.mb.onl').classList.toggle('on', m === 'O');
      const c = counts();
      const pills = $$('.pill', wrap);
      pills[0].textContent = 'Offline ' + c.C; pills[1].textContent = 'Online ' + c.O; pills[2].textContent = 'Absent ' + c.A;
      const n = wrap.querySelector('nav [data-tab="att"]');
      if (n) n.innerHTML = 'Attendance' + (c.C + c.O ? `<span class="n">${c.C + c.O}</span>` : '');
    });
    if (g('q')) g('q').oninput = () => { const pos = g('q').selectionStart; render(); const q = g('q'); q.focus(); q.setSelectionRange(pos, pos); };
    const setAll = v => { page.students.forEach(s => { if (v) d.att[s.id] = v; else delete d.att[s.id]; }); save(); render(); };
    if (g('allC')) g('allC').onclick = () => setAll('C');
    if (g('allO')) g('allO').onclick = () => setAll('O');
    if (g('clearAll')) g('clearAll').onclick = () => { if (confirm('Clear attendance for all students?')) setAll(null); };

    if (g('notes')) g('notes').oninput = e => {
      d.notes = e.target.value; save();
      const pv = g('notesPreview'); if (pv) pv.textContent = composedNotes() || '(empty)';
    };
    if (g('fill')) g('fill').onclick = fillForm;
  }

  // ---------- fill the real form (never submits) ----------
  function setRadio(name, value) {
    const r = $$(`[name="${name}"]`, form).find(x => x.value === value);
    if (r && !r.checked) r.click();
    if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  function setVal(el, v) {
    if (!el) return;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function setCheck(cb, on) {
    if (!cb || cb.checked === on) return;
    cb.checked = on;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function fillForm() {
    const p = problems().filter(x => !/not today|longer than|only/.test(x));
    if (p.length && !confirm('Some required items are missing:\n\n• ' + p.join('\n• ') + '\n\nFill the form anyway?')) return;
    toast('Filling the form…', 4000);

    setVal(form.centre, d.centre);
    if (form.module.value !== d.module || !$$('[name="topicname[]"]', form).length) {
      topicsFor = null; await loadTopics();
    }
    $$('[name="topicname[]"]', form).forEach(cb => setCheck(cb, d.topics.includes(cb.value)));
    setVal(form.facultyid, d.faculty);
    if (d.batchtype) setRadio('batchtype', d.batchtype);
    if (d.mode) setRadio('deliverymode', d.mode);
    setVal(form.startdate, d.date);
    setVal(form.starttime, d.start);
    setVal(form.endtime, d.end);
    page.students.forEach(s => {
      const c = form.querySelector(`[name="classroom_students[]"][value="${CSS.escape(s.id)}"]`);
      const o = form.querySelector(`[name="online_students[]"][value="${CSS.escape(s.id)}"]`);
      setCheck(c, d.att[s.id] === 'C');
      setCheck(o, d.att[s.id] === 'O');
    });
    if (form.notes) setVal(form.notes, composedNotes());

    // Read the form back to confirm what is actually in it now.
    await sleep(300);
    const got = {
      C: $$('[name="classroom_students[]"]:checked', form).length,
      O: $$('[name="online_students[]"]:checked', form).length,
      T: $$('[name="topicname[]"]:checked', form).length
    };
    const c = counts();
    const match = got.C === c.C && got.O === c.O && got.T === d.topics.length;
    d.filledAt = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    save();

    minimize();
    const submit = form.querySelector('[type="submit"]');
    showBanner(match
      ? `✓ Form filled: ${got.T} topic(s), ${got.C} Offline + ${got.O} Online. Check it, then tap Submit.`
      : `⚠ Form filled, but please check: ${got.T}/${d.topics.length} topics, ${got.C}/${c.C} Offline, ${got.O}/${c.O} Online.`, match);
    if (submit) {
      submit.style.outline = '4px solid #f1c40f';
      submit.style.outlineOffset = '3px';
    }
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function showBanner(msg, ok) {
    let b = root.getElementById('banner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'banner';
      b.style.cssText = 'position:fixed;left:10px;right:10px;top:calc(10px + env(safe-area-inset-top));pointer-events:auto;padding:12px 14px;border-radius:12px;' +
        'font:600 14px -apple-system,system-ui,sans-serif;color:#fff;box-shadow:0 8px 30px rgba(0,0,0,.4);display:flex;gap:10px;align-items:center;';
      root.appendChild(b);
    }
    b.style.background = ok ? '#14532d' : '#7c2d12';
    b.innerHTML = `<span style="flex:1">${esc(msg)}</span><button style="border:0;background:rgba(255,255,255,.2);color:#fff;border-radius:8px;padding:6px 10px;font:inherit">OK</button>`;
    b.querySelector('button').onclick = () => b.remove();
  }

  // ---------- start ----------
  open();
  if (d.module) loadTopics();
})();
