/* PrepBank question parser: turns pasted quiz / paper text into MCQs and subjective questions.
   Handles VU-style formats: "Question No: 1 (Marks: 1) - Please choose one", "► option", "A) option", "(a) option",
   "1) option", "Answer: B", "Correct option: text", ✓ / (correct) marks, "(Page 23)" references and inline "A) x B) y C) z D) w". */
(function (root) {
  'use strict';
  const QSTART = /^(?:question\s*(?:no\.?|#|number)?\s*[:.\-]?\s*(\d{1,3})|q\.?\s*(\d{1,3})\s*[:.\)\-]?|mcq\s*(\d{1,3})\s*[:.\)\-]?|(\d{1,3})\s*[\.\):\-])\s*(.*)$/i;
  const OPT_BULLET = /^(?:[►▶➢➤•●○◦▪■□☐☑✓✔√*]|[\-–](?=\s))\s*(.+)$/;
  const OPT_LETTER = /^\(?([a-fA-F])[\.\):\-]\s*(.+)$/;
  const OPT_NUM = /^\(?([1-6])\)\s*(.+)$/;
  const ANS_LETTER = /^(?:correct\s*)?(?:ans(?:wer)?|key|correct\s*option|option)\s*(?:is)?\s*[:\-]?\s*\(?([a-fA-F])\)?\s*[\.\)]?\s*$/i;
  const ANS_TEXT = /^(?:correct\s*)?(?:ans(?:wer)?|correct\s*option)\s*(?:is)?\s*[:\-]\s*(.+)$/i;
  const MARK = /(✓|✔|√|☑|\(\s*correct\s*\)|\s+correct\s*$|\*\*)/i;
  const MARKS = /\(?\s*marks?\s*[:\-]?\s*(\d{1,2})\s*\)?/i;
  const CHOOSE = /\s*[-–:]*\s*(?:please\s+)?(?:choose|select)\s+(?:one|the\s+correct\s+(?:option|answer))\s*/i;
  const REF = /\(?\b(?:page|pg|p)\.?\s*(?:no\.?\s*)?(\d{1,4})\b\)?/i;
  const REF_LINE = /^\(?\s*(?:page|pg|p)\.?\s*(?:no\.?\s*)?(\d{1,4})\s*\)?$/i;
  const NOISE = /^(?:please\s+choose\s+one|choose\s+(?:one|the\s+correct).*|select\s+(?:one|the\s+correct).*|marks?\s*[:\-]?\s*\d+\s*$|\(?\s*marks?\s*[:\-]?\s*\d+\s*\)?\s*$|lecture\s*(?:no\.?)?\s*\d+.*|ref(?:erence)?\s*[:\-].*|https?:\/\/\S+|\d+\s*\/\s*\d+|-+|_+|={2,})$/i;
  const QWORD = /^(?:what|which|who|whom|whose|when|where|why|how|define|explain|describe|differentiate|write|list|discuss|state|give|identify|name|compare|calculate|consider|suppose)\b/i;

  function expandInline(line) {
    const parts = line.split(/\s+(?=\(?[A-Da-d][\.\)]\s)/);
    return parts.length >= 3 ? parts : [line];
  }
  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function looksLikeQuestion(s) { return /\?\s*$/.test(s) || QWORD.test(s) || s.length > 70; }

  function parseQuestions(text) {
    const mcqs = [], subjective = [], seen = new Set();
    let cur = null;
    const newQ = (q, numbered) => ({ q, options: [], answer: -1, marks: null, ref: null, numbered: !!numbered });
    const finalize = () => {
      if (!cur) return;
      const c = cur; cur = null;
      c.q = clean(c.q.replace(MARKS, '').replace(CHOOSE, ' ').replace(/\(\s*\)/g, '').replace(/^[\s\-–:]+/, ''));
      if (!c.q) return;
      const key = c.q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (seen.has(key)) return;
      if (c.options.length >= 2) {
        seen.add(key);
        mcqs.push({ q: c.q, options: c.options.slice(0, 6).map(clean), answer: c.answer >= 0 && c.answer < 6 ? c.answer : -1, ref: c.ref || null });
      } else if (c.q.length >= 15 && (c.q.includes('?') || QWORD.test(c.q) || c.marks >= 2 || c.numbered)) {
        seen.add(key);
        subjective.push({ q: c.q, marks: c.marks || null });
      }
    };
    const lines = [];
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const l = raw.trim(); if (!l) continue;
      for (const p of expandInline(l)) lines.push(p.trim());
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], next = lines[i + 1] || '';
      const rl = line.match(REF_LINE); if (rl) { if (cur) cur.ref = 'Page ' + rl[1]; continue; }
      if (NOISE.test(line)) { const mm = line.match(MARKS); if (mm && cur) cur.marks = +mm[1]; continue; }

      // numbered options "1) x" vs numbered questions "1) Which…?": decide with look-ahead
      const nm = line.match(OPT_NUM); let isNumOpt = false;
      if (cur && nm && cur.options.length < 6) {
        const n = +nm[1];
        if (cur.options.length > 0) isNumOpt = n === cur.options.length + 1;
        else if (n === 1) {
          const nextIsFirstOpt = /^\(?1\)/.test(next) || /^\(?[aA][\.\):\-]\s/.test(next) || OPT_BULLET.test(next);
          const nextIsSecond = /^\(?2\)/.test(next);
          isNumOpt = line.startsWith('(') ? !nextIsFirstOpt : (nextIsSecond && !nextIsFirstOpt && !looksLikeQuestion(nm[2]));
        }
      }
      const qm = line.match(QSTART);
      if (qm && !isNumOpt) {
        finalize();
        let rest = (qm[5] || '').replace(CHOOSE, ' ');
        const mm = rest.match(MARKS);
        cur = newQ(rest.replace(MARKS, ''), true);
        if (mm) cur.marks = +mm[1];
        const rm = cur.q.match(REF); if (rm) { cur.ref = 'Page ' + rm[1]; cur.q = cur.q.replace(REF, ''); }
        continue;
      }
      const om = line.match(OPT_LETTER) || line.match(OPT_BULLET) || (isNumOpt ? nm : null);
      if (cur && om) {
        let txt = om[om.length - 1]; let correct = false;
        if (MARK.test(txt)) { correct = true; txt = txt.replace(MARK, ''); }
        txt = clean(txt.replace(/\s*\(?\s*(?:correct|right)\s*\)?\s*$/i, ''));
        if (!txt) continue;
        if (cur.options.length < 6) { cur.options.push(txt); if (correct) cur.answer = cur.options.length - 1; }
        continue;
      }
      if (cur) {
        const al = line.match(ANS_LETTER);
        if (al) { const idx = 'abcdef'.indexOf(al[1].toLowerCase()); if (idx >= 0 && idx < cur.options.length) cur.answer = idx; continue; }
        const at = line.match(ANS_TEXT);
        if (at) {
          const t = clean(at[1]).toLowerCase();
          const idx = cur.options.findIndex(o => { const lo = o.toLowerCase(); return lo === t || (t.length > 3 && (t.includes(lo) || lo.includes(t))); });
          if (idx >= 0) cur.answer = idx; continue;
        }
      }
      const looksQ = /\?\s*$/.test(line) || (QWORD.test(line) && line.length > 20);
      if (cur && cur.options.length === 0) {
        if (looksQ && /\?\s*$/.test(cur.q.trim())) { finalize(); cur = newQ(line); }
        else { const rm = line.match(REF); if (rm && line.length < 40) cur.ref = 'Page ' + rm[1]; else cur.q += ' ' + line; }
        continue;
      }
      if (cur && cur.options.length > 0) {
        if (looksQ) { finalize(); cur = newQ(line); }
        else if (line.length < 60) { cur.options[cur.options.length - 1] += ' ' + line; }
        else { finalize(); cur = newQ(line); }
        continue;
      }
      if (looksQ) cur = newQ(line);
    }
    finalize();
    return { mcqs, subjective };
  }

  root.PB = root.PB || {};
  root.PB.parseQuestions = parseQuestions;
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseQuestions };
})(typeof window !== 'undefined' ? window : globalThis);
