/* PrepBank UI — vanilla JS, hash-routed single page app. */
(function () {
  'use strict';
  const cfg = window.PREPBANK_CONFIG || {};
  const API = window.PB_API;
  const PARSE = window.PB.parseQuestions;
  const APP = cfg.APP_NAME || 'PrepBank';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = { user: null, profile: null, courses: [], stats: {}, settings: {}, paper: null, returnTo: null };
  const TYPES = { quiz: 'Quiz', assignment: 'Assignment', gdb: 'GDB', midterm: 'Midterm paper', final: 'Final paper', notes: 'Notes' };
  const TERMS = { mid: 'Midterm', final: 'Final term', both: 'Both terms' };
  const L = 'ABCDEF';

  // ---------- helpers ----------
  function toast(msg, ms = 2800) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), ms); }
  function modal(html) { const m = $('#modal'); m.innerHTML = `<div class="box">${html}</div>`; m.classList.add('show'); m.onclick = e => { if (e.target === m) closeModal(); }; return m; }
  function closeModal() { const m = $('#modal'); m.classList.remove('show'); m.innerHTML = ''; }
  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
  function timeAgo(ts) { const d = (Date.now() - new Date(ts).getTime()) / 1000; if (d < 60) return 'just now'; if (d < 3600) return Math.floor(d / 60) + 'm ago'; if (d < 86400) return Math.floor(d / 3600) + 'h ago'; return Math.floor(d / 86400) + 'd ago'; }
  function isPremium() { return !!(S.profile && S.profile.premium_until && new Date(S.profile.premium_until) > new Date()); }
  function isAdmin() { return !!(S.profile && S.profile.is_admin); }
  function courseName(code) { const c = S.courses.find(c => c.code === code); return c ? c.name : ''; }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function requireAuth() { if (S.user) return true; S.returnTo = location.hash || '#home'; go('#auth'); return false; }
  function fmtErr(e) { return (e && (e.message || e.error_description)) || String(e); }
  function confirmModal(msg, onYes) {
    modal(`<p>${esc(msg)}</p><div class="row"><button class="btn sec" id="cNo">Cancel</button><button class="btn danger" id="cYes">Yes</button></div>`);
    $('#cNo').onclick = closeModal;
    $('#cYes').onclick = async () => { try { await onYes(); } catch (e) { toast(fmtErr(e)); } closeModal(); };
  }
  function courseDatalist() { return `<datalist id="courseList">${S.courses.map(c => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('')}</datalist>`; }
  function courseCard(code, s) { return `<a class="course" href="#course/${esc(code)}"><b>${esc(code)}</b><span>${esc(courseName(code) || 'Course')}</span><span>${s ? `${s.items} uploads · ${s.mcqs || 0} MCQs` : 'No uploads yet'}</span></a>`; }
  function bindCourseSearch(inSel, outSel, showAll) {
    const inp = $(inSel), out = $(outSel); if (!inp || !out) return;
    const run = () => {
      const q = inp.value.trim().toLowerCase(); let list = S.courses;
      if (q) list = list.filter(c => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
      else if (!showAll) { out.innerHTML = ''; return; }
      out.innerHTML = list.slice(0, showAll ? 400 : 12).map(c => courseCard(c.code, S.stats[c.code])).join('') || `<div class="card" style="grid-column:1/-1">No course found. <a href="#upload">Upload</a> with a new code to add it.</div>`;
    };
    inp.addEventListener('input', run); run();
  }
  function itemRow(i) {
    return `<div class="item" data-id="${esc(i.id)}"><div style="flex:1;min-width:0"><div><span class="badge ${esc(i.type)}">${esc(TYPES[i.type] || i.type)}</span> <span class="badge" style="background:#f3f4f6;color:#374151">${esc(TERMS[i.term] || '')}</span>${i.status && i.status !== 'approved' ? ` <span class="badge" style="background:#fef3c7;color:#92400e">${esc(i.status)}</span>` : ''}</div><div style="font-weight:600;margin-top:4px">${esc(i.title)}</div><div class="small muted">${i.mcq_count || 0} MCQs${(i.q_count || 0) > (i.mcq_count || 0) ? ` · ${i.q_count - i.mcq_count} subjective` : ''} · ${timeAgo(i.created_at)}${i.file_path ? ' · 📎 file' : ''}</div></div><div class="small muted">▲ ${i.votes || 0}</div></div>`;
  }
  function mcqHtml(q, i, showAns) {
    return `<div class="q"><div class="qt">${i + 1}. ${esc(q.q)}</div>${(q.options || []).map((o, j) => `<div class="opt ${showAns && q.answer === j ? 'right' : ''}"><span class="k">${L[j]}</span><span>${esc(o)}</span></div>`).join('')}${showAns && q.answer < 0 ? `<div class="small muted" style="margin-top:6px">Answer not marked by the uploader.</div>` : ''}${showAns && q.ref ? `<div class="small muted" style="margin-top:6px">Ref: ${esc(q.ref)}</div>` : ''}</div>`;
  }

  // ---------- views ----------
  const V = {};

  V.home = async () => {
    const vals = Object.values(S.stats);
    const totalItems = vals.reduce((a, s) => a + (s.items || 0), 0), totalMcq = vals.reduce((a, s) => a + (s.mcqs || 0), 0);
    const top = Object.entries(S.stats).sort((a, b) => b[1].items - a[1].items).slice(0, 8);
    const ann = S.settings.announcement;
    return {
      html: `
      <section class="hero">
        <h1>Get exam-ready for your VU midterm &amp; final</h1>
        <p>Past quizzes, assignments, GDBs and papers, organised by course code and turned into practice tests in one tap.</p>
        <input id="homeSearch" placeholder="Search a course: CS301, Data Structures, MGT101…" autocomplete="off">
        <div id="homeResults" class="grid" style="margin-top:10px"></div>
        <div class="grid" style="margin-top:14px;grid-template-columns:repeat(3,1fr)">
          <div class="stat"><b>${S.courses.length}</b><span class="small">courses</span></div>
          <div class="stat"><b>${totalItems}</b><span class="small">uploads</span></div>
          <div class="stat"><b>${totalMcq}</b><span class="small">MCQs</span></div>
        </div>
      </section>
      ${ann ? `<div class="card" style="background:#eef2ff;border-color:#c7d2fe">${esc(ann)}</div>` : ''}
      <div class="grid" style="grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px">
        <a class="card center" href="#prepare" style="margin:0"><div style="font-size:24px">📝</div><b>Practice test</b><div class="small muted">Mid or final</div></a>
        <a class="card center" href="#upload" style="margin:0"><div style="font-size:24px">⬆️</div><b>Upload</b><div class="small muted">Earn points</div></a>
        <a class="card center" href="#bank" style="margin:0"><div style="font-size:24px">📚</div><b>Browse bank</b><div class="small muted">All courses</div></a>
      </div>
      ${top.length ? `<h3>Popular courses</h3><div class="grid" style="margin-bottom:12px">${top.map(([code, s]) => courseCard(code, s)).join('')}</div>` : `<div class="card center"><b>The bank is empty.</b><div class="muted small">Be the first: upload a quiz or past paper and earn 10 points.</div><br><a class="btn" href="#upload">Upload now</a></div>`}
      <div class="card"><h3>How it works</h3><ol style="margin:0;padding-left:18px"><li><b>Upload</b> your solved quizzes, assignments, GDBs or past papers (paste text, PDF or DOCX).</li><li><b>MCQs are extracted</b> automatically and added to the course bank.</li><li><b>Generate</b> a midterm or final practice paper, take it with a timer, and see your score.</li></ol></div>`,
      after() { bindCourseSearch('#homeSearch', '#homeResults', false); }
    };
  };

  V.bank = async () => ({
    html: `<h2>Course bank</h2><input id="bankSearch" placeholder="Search course code or name…" autocomplete="off"><div id="bankResults" class="grid" style="margin-top:12px"></div>`,
    after() { bindCourseSearch('#bankSearch', '#bankResults', true); }
  });

  V.course = async (code) => {
    code = (code || '').toUpperCase();
    let items = []; try { items = await API.items({ course: code }); } catch (e) { toast(fmtErr(e)); }
    const s = S.stats[code] || { items: 0, mcqs: 0 };
    const types = ['all', ...Object.keys(TYPES)];
    return {
      html: `<div class="row" style="justify-content:space-between"><div style="flex:1"><h2 style="margin:0">${esc(code)}</h2><div class="muted">${esc(courseName(code))}</div></div><a class="btn" style="flex:0" href="#prepare/${esc(code)}">Practice test</a></div>
      <div class="small muted" style="margin:6px 0 12px">${s.items} uploads · ${s.mcqs || 0} MCQs</div>
      <div class="tabs" id="typeTabs">${types.map(t => `<button data-t="${t}" class="${t === 'all' ? 'active' : ''}">${t === 'all' ? 'All' : TYPES[t]}</button>`).join('')}</div>
      <div class="card list" id="itemList"></div>
      <div class="center"><a class="btn sec" href="#upload/${esc(code)}">Upload for ${esc(code)}</a></div>`,
      after() {
        const list = $('#itemList'); let t = 'all';
        const draw = () => {
          const rows = items.filter(i => t === 'all' || i.type === t);
          list.innerHTML = rows.length ? rows.map(itemRow).join('') : `<div class="muted center">Nothing here yet. <a href="#upload/${esc(code)}">Upload</a> the first ${t === 'all' ? 'item' : TYPES[t].toLowerCase()}.</div>`;
          $$('.item', list).forEach(el => el.onclick = () => go('#item/' + el.dataset.id));
        };
        $$('#typeTabs button').forEach(b => b.onclick = () => { t = b.dataset.t; $$('#typeTabs button').forEach(x => x.classList.toggle('active', x === b)); draw(); });
        draw();
      }
    };
  };

  V.item = async (id) => {
    let it = null; try { it = await API.item(id); } catch (e) {}
    if (!it) return { html: `<div class="card">Item not found.</div>` };
    const qs = it.questions || [], mcqs = qs.filter(q => q.options && q.options.length >= 2), subj = qs.filter(q => !q.options || q.options.length < 2);
    const own = S.user && it.uploader === S.user.id;
    return {
      html: `<a href="#course/${esc(it.course_code)}" class="small noprint">← ${esc(it.course_code)}</a>
      <div class="card"><div><span class="badge ${esc(it.type)}">${esc(TYPES[it.type] || it.type)}</span> <span class="badge" style="background:#f3f4f6;color:#374151">${esc(TERMS[it.term] || '')}</span> ${it.status !== 'approved' ? `<span class="badge" style="background:#fef3c7;color:#92400e">${esc(it.status)}</span>` : ''}</div>
        <h2 style="margin:8px 0 4px">${esc(it.title)}</h2><div class="small muted">${esc(it.course_code)} ${esc(courseName(it.course_code))} · ${timeAgo(it.created_at)} · ${mcqs.length} MCQs · ${subj.length} subjective</div>
        <div class="row noprint" style="margin-top:12px">
          <button class="btn sec sm" id="voteBtn">▲ Upvote (${it.votes || 0})</button>
          ${it.file_path && API.mode === 'live' ? `<a class="btn sec sm" target="_blank" rel="noopener" href="${esc(API.fileUrl(it.file_path))}">📎 Open file</a>` : ''}
          <button class="btn sec sm" id="showAns">Show answers</button>
          <button class="btn sec sm" id="printBtn">Print</button>
          <button class="btn ghost sm" id="reportBtn">Report</button>
          ${(own || isAdmin()) ? `<button class="btn danger sm" id="delBtn">Delete</button>` : ''}
        </div></div>
      <div id="qs">${mcqs.map((q, i) => mcqHtml(q, i, false)).join('')}</div>
      ${subj.length ? `<div class="card"><h3>Subjective questions</h3><ol style="margin:0;padding-left:18px">${subj.map(q => `<li style="margin-bottom:6px">${esc(q.q)}${q.marks ? ` <span class="small muted">(${esc(q.marks)} marks)</span>` : ''}</li>`).join('')}</ol></div>` : ''}
      ${it.body ? `<div class="card"><h3>Original text</h3><pre class="body">${esc(it.body)}</pre></div>` : ''}`,
      after() {
        let shown = false;
        $('#showAns').onclick = () => { shown = !shown; $('#qs').innerHTML = mcqs.map((q, i) => mcqHtml(q, i, shown)).join(''); $('#showAns').textContent = shown ? 'Hide answers' : 'Show answers'; };
        $('#printBtn').onclick = () => window.print();
        $('#voteBtn').onclick = async () => { if (!requireAuth()) return; try { const d = await API.vote(it.id); it.votes = (it.votes || 0) + d; $('#voteBtn').textContent = `▲ Upvote (${it.votes})`; toast(d > 0 ? 'Upvoted' : 'Vote removed'); } catch (e) { toast(fmtErr(e)); } };
        $('#reportBtn').onclick = () => {
          if (!requireAuth()) return;
          modal(`<h3>Report this item</h3><select id="rReason"><option>Wrong answers</option><option>Duplicate</option><option>Wrong course</option><option>Spam or inappropriate</option><option>Copyright / not allowed to share</option></select><br><br><button class="btn block" id="rSend">Send report</button>`);
          $('#rSend').onclick = async () => { try { await API.report(it.id, $('#rReason').value); closeModal(); toast('Reported. Thank you!'); } catch (e) { toast(fmtErr(e)); } };
        };
        const del = $('#delBtn'); if (del) del.onclick = () => confirmModal('Delete this upload?', async () => { await API.deleteItem(it.id); toast('Deleted'); await refreshStats(); go('#course/' + it.course_code); });
      }
    };
  };

  V.prepare = async (code) => {
    const prem = isPremium();
    return {
      html: `<h2>Practice test</h2>
      <div class="card">
        <label>Course</label><input id="pCourse" list="courseList" placeholder="e.g. CS301" value="${esc((code || '').toUpperCase())}" autocomplete="off">${courseDatalist()}
        <div class="row"><div><label>Term</label><select id="pTerm"><option value="mid">Midterm</option><option value="final">Final term</option></select></div><div><label>MCQs</label><select id="pCount"><option>10</option><option selected>20</option><option>30</option><option>40</option></select></div><div><label>Mode</label><select id="pMode"><option value="practice">Practice (instant feedback)</option><option value="exam">Exam (timed)</option></select></div></div>
        <label style="display:flex;align-items:center;gap:8px;margin-top:12px;color:var(--text);font-weight:500"><input type="checkbox" id="pMid"> Mix in midterm-syllabus questions for the final paper (VU finals carry ~20%)</label>
        <div id="poolInfo" class="small muted" style="margin-top:8px"></div>
        <br><button class="btn block" id="pGo">Generate paper</button>
        <div class="small muted center" style="margin-top:8px">${prem ? '⭐ Premium: unlimited papers' : `Free plan: ${esc(S.settings.free_daily_papers || '1')} paper per day · <a href="#premium">Go premium</a> for unlimited`}</div>
      </div>
      <div class="card"><h3>🤖 AI predicted paper <span class="badge">beta</span></h3><p class="small muted" style="margin:0 0 10px">Writes 10 fresh MCQs in the style of this course's bank using your own free Google Gemini key (set it in <a href="#settings">Settings</a>). Costs you nothing.</p><button class="btn sec block" id="pAI">Generate 10 AI questions</button></div>
      ${await recentRunsHtml()}`,
      after() {
        const info = $('#poolInfo'); let pool = null, poolKey = '';
        const loadPool = async () => {
          const c = $('#pCourse').value.trim().toUpperCase(); if (!c) return;
          const key = c + '|' + $('#pTerm').value + '|' + $('#pMid').checked; if (key === poolKey && pool) return; poolKey = key;
          info.textContent = 'Checking the bank…';
          try { pool = await loadQuestions(c, $('#pTerm').value, $('#pMid').checked); info.innerHTML = `${pool.mcqs.length} MCQs and ${pool.subj.length} subjective questions available for ${esc(c)} (${esc(TERMS[$('#pTerm').value])}).` + (pool.mcqs.length ? '' : ` <a href="#upload/${esc(c)}">Upload</a> to grow the bank.`); }
          catch (e) { info.textContent = fmtErr(e); }
        };
        ['change', 'blur'].forEach(ev => $('#pCourse').addEventListener(ev, loadPool)); $('#pTerm').onchange = loadPool; $('#pMid').onchange = loadPool;
        if ($('#pCourse').value) loadPool();
        $('#pGo').onclick = async () => {
          if (!requireAuth()) return;
          const c = $('#pCourse').value.trim().toUpperCase(); if (!c) return toast('Pick a course');
          await loadPool(); if (!pool || !pool.mcqs.length) return toast('No MCQs in the bank for this course yet');
          const term = $('#pTerm').value; let runId = null;
          try { runId = await API.startPaper(c, term); } catch (e) { if (e.code === 'limit') return upsell(); if (e.code === 'auth') return requireAuth(); return toast(fmtErr(e)); }
          S.paper = buildPaper(pool, { course: c, term, count: +$('#pCount').value, mode: $('#pMode').value, runId });
          go('#paper');
        };
        $('#pAI').onclick = async () => {
          if (!requireAuth()) return;
          const c = $('#pCourse').value.trim().toUpperCase(); if (!c) return toast('Pick a course');
          if (!getAIKey()) { toast('Add your free Gemini key first'); return go('#settings'); }
          await loadPool(); const btn = $('#pAI'); btn.disabled = true; btn.textContent = 'Generating…';
          try {
            const qs = await aiGenerate(c, pool ? pool.mcqs.slice(0, 25) : []); if (!qs.length) throw new Error('The AI returned no questions');
            const term = $('#pTerm').value; let runId = null;
            try { runId = await API.startPaper(c, term); } catch (e) { if (e.code === 'limit') { upsell(); throw e; } }
            S.paper = { course: c, term, mode: $('#pMode').value, runId, mcqs: qs, subj: [], answers: {}, started: Date.now(), seconds: $('#pMode').value === 'exam' ? qs.length * 60 : 0, ai: true };
            go('#paper');
          } catch (e) { if (e.code !== 'limit') toast('AI error: ' + fmtErr(e)); }
          btn.disabled = false; btn.textContent = 'Generate 10 AI questions';
        };
      }
    };
  };

  async function loadQuestions(course, term, includeMid) {
    const terms = term === 'mid' ? ['mid', 'both'] : (includeMid ? ['final', 'both', 'mid'] : ['final', 'both']);
    const items = await API.questions(course, terms);
    const seen = new Set(), mcqs = [], subj = [];
    for (const it of items) for (const q of (it.questions || [])) {
      const k = norm(q.q); if (!k || seen.has(k)) continue; seen.add(k);
      const o = { ...q, itemId: it.id, itemType: it.type, itemTerm: it.term };
      if (q.options && q.options.length >= 2) mcqs.push(o); else subj.push(o);
    }
    return { mcqs, subj };
  }
  function buildPaper(pool, { course, term, count, mode, runId }) {
    let mcqs = shuffle([...pool.mcqs]);
    if (term === 'final') {
      const fin = mcqs.filter(q => q.itemTerm !== 'mid'), mid = mcqs.filter(q => q.itemTerm === 'mid');
      const nMid = Math.min(mid.length, Math.round(count * 0.2));
      mcqs = [...fin.slice(0, count - nMid), ...mid.slice(0, nMid)];
      if (mcqs.length < count) mcqs = mcqs.concat(fin.slice(count - nMid, count - nMid + (count - mcqs.length)));
      shuffle(mcqs);
    }
    mcqs = mcqs.slice(0, count).map(q => { const idx = shuffle(q.options.map((_, i) => i)); return { q: q.q, options: idx.map(i => q.options[i]), answer: q.answer >= 0 ? idx.indexOf(q.answer) : -1, ref: q.ref, itemId: q.itemId }; });
    const subj = shuffle([...pool.subj]).slice(0, Math.min(5, pool.subj.length));
    return { course, term, mode, runId, mcqs, subj, answers: {}, started: Date.now(), seconds: mode === 'exam' ? mcqs.length * 60 : 0 };
  }
  function upsell() {
    modal(`<h3>Daily limit reached</h3><p>Free accounts get ${esc(S.settings.free_daily_papers || '1')} practice paper per day. Premium students get unlimited papers plus download and print.</p><a class="btn gold block" href="#premium" id="uGo">See premium plans</a><br><br><button class="btn sec block" id="uClose">Maybe later</button>`);
    $('#uGo').onclick = closeModal; $('#uClose').onclick = closeModal;
  }
  async function recentRunsHtml() {
    if (!S.user) return '';
    try {
      const runs = await API.myRuns(); if (!runs.length) return '';
      return `<div class="card"><h3>Your recent papers</h3><table>${runs.slice(0, 8).map(r => `<tr><td><b>${esc(r.course_code)}</b> <span class="small muted">${esc(TERMS[r.term] || '')}</span></td><td>${r.total ? `${r.score}/${r.total} (${Math.round(100 * r.score / r.total)}%)` : '<span class="muted">not finished</span>'}</td><td class="small muted">${timeAgo(r.created_at)}</td></tr>`).join('')}</table></div>`;
    } catch (e) { return ''; }
  }

  V.paper = async () => {
    const P = S.paper; if (!P) { go('#prepare'); return { html: '' }; }
    return {
      html: `<div class="row noprint" style="justify-content:space-between"><div style="flex:1"><h2 style="margin:0">${esc(P.course)} · ${esc(TERMS[P.term])}${P.ai ? ' · 🤖 AI' : ''}</h2><div class="small muted">${P.mcqs.length} MCQs${P.subj.length ? ` + ${P.subj.length} subjective` : ''} · ${P.mode === 'exam' ? 'Exam mode' : 'Practice mode'}</div></div>${P.mode === 'exam' && !P.done ? `<div class="timer" id="timer" style="flex:0;font-size:20px"></div>` : ''}</div>
      <div class="progress noprint" style="margin:10px 0"><i id="prog" style="width:0"></i></div>
      <div class="center" id="printHead"><h2>${esc(APP)} — ${esc(P.course)} ${esc(TERMS[P.term])} practice paper</h2></div>
      <div id="paperQs"></div>
      ${P.subj.length ? `<div class="card"><h3>Subjective section</h3><ol style="margin:0;padding-left:18px">${P.subj.map(q => `<li style="margin-bottom:8px">${esc(q.q)}${q.marks ? ` <span class="small muted">(${esc(q.marks)} marks)</span>` : ''}</li>`).join('')}</ol></div>` : ''}
      <div class="card noprint row" id="paperActions"></div>`,
      after() { drawPaper(); }
    };
  };
  function drawPaper() {
    const P = S.paper, box = $('#paperQs'); if (!P || !box) return;
    const done = P.done;
    box.innerHTML = P.mcqs.map((q, i) => {
      const a = P.answers[i], revealed = done || (P.mode === 'practice' && a !== undefined);
      return `<div class="q" data-i="${i}"><div class="qt">${i + 1}. ${esc(q.q)}</div>${q.options.map((o, j) => { let cls = ''; if (revealed) { if (q.answer === j) cls = 'right'; else if (a === j) cls = 'wrong'; } else if (a === j) cls = 'sel'; return `<div class="opt ${cls}" data-j="${j}"><span class="k">${L[j]}</span><span>${esc(o)}</span></div>`; }).join('')}${revealed && q.answer < 0 ? `<div class="small muted" style="margin-top:6px">No answer key for this question yet, so it is not scored.</div>` : ''}${revealed && q.ref ? `<div class="small muted" style="margin-top:6px">Ref: ${esc(q.ref)}</div>` : ''}${revealed && getAIKey() ? `<button class="btn ghost sm explain noprint" data-i="${i}" style="margin-top:6px">Explain with AI</button>` : ''}</div>`;
    }).join('');
    $('#prog').style.width = (100 * Object.keys(P.answers).length / Math.max(1, P.mcqs.length)) + '%';
    if (!done) $$('.opt', box).forEach(el => el.onclick = () => { const i = +el.closest('.q').dataset.i; if (P.answers[i] !== undefined && P.mode === 'practice') return; P.answers[i] = +el.dataset.j; drawPaper(); });
    $$('.explain', box).forEach(b => b.onclick = () => explainQ(P.mcqs[+b.dataset.i]));
    const act = $('#paperActions');
    if (!done) {
      act.innerHTML = `<button class="btn" id="submitPaper" style="flex:2">${P.mode === 'exam' ? 'Submit paper' : 'Finish & see score'}</button><button class="btn sec" id="quitPaper">Quit</button>`;
      $('#submitPaper').onclick = finishPaper;
      $('#quitPaper').onclick = () => confirmModal('Quit this paper? Progress will be lost.', () => { stopTimer(); S.paper = null; go('#prepare'); });
      if (P.mode === 'exam') startTimer();
    } else {
      const sc = scorePaper(P);
      act.innerHTML = `<div style="flex:1 1 100%" class="center"><div style="font-size:34px;font-weight:800">${sc.score}/${sc.total}</div><div class="muted">${sc.total ? Math.round(sc.pct) : 0}%${sc.unscored ? ` · ${sc.unscored} unscored` : ''} · ${sc.pct >= 50 ? '🎉 Pass' : 'Keep practising'}</div></div>
        <button class="btn sec" id="dlPaper">⬇ Download (.txt)</button><button class="btn sec" id="prPaper">🖨 Print</button><a class="btn" href="#prepare/${esc(P.course)}">New paper</a>`;
      $('#dlPaper').onclick = () => { if (!isPremium() && !isAdmin()) return upsell(); downloadPaper(P); };
      $('#prPaper').onclick = () => { if (!isPremium() && !isAdmin()) return upsell(); window.print(); };
    }
  }
  function scorePaper(P) { let score = 0, total = 0, unscored = 0; P.mcqs.forEach((q, i) => { if (q.answer < 0) { unscored++; return; } total++; if (P.answers[i] === q.answer) score++; }); return { score, total, unscored, pct: total ? 100 * score / total : 0 }; }
  let timerH = null;
  function startTimer() {
    stopTimer(); const P = S.paper; const end = P.started + P.seconds * 1000;
    const tick = () => { const left = Math.max(0, Math.round((end - Date.now()) / 1000)); const t = $('#timer'); if (t) t.textContent = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`; if (left <= 0) { stopTimer(); toast('Time is up!'); finishPaper(); } };
    tick(); timerH = setInterval(tick, 1000);
  }
  function stopTimer() { if (timerH) clearInterval(timerH); timerH = null; }
  async function finishPaper() {
    const P = S.paper; if (!P || P.done) return; stopTimer(); P.done = true;
    const sc = scorePaper(P); try { if (P.runId) await API.finishPaper(P.runId, sc.score, sc.total); } catch (e) {}
    drawPaper(); const act = $('#paperActions'); if (act) act.scrollIntoView({ behavior: 'smooth' });
  }
  function paperText(P) {
    let s = `${APP} — ${P.course} ${TERMS[P.term]} practice paper\nGenerated ${new Date(P.started).toLocaleString()}\n\n`;
    P.mcqs.forEach((q, i) => { s += `${i + 1}. ${q.q}\n`; q.options.forEach((o, j) => s += `   ${L[j]}) ${o}\n`); s += '\n'; });
    if (P.subj.length) { s += 'Subjective questions\n'; P.subj.forEach((q, i) => s += `${i + 1}. ${q.q}\n`); s += '\n'; }
    s += 'Answer key\n'; P.mcqs.forEach((q, i) => s += `${i + 1}. ${q.answer >= 0 ? L[q.answer] : '-'}\n`);
    return s;
  }
  function downloadPaper(P) {
    const blob = new Blob([paperText(P)], { type: 'text/plain' }); const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${P.course}_${P.term}_practice.txt`; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  V.upload = async (code) => ({
    html: `<h2>Upload &amp; earn points</h2>
    <div class="card">
      <label>Course code</label><input id="uCourse" list="courseList" placeholder="e.g. CS301" value="${esc((code || '').toUpperCase())}" autocomplete="off">${courseDatalist()}
      <div id="newCourse" style="display:none"><label>New course name</label><input id="uCourseName" placeholder="e.g. Data Structures"></div>
      <div class="row"><div><label>Type</label><select id="uType">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div><div><label>Syllabus</label><select id="uTerm"><option value="mid">Midterm (lectures 1–22)</option><option value="final">Final term (lectures 23–45)</option><option value="both">Both / full course</option></select></div></div>
      <label>Title</label><input id="uTitle" placeholder="e.g. Quiz 1 Fall 2026 (solved)">
      <label>Content: paste text</label><textarea id="uText" placeholder="Paste quiz or paper text here. MCQs with ►, A) B) C) D) or 1) 2) options and 'Answer: B' lines are detected automatically."></textarea>
      <label>…or choose a file (PDF, DOCX, TXT, image)</label><input type="file" id="uFile" accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp">
      <div id="uFileInfo" class="small muted"></div>
      <br><button class="btn sec block" id="uParse">Detect questions</button>
      <p class="small muted" style="margin:10px 0 0">Upload only your own solved work or material you are allowed to share. Each upload earns <b>10 points</b>.</p>
    </div>
    <div id="uPreview"></div>`,
    after() {
      const cInp = $('#uCourse');
      const chk = () => { const v = cInp.value.trim().toUpperCase(); $('#newCourse').style.display = (v && !S.courses.some(c => c.code === v)) ? 'block' : 'none'; };
      cInp.addEventListener('input', chk); chk();
      let file = null;
      $('#uFile').onchange = async e => {
        file = e.target.files[0]; if (!file) return; const info = $('#uFileInfo'); info.textContent = 'Reading ' + file.name + '…';
        try {
          const text = await extractText(file);
          info.textContent = text ? `Extracted ${text.length} characters from ${file.name}. The file will be attached too.` : `${file.name} will be attached. Images cannot be read automatically yet, so please paste the text as well.`;
          if (text && !$('#uText').value.trim()) $('#uText').value = text;
        } catch (err) { info.textContent = 'Could not read the file: ' + fmtErr(err); }
      };
      $('#uParse').onclick = () => { const text = $('#uText').value.trim(); if (!text && !file) return toast('Paste text or choose a file'); showPreview(PARSE(text), { file }); };
    }
  });
  function showPreview(parsed, ctx) {
    const box = $('#uPreview');
    const qs = [...parsed.mcqs.map(q => ({ ...q })), ...parsed.subjective.map(q => ({ q: q.q, options: [], answer: -1, marks: q.marks }))];
    const draw = () => {
      const nM = qs.filter(q => q.options.length >= 2).length;
      box.innerHTML = `<div class="card"><h3>Detected ${nM} MCQs and ${qs.length - nM} subjective questions</h3><p class="small muted">Tap the correct option of each MCQ to mark it (tap again to unmark). Remove anything wrong with ✕. MCQs without a marked answer are saved but not scored.</p>
        ${qs.map((q, i) => `<div class="q" data-i="${i}"><div class="row" style="justify-content:space-between;align-items:flex-start"><div class="qt" style="flex:1">${i + 1}. ${esc(q.q)}</div><button class="btn ghost sm rm" style="flex:0;min-width:0">✕</button></div>${q.options.map((o, j) => `<div class="opt ${q.answer === j ? 'right' : ''}" data-j="${j}"><span class="k">${L[j]}</span><span>${esc(o)}</span></div>`).join('')}${!q.options.length ? `<div class="small muted">Subjective${q.marks ? ` · ${esc(q.marks)} marks` : ''}</div>` : ''}</div>`).join('')}
        ${!qs.length ? `<div class="muted">No questions detected. You can still upload the raw text or file so others can read it.</div>` : ''}
        <br><button class="btn block" id="uSubmit">Upload${qs.length ? ` ${qs.length} questions` : ''} &amp; earn 10 points</button></div>`;
      $$('.q .opt', box).forEach(el => el.onclick = () => { const i = +el.closest('.q').dataset.i; qs[i].answer = qs[i].answer === +el.dataset.j ? -1 : +el.dataset.j; draw(); });
      $$('.rm', box).forEach(b => b.onclick = () => { qs.splice(+b.closest('.q').dataset.i, 1); draw(); });
      $('#uSubmit').onclick = async () => {
        if (!requireAuth()) return;
        const code = $('#uCourse').value.trim().toUpperCase(), title = $('#uTitle').value.trim();
        if (!/^[A-Z]{2,5}\d{3}[A-Z]?$/.test(code)) return toast('Enter a valid course code like CS301');
        if (!title) return toast('Give the upload a title');
        const btn = $('#uSubmit'); btn.disabled = true; btn.textContent = 'Uploading…';
        try {
          if (!S.courses.some(c => c.code === code)) { const nm = $('#uCourseName').value.trim() || code; await API.addCourse(code, nm); S.courses.push({ code, name: nm, category: 'OTHER' }); }
          const item = await API.createItem({
            course_code: code, type: $('#uType').value, term: $('#uTerm').value, title,
            body: $('#uText').value.trim().slice(0, 60000) || null,
            questions: qs.map(q => ({ q: q.q, options: q.options, answer: q.answer, ref: q.ref || null, marks: q.marks || null }))
          }, ctx.file);
          toast(item.status === 'pending' ? 'Uploaded! It will appear after review. +10 points' : 'Uploaded! +10 points 🎉');
          await refreshStats(); S.profile = await API.profile().catch(() => S.profile); renderHeader(); go('#item/' + item.id);
        } catch (e) { toast('Upload failed: ' + fmtErr(e)); btn.disabled = false; btn.textContent = 'Upload'; }
      };
    };
    draw(); box.scrollIntoView({ behavior: 'smooth' });
  }
  function loadScript(src) { return new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Failed to load ' + src)); document.head.appendChild(s); }); }
  async function extractText(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.txt')) return await file.text();
    if (name.endsWith('.pdf')) {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
      const pdfjs = window.pdfjsLib; pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise; let out = '';
      for (let p = 1; p <= Math.min(doc.numPages, 80); p++) {
        const tc = await (await doc.getPage(p)).getTextContent(); let last = null, line = '';
        for (const it of tc.items) { if (last && Math.abs(it.transform[5] - last.transform[5]) > 2) { out += line.trim() + '\n'; line = ''; } line += it.str + (it.hasEOL ? '\n' : ' '); last = it; }
        out += line.trim() + '\n\n';
      }
      return out.trim();
    }
    if (name.endsWith('.docx')) {
      await loadScript('https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js');
      return (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value.trim();
    }
    return '';
  }

  V.premium = async () => {
    const st = S.settings, pm = st.price_month || '199', ps = st.price_semester || '499', prem = isPremium();
    let reqs = []; if (S.user) { try { reqs = await API.myPremiumRequests(); } catch (e) {} }
    const pending = reqs.find(r => r.status === 'pending');
    const pay = st.jazzcash || st.easypaisa || st.bank;
    return {
      html: `<h2>Premium</h2>
      ${prem ? `<div class="card" style="background:#fffbeb;border-color:#fde68a">⭐ You are premium until <b>${new Date(S.profile.premium_until).toLocaleDateString()}</b>. Thank you!</div>` : ''}
      <div class="grid" style="grid-template-columns:1fr 1fr">
        <div class="plan"><div class="muted small">Monthly</div><div class="price">Rs ${esc(pm)}</div><div class="small muted">per month</div></div>
        <div class="plan best"><div class="muted small">Semester ⭐ best value</div><div class="price">Rs ${esc(ps)}</div><div class="small muted">6 months · covers mid + final</div></div>
      </div>
      <div class="card" style="margin-top:12px"><h3>What you get</h3><ul style="margin:0;padding-left:18px"><li>Unlimited practice papers (free: ${esc(st.free_daily_papers || '1')} per day)</li><li>Download and print generated papers</li><li>Priority help on WhatsApp</li><li>You keep the bank growing for every VU student</li></ul></div>
      <div class="card"><h3>How to pay</h3>
        ${pay ? `<p class="small">Send the amount to one of these accounts, then submit the transaction ID below. Activation usually takes a few hours.</p><table>${st.jazzcash ? `<tr><td><b>JazzCash</b></td><td>${esc(st.jazzcash)}</td></tr>` : ''}${st.easypaisa ? `<tr><td><b>EasyPaisa</b></td><td>${esc(st.easypaisa)}</td></tr>` : ''}${st.bank ? `<tr><td><b>Bank</b></td><td>${esc(st.bank)}</td></tr>` : ''}</table>` : `<p class="muted small">Payment details have not been added by the admin yet.</p>`}
        ${st.whatsapp ? `<p class="small">Questions? WhatsApp <b>${esc(st.whatsapp)}</b> · <a href="https://wa.me/${esc(String(st.whatsapp).replace(/\D/g, ''))}" target="_blank" rel="noopener">open chat</a></p>` : ''}
      </div>
      ${pending ? `<div class="card" style="background:#eff6ff;border-color:#bfdbfe">⏳ Your request (${esc(pending.plan)}, Rs ${esc(pending.amount)}, TxID ${esc(pending.txid)}) is pending approval.</div>` : `<div class="card"><h3>Submit your payment</h3>
        <label>Plan</label><select id="prPlan"><option value="month">Monthly — Rs ${esc(pm)}</option><option value="semester" selected>Semester — Rs ${esc(ps)}</option></select>
        <label>Your VU ID</label><input id="prVuid" placeholder="e.g. BC240400001" value="${esc(S.profile && S.profile.vuid || '')}">
        <div class="row"><div><label>Paid via</label><select id="prMethod"><option>JazzCash</option><option>EasyPaisa</option><option>Bank transfer</option></select></div><div><label>Transaction ID</label><input id="prTx" placeholder="TID / reference"></div></div>
        <br><button class="btn gold block" id="prSend">Submit for activation</button></div>`}
      ${reqs.length ? `<div class="card"><h3>Your requests</h3><table>${reqs.map(r => `<tr><td>${esc(r.plan)}</td><td>Rs ${esc(r.amount)}</td><td>${esc(r.txid)}</td><td><span class="badge">${esc(r.status)}</span></td><td class="small muted">${timeAgo(r.created_at)}</td></tr>`).join('')}</table></div>` : ''}`,
      after() {
        const b = $('#prSend'); if (!b) return;
        b.onclick = async () => {
          if (!requireAuth()) return;
          const plan = $('#prPlan').value, vuid = $('#prVuid').value.trim().toUpperCase(), method = $('#prMethod').value, txid = $('#prTx').value.trim();
          if (!vuid || !txid) return toast('VU ID and transaction ID are required');
          b.disabled = true;
          try { await API.requestPremium({ plan, vuid, method, txid, amount: +(plan === 'month' ? pm : ps) }); toast('Submitted! We will activate your account soon.'); render(); } catch (e) { toast(fmtErr(e)); b.disabled = false; }
        };
      }
    };
  };

  V.profile = async () => {
    if (!requireAuth()) return { html: '' };
    const p = S.profile || {}; let mine = []; try { mine = await API.myItems(); } catch (e) {}
    return {
      html: `<h2>Profile</h2>
      <div class="card"><div class="row" style="justify-content:space-between"><div style="flex:1"><div style="font-size:20px;font-weight:800">${esc(p.handle || 'Student')}</div><div class="muted small">${esc(S.user.email || '')}</div></div><span class="chip ${isPremium() ? 'premium' : ''}" style="flex:0">${isPremium() ? '⭐ Premium' : 'Free plan'}</span></div>
        <div class="grid" style="grid-template-columns:repeat(3,1fr);margin-top:12px"><div class="card center" style="margin:0"><b style="font-size:22px">${p.points || 0}</b><div class="small muted">points</div></div><div class="card center" style="margin:0"><b style="font-size:22px">${mine.length}</b><div class="small muted">uploads</div></div><div class="card center" style="margin:0"><b style="font-size:16px">${esc(p.vuid || '—')}</b><div class="small muted">VU ID</div></div></div></div>
      <div class="card"><h3>Edit profile</h3><label>Display name</label><input id="pfHandle" value="${esc(p.handle || '')}"><label>VU ID</label><input id="pfVuid" value="${esc(p.vuid || '')}"><label>Program</label><input id="pfProg" value="${esc(p.program || '')}" placeholder="e.g. BSIT, BSCS, BBA">
        <div class="row" style="margin-top:12px"><button class="btn" id="pfSave">Save</button><a class="btn sec" href="#settings">AI settings</a>${isAdmin() ? '<a class="btn sec" href="#admin">Admin</a>' : ''}<button class="btn ghost" id="pfOut">Sign out</button></div></div>
      ${mine.length ? `<div class="card list"><h3>My uploads</h3>${mine.map(itemRow).join('')}</div>` : ''}`,
      after() {
        $$('.item').forEach(el => el.onclick = () => go('#item/' + el.dataset.id));
        $('#pfSave').onclick = async () => { try { S.profile = await API.updateProfile({ handle: $('#pfHandle').value.trim() || 'Student', vuid: $('#pfVuid').value.trim().toUpperCase() || null, program: $('#pfProg').value.trim() || null }); toast('Saved'); renderHeader(); } catch (e) { toast(fmtErr(e)); } };
        $('#pfOut').onclick = async () => { await API.signOut(); S.user = null; S.profile = null; renderHeader(); go('#home'); };
      }
    };
  };

  V.settings = async () => ({
    html: `<h2>Settings</h2><div class="card"><h3>🤖 AI, bring your own key</h3><p class="small muted">AI features (predicted papers, answer explanations) use Google Gemini with <b>your own free API key</b>, so they cost nothing. Get one at <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> and paste it here. The key is stored only in this browser.</p><label>Gemini API key</label><input id="aiKey" type="password" value="${esc(getAIKey())}" placeholder="AIza…"><div class="row" style="margin-top:12px"><button class="btn" id="aiSave">Save</button><button class="btn sec" id="aiClear">Remove</button></div></div>`,
    after() {
      $('#aiSave').onclick = () => { try { localStorage.setItem('pb_gemini_key', $('#aiKey').value.trim()); toast('Saved'); } catch (e) { toast('Storage is blocked in this browser'); } };
      $('#aiClear').onclick = () => { try { localStorage.removeItem('pb_gemini_key'); } catch (e) {} $('#aiKey').value = ''; toast('Removed'); };
    }
  });
  function getAIKey() { try { return localStorage.getItem('pb_gemini_key') || ''; } catch (e) { return ''; } }
  async function gemini(prompt, json) {
    const key = getAIKey(); if (!key) throw new Error('No AI key set');
    const model = cfg.GEMINI_MODEL || 'gemini-2.5-flash';
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: json ? { responseMimeType: 'application/json' } : {} }) });
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const d = await r.json(); return (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts || []).map(p => p.text || '').join('');
  }
  async function aiGenerate(course, sample) {
    const ex = sample.map(q => `Q: ${q.q}\n${q.options.map((o, i) => `${L[i]}) ${o}`).join('\n')}${q.answer >= 0 ? `\nAnswer: ${L[q.answer]}` : ''}`).join('\n\n');
    const prompt = `You write exam practice questions for the Virtual University of Pakistan course ${course} (${courseName(course)}). ${ex ? `Here are example past-paper MCQs from this course, for style and topics:\n\n${ex}\n\n` : ''}Write 10 NEW multiple-choice questions on the same syllabus (do not copy the examples). Each has exactly 4 options and one correct answer. Return ONLY a JSON array: [{"q":"...","options":["...","...","...","..."],"answer":0}] where answer is the 0-based index of the correct option.`;
    const text = await gemini(prompt, true); const m = text.match(/\[[\s\S]*\]/); const arr = JSON.parse(m ? m[0] : text);
    return arr.filter(x => x && x.q && Array.isArray(x.options) && x.options.length >= 2).map(x => ({ q: String(x.q), options: x.options.map(String).slice(0, 6), answer: Number.isInteger(x.answer) ? x.answer : -1, ref: null }));
  }
  async function explainQ(q) {
    modal(`<h3>AI explanation</h3><div id="aiOut" class="muted">Thinking…</div><br><button class="btn sec block" id="aiClose">Close</button>`); $('#aiClose').onclick = closeModal;
    try {
      const text = await gemini(`Explain briefly (max 120 words), for a Virtual University student, the correct answer to this MCQ.\nQuestion: ${q.q}\nOptions:\n${q.options.map((o, i) => `${L[i]}) ${o}`).join('\n')}\n${q.answer >= 0 ? `Marked correct answer: ${L[q.answer]}. If you believe the marked answer is wrong, say so clearly.` : 'The answer is not marked; state the correct option and why.'}`);
      const out = $('#aiOut'); if (out) { out.textContent = text; out.classList.remove('muted'); }
    } catch (e) { const out = $('#aiOut'); if (out) out.textContent = 'AI error: ' + fmtErr(e); }
  }

  V.auth = async () => {
    if (S.user) { go(S.returnTo || '#home'); return { html: '' }; }
    return {
      html: `<div class="card" style="max-width:440px;margin:20px auto"><div class="tabs"><button class="active" data-m="in">Sign in</button><button data-m="up">Create account</button></div><div id="authForm"></div></div>`,
      after() {
        let mode = 'in'; const f = $('#authForm');
        const draw = () => {
          f.innerHTML = mode === 'in'
            ? `<label>Email</label><input id="aEmail" type="email" autocomplete="email"><label>Password</label><input id="aPass" type="password" autocomplete="current-password"><br><button class="btn block" id="aGo">Sign in</button><div class="center small" style="margin-top:10px"><a href="#auth" id="aForgot">Forgot password?</a></div>`
            : `<label>Display name</label><input id="aHandle" placeholder="e.g. Sana"><label>VU ID</label><input id="aVuid" placeholder="e.g. BC240400001"><label>Program</label><input id="aProg" placeholder="e.g. BSIT"><label>Email</label><input id="aEmail" type="email" autocomplete="email"><label>Password (6+ characters)</label><input id="aPass" type="password" autocomplete="new-password"><br><button class="btn block" id="aGo">Create account</button>`;
          $('#aGo').onclick = async () => {
            const email = $('#aEmail').value.trim(), password = $('#aPass').value;
            if (!email || password.length < 6) return toast('Enter your email and a password of 6+ characters');
            const b = $('#aGo'); b.disabled = true;
            try {
              if (mode === 'in') await API.signIn({ email, password });
              else {
                await API.signUp({ email, password, handle: $('#aHandle').value.trim() || 'Student', vuid: $('#aVuid').value.trim().toUpperCase() || null, program: $('#aProg').value.trim() || null });
                if (!(await API.user())) { toast('Check your email for a confirmation link, then sign in.', 7000); mode = 'in'; draw(); return; }
              }
              await loadUser(); toast(mode === 'in' ? 'Welcome back!' : 'Account created 🎉'); const to = S.returnTo || '#home'; S.returnTo = null; go(to);
            } catch (e) { toast(fmtErr(e)); b.disabled = false; }
          };
          const fg = $('#aForgot'); if (fg) fg.onclick = async e => { e.preventDefault(); const email = $('#aEmail').value.trim(); if (!email) return toast('Enter your email first'); try { await API.resetPassword(email); toast('Password reset email sent'); } catch (err) { toast(fmtErr(err)); } };
        };
        $$('.tabs button').forEach(b => b.onclick = () => { mode = b.dataset.m; $$('.tabs button').forEach(x => x.classList.toggle('active', x === b)); draw(); });
        draw();
      }
    };
  };

  V.more = async () => ({
    html: `<h2>More</h2><div class="card list">
      <a class="item" href="#premium"><div style="flex:1"><b>⭐ Premium</b><div class="small muted">Unlimited papers, download and print</div></div>›</a>
      <a class="item" href="#profile"><div style="flex:1"><b>👤 Profile</b><div class="small muted">${S.user ? esc(S.profile && S.profile.handle || 'Me') : 'Sign in or create an account'}</div></div>›</a>
      <a class="item" href="#settings"><div style="flex:1"><b>🤖 AI settings</b><div class="small muted">Bring your own free Gemini key</div></div>›</a>
      ${isAdmin() ? `<a class="item" href="#admin"><div style="flex:1"><b>🛠 Admin</b><div class="small muted">Requests, reports, content, settings</div></div>›</a>` : ''}
    </div>
    <div class="card"><h3>About</h3><p class="small">${esc(APP)} helps Virtual University students prepare for midterm and final exams with quizzes, assignments, GDBs and past papers shared by other students. Upload to earn points, then generate practice papers in one tap.</p><p class="small muted">Independent student project, not affiliated with Virtual University of Pakistan. Please upload only your own work or content you are allowed to share, and use the Report button on any item that should not be here.</p>${S.settings.whatsapp ? `<p class="small">Contact: WhatsApp ${esc(S.settings.whatsapp)}</p>` : ''}</div>`
  });

  V.admin = async () => {
    if (!requireAuth()) return { html: '' };
    if (!isAdmin()) return { html: `<div class="card">Admins only.</div>` };
    return {
      html: `<h2>Admin</h2><div class="tabs" id="adTabs"><button class="active" data-t="requests">Premium requests</button><button data-t="reports">Reports</button><button data-t="content">Content</button><button data-t="settings">Settings</button><button data-t="stats">Stats</button></div><div id="adBody"></div>`,
      after() {
        const body = $('#adBody');
        const show = async t => { body.innerHTML = '<div class="muted">Loading…</div>'; try { body.innerHTML = await adminTab(t); bindAdmin(body); } catch (e) { body.innerHTML = `<div class="card">${esc(fmtErr(e))}</div>`; } };
        $$('#adTabs button').forEach(b => b.onclick = () => { $$('#adTabs button').forEach(x => x.classList.toggle('active', x === b)); show(b.dataset.t); });
        show('requests');
      }
    };
  };
  async function adminTab(t) {
    if (t === 'requests') { const rs = await API.admin.premiumRequests(); return `<div class="card" style="overflow:auto"><table><tr><th>Student</th><th>Plan</th><th>Payment</th><th>Status</th><th></th></tr>${rs.map(r => `<tr><td><b>${esc(r.profiles && r.profiles.handle || '')}</b><div class="small muted">${esc(r.vuid || '')}</div></td><td>${esc(r.plan)}<div class="small muted">Rs ${esc(r.amount)}</div></td><td>${esc(r.method)}<div class="small muted">${esc(r.txid)}</div></td><td><span class="badge">${esc(r.status)}</span><div class="small muted">${timeAgo(r.created_at)}</div></td><td>${r.status === 'pending' ? `<button class="btn ok sm apr" data-id="${esc(r.id)}" data-m="${r.plan === 'month' ? 1 : 6}">Approve</button> <button class="btn danger sm rej" data-id="${esc(r.id)}">Reject</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No requests yet</td></tr>'}</table></div>`; }
    if (t === 'reports') { const rs = await API.admin.reports(); return `<div class="card" style="overflow:auto"><table><tr><th>Item</th><th>Reason</th><th></th></tr>${rs.map(r => `<tr><td><a href="#item/${esc(r.item_id)}">${esc(r.items && r.items.title || r.item_id)}</a><div class="small muted">${esc(r.items && r.items.course_code || '')}</div></td><td>${esc(r.reason)}<div class="small muted">${timeAgo(r.created_at)}</div></td><td><button class="btn danger sm st" data-id="${esc(r.item_id)}" data-s="rejected">Reject item</button> <button class="btn sec sm dismiss" data-id="${esc(r.id)}">Dismiss</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">No reports</td></tr>'}</table></div>`; }
    if (t === 'content') { const its = await API.admin.recentItems(); return `<div class="card" style="overflow:auto"><table><tr><th>Item</th><th>Status</th><th></th></tr>${its.map(i => `<tr><td><a href="#item/${esc(i.id)}">${esc(i.title)}</a><div class="small muted">${esc(i.course_code)} · ${esc(TYPES[i.type] || i.type)} · ${i.mcq_count || 0} MCQs · ${timeAgo(i.created_at)}</div></td><td><span class="badge">${esc(i.status)}</span></td><td>${i.status !== 'approved' ? `<button class="btn ok sm st" data-id="${esc(i.id)}" data-s="approved">Approve</button> ` : ''}${i.status !== 'rejected' ? `<button class="btn danger sm st" data-id="${esc(i.id)}" data-s="rejected">Reject</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No uploads yet</td></tr>'}</table></div>`; }
    if (t === 'settings') {
      const s = S.settings, f = (k, l, ph = '') => `<label>${l}</label><input data-k="${k}" value="${esc(s[k] || '')}" placeholder="${esc(ph)}">`;
      return `<div class="card">${f('price_month', 'Monthly price (Rs)', '199')}${f('price_semester', 'Semester price (Rs)', '499')}${f('free_daily_papers', 'Free practice papers per day', '1')}<label>Moderation</label><select data-k="moderation"><option value="off" ${s.moderation !== 'on' ? 'selected' : ''}>Off: uploads appear instantly</option><option value="on" ${s.moderation === 'on' ? 'selected' : ''}>On: uploads wait for approval</option></select>${f('jazzcash', 'JazzCash (name · number)', 'Name · 03xx-xxxxxxx')}${f('easypaisa', 'EasyPaisa (name · number)', '')}${f('bank', 'Bank account (optional)', 'Bank · title · IBAN')}${f('whatsapp', 'WhatsApp number with country code', '923xxxxxxxxx')}<label>Announcement shown on the home page</label><textarea data-k="announcement" style="min-height:70px">${esc(s.announcement || '')}</textarea><br><button class="btn" id="sSave">Save settings</button></div>`;
    }
    if (t === 'stats') { const st = await API.admin.stats(); return `<div class="grid" style="grid-template-columns:repeat(2,1fr)">${Object.entries(st).map(([k, v]) => `<div class="card center" style="margin:0"><b style="font-size:26px">${esc(v)}</b><div class="small muted">${esc(k)}</div></div>`).join('')}</div>`; }
    return '';
  }
  function bindAdmin(body) {
    const re = () => { const a = $('#adTabs button.active'); if (a) a.click(); };
    const act = (sel, fn, msg) => $$(sel, body).forEach(b => b.onclick = async () => { try { await fn(b); if (msg) toast(msg); re(); } catch (e) { toast(fmtErr(e)); } });
    act('.apr', b => API.admin.approvePremium(b.dataset.id, +b.dataset.m), 'Premium activated');
    act('.rej', b => API.admin.rejectPremium(b.dataset.id), 'Rejected');
    act('.dismiss', b => API.admin.dismissReport(b.dataset.id));
    act('.st', async b => { await API.setStatus(b.dataset.id, b.dataset.s); await refreshStats(); }, 'Updated');
    const ss = $('#sSave', body); if (ss) ss.onclick = async () => { try { for (const el of $$('[data-k]', body)) { await API.admin.setSetting(el.dataset.k, el.value.trim()); S.settings[el.dataset.k] = el.value.trim(); } toast('Settings saved'); } catch (e) { toast(fmtErr(e)); } };
  }

  // ---------- shell ----------
  function renderHeader() {
    const u = S.user, chip = $('#userChip');
    chip.innerHTML = u ? `<a class="chip ${isPremium() ? 'premium' : ''}" href="#profile">${isPremium() ? '⭐ ' : ''}${esc(S.profile && S.profile.handle || 'Me')} · ${S.profile && S.profile.points || 0} pts</a>` : `<a class="btn sm" href="#auth">Sign in</a>`;
    const adm = $('#navAdmin'); if (adm) adm.style.display = isAdmin() ? '' : 'none';
  }
  function setNav(name) {
    const map = { home: 'home', bank: 'bank', course: 'bank', item: 'bank', prepare: 'prepare', paper: 'prepare', upload: 'upload' };
    const k = map[name] || 'more';
    $$('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === k));
  }
  function parseHash() { const h = (location.hash || '#home').slice(1); const [name, ...rest] = h.split('/'); let arg = rest.join('/'); try { arg = decodeURIComponent(arg); } catch (e) {} return [name || 'home', arg]; }
  async function render() {
    const [name, arg] = parseHash(); if (name !== 'paper') stopTimer();
    const fn = V[name] || V.home, view = $('#view');
    try { const out = await fn(arg); if (out && typeof out === 'object') { view.innerHTML = out.html || ''; if (out.after) out.after(); } else view.innerHTML = out || ''; }
    catch (e) { view.innerHTML = `<div class="card">Something went wrong: ${esc(fmtErr(e))}</div>`; }
    setNav(name); window.scrollTo(0, 0);
  }
  async function loadUser() { try { S.user = await API.user(); } catch (e) { S.user = null; } S.profile = S.user ? await API.profile().catch(() => null) : null; renderHeader(); }
  async function refreshStats() { try { const rows = await API.courseStats(); S.stats = {}; rows.forEach(r => S.stats[r.code] = { items: +r.items, mcqs: +(r.mcqs || 0) }); } catch (e) {} }
  async function boot() {
    $('#brandName').textContent = APP; document.title = `${APP} – VU past papers, quizzes & practice tests`;
    if (API.mode === 'demo') { const b = $('#banner'); b.innerHTML = '<b>Demo mode</b>: data is saved only in this browser. The first account you create here is the admin. Connect Supabase (see README) to go live for everyone.'; b.classList.add('show'); }
    try { await API.init(); } catch (e) {}
    const fallback = () => (window.PB_COURSES || []).map(([code, name, category]) => ({ code, name, category }));
    try { S.courses = await API.courses(); } catch (e) { S.courses = []; }
    if (!S.courses.length) S.courses = fallback();
    try { S.settings = await API.settings(); } catch (e) { S.settings = {}; }
    await refreshStats(); await loadUser();
    API.onAuth(async () => { await loadUser(); });
    window.addEventListener('hashchange', render);
    render();
  }
  boot();
})();
