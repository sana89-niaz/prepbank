/* PrepBank data layer. Live mode = Supabase (config.js). Demo mode = this browser's localStorage, so the UI works before a backend is connected. */
(function () {
  'use strict';
  const cfg = window.PREPBANK_CONFIG || {};
  const live = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const err = (code, message) => Object.assign(new Error(message || code), { code });
  const nowIso = () => new Date().toISOString();

  // ---------------- LIVE (Supabase) ----------------
  function makeLive() {
    const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    const need = async () => { const u = await api.user(); if (!u) throw err('auth', 'Please sign in first'); return u; };
    const one = r => { if (r.error) throw r.error; return r.data; };
    const api = {
      mode: 'live', sb,
      async init() {},
      onAuth(cb) { sb.auth.onAuthStateChange(() => setTimeout(cb, 0)); },
      async user() { const { data } = await sb.auth.getSession(); return data.session ? data.session.user : null; },
      async signUp({ email, password, handle, vuid, program }) {
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { handle, vuid, program } } });
        if (error) throw error; return data.user;
      },
      async signIn({ email, password }) { return one(await sb.auth.signInWithPassword({ email, password })).user; },
      async signOut() { await sb.auth.signOut(); },
      async resetPassword(email) { one(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); },
      async profile() {
        const u = await api.user(); if (!u) return null;
        const data = one(await sb.from('profiles').select('*').eq('id', u.id).maybeSingle());
        if (data) return data;
        const m = u.user_metadata || {};
        return one(await sb.from('profiles').upsert({ id: u.id, handle: m.handle || 'Student', vuid: m.vuid || null, program: m.program || null }).select().single());
      },
      async updateProfile(fields) { const u = await need(); return one(await sb.from('profiles').update(fields).eq('id', u.id).select().single()); },
      async courses() { return one(await sb.from('courses').select('code,name,category').order('code')); },
      async courseStats() { return one(await sb.from('course_stats').select('*')); },
      async addCourse(code, name) { const { error } = await sb.from('courses').insert({ code, name, category: 'OTHER' }); if (error && error.code !== '23505') throw error; },
      async items({ course, type, limit = 200 }) {
        let q = sb.from('items').select('id,course_code,type,term,title,uploader,status,votes,mcq_count,q_count,file_path,created_at')
          .eq('course_code', course).eq('status', 'approved').order('votes', { ascending: false }).order('created_at', { ascending: false }).limit(limit);
        if (type) q = q.eq('type', type);
        return one(await q);
      },
      async item(id) { return one(await sb.from('items').select('*').eq('id', id).maybeSingle()); },
      async myItems() { const u = await need(); return one(await sb.from('items').select('id,course_code,type,term,title,status,votes,mcq_count,q_count,file_path,created_at').eq('uploader', u.id).order('created_at', { ascending: false })); },
      async createItem(item, file) {
        const u = await need(); let file_path = null;
        if (file) {
          const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
          file_path = `${u.id}/${Date.now()}_${safe}`;
          const { error } = await sb.storage.from('uploads').upload(file_path, file, { upsert: false });
          if (error) throw error;
        }
        return one(await sb.from('items').insert({ ...item, uploader: u.id, file_path }).select().single());
      },
      fileUrl(path) { return sb.storage.from('uploads').getPublicUrl(path).data.publicUrl; },
      async setStatus(id, status) { one(await sb.from('items').update({ status }).eq('id', id)); },
      async deleteItem(id) { one(await sb.from('items').delete().eq('id', id)); },
      async vote(itemId) {
        const u = await need();
        const { error } = await sb.from('votes').insert({ item_id: itemId, user_id: u.id });
        if (error) { if (error.code === '23505') { one(await sb.from('votes').delete().match({ item_id: itemId, user_id: u.id })); return -1; } throw error; }
        return 1;
      },
      async report(itemId, reason) { const u = await need(); one(await sb.from('reports').insert({ item_id: itemId, user_id: u.id, reason })); },
      async questions(course, terms) { return one(await sb.from('items').select('id,type,term,questions').eq('course_code', course).eq('status', 'approved').in('term', terms).gt('q_count', 0).limit(500)); },
      async startPaper(course, term) {
        const { data, error } = await sb.rpc('start_paper', { p_course: course, p_term: term });
        if (error) { if (/limit_reached/.test(error.message)) throw err('limit', 'Daily limit reached'); if (/not_signed_in/.test(error.message)) throw err('auth', 'Please sign in'); throw error; }
        return data;
      },
      async finishPaper(id, score, total) { one(await sb.from('paper_runs').update({ score, total }).eq('id', id)); },
      async myRuns() { const u = await need(); return one(await sb.from('paper_runs').select('*').eq('user_id', u.id).order('created_at', { ascending: false }).limit(50)); },
      async requestPremium(req) { const u = await need(); one(await sb.from('premium_requests').insert({ ...req, user_id: u.id })); },
      async myPremiumRequests() { const u = await need(); return one(await sb.from('premium_requests').select('*').eq('user_id', u.id).order('created_at', { ascending: false })); },
      async settings() { const rows = one(await sb.from('settings').select('key,value')); const o = {}; rows.forEach(r => o[r.key] = r.value); return o; },
      admin: {
        async setSetting(key, value) { one(await sb.from('settings').upsert({ key, value })); },
        async premiumRequests() { return one(await sb.from('premium_requests').select('*, profiles(handle,vuid)').order('created_at', { ascending: false }).limit(200)); },
        async approvePremium(id, months) { one(await sb.rpc('approve_premium', { p_req: id, p_months: months })); },
        async rejectPremium(id) { one(await sb.from('premium_requests').update({ status: 'rejected' }).eq('id', id)); },
        async reports() { return one(await sb.from('reports').select('*, items(title,course_code)').order('created_at', { ascending: false }).limit(200)); },
        async dismissReport(id) { one(await sb.from('reports').delete().eq('id', id)); },
        async recentItems() { return one(await sb.from('items').select('id,course_code,type,title,status,mcq_count,created_at').order('created_at', { ascending: false }).limit(60)); },
        async stats() {
          const c = async t => { const { count } = await sb.from(t).select('*', { count: 'exact', head: true }); return count || 0; };
          return { students: await c('profiles'), uploads: await c('items'), 'practice papers': await c('paper_runs'), 'premium requests': await c('premium_requests') };
        }
      }
    };
    return api;
  }

  // ---------------- DEMO (localStorage) ----------------
  function makeDemo() {
    const K = 'pb_demo_v1'; let D = null;
    try { D = JSON.parse(localStorage.getItem(K) || 'null'); } catch (e) {}
    if (!D) D = { users: [], session: null, profiles: {}, courses: [], items: [], votes: [], reports: [], runs: [], prem: [], settings: { free_daily_papers: '1', price_month: '199', price_semester: '499', moderation: 'off' } };
    const save = () => { try { localStorage.setItem(K, JSON.stringify(D)); } catch (e) {} };
    const uid = () => D.session, me = () => D.profiles[D.session];
    const id = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
    const needU = () => { if (!uid()) throw err('auth', 'Please sign in first'); };
    let authCb = null;
    if (!D.items.length) {
      const seed = (course, type, term, title, qs) => D.items.push({ id: id(), course_code: course, type, term, title, body: null, questions: qs, mcq_count: qs.filter(q => q.options.length >= 2).length, q_count: qs.length, uploader: null, status: 'approved', votes: 0, file_path: null, created_at: nowIso() });
      seed('CS301', 'quiz', 'mid', 'Sample quiz: stacks, queues and lists (demo data)', [
        { q: 'Which data structure works on the Last In, First Out principle?', options: ['Queue', 'Stack', 'Binary tree', 'Hash table'], answer: 1, ref: null },
        { q: 'In a singly linked list, each node stores its data and a reference to which node?', options: ['The previous node', 'The head node', 'The next node', 'The tail node'], answer: 2, ref: null },
        { q: 'What is the time complexity of accessing an element by index in an array?', options: ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'], answer: 0, ref: null },
        { q: 'Which operation removes the front element of a queue?', options: ['Push', 'Pop', 'Enqueue', 'Dequeue'], answer: 3, ref: null },
        { q: 'A stack that has no elements is called a(n) ___ stack.', options: ['Full', 'Empty', 'Null', 'Overflow'], answer: 1, ref: null },
        { q: 'Explain, with an example, how a stack can be used to check balanced parentheses in an expression.', options: [], answer: -1, marks: 5 }
      ]);
      seed('CS403', 'quiz', 'mid', 'Sample quiz: database basics (demo data)', [
        { q: 'Which key uniquely identifies each record in a relation?', options: ['Foreign key', 'Primary key', 'Candidate key', 'Super key'], answer: 1, ref: null },
        { q: 'Which SQL statement is used to retrieve rows from a table?', options: ['GET', 'FETCH', 'SELECT', 'OPEN'], answer: 2, ref: null },
        { q: 'A relationship in which one entity instance relates to many instances of another entity is called:', options: ['One-to-one', 'One-to-many', 'Many-to-many', 'Recursive'], answer: 1, ref: null },
        { q: 'Which normal form removes partial dependencies?', options: ['1NF', '2NF', '3NF', 'BCNF'], answer: 1, ref: null },
        { q: 'Define data redundancy and describe one problem it causes in a file-based system.', options: [], answer: -1, marks: 3 }
      ]);
      save();
    }
    const api = {
      mode: 'demo',
      async init() {},
      onAuth(cb) { authCb = cb; },
      async user() { const u = D.users.find(u => u.id === D.session); return u ? { id: u.id, email: u.email, email_confirmed_at: u.created } : null; },
      async signUp({ email, password, handle, vuid, program }) {
        if (D.users.some(u => u.email === email)) throw new Error('This email is already registered');
        const u = { id: id(), email, password, created: nowIso() }; D.users.push(u);
        D.profiles[u.id] = { id: u.id, handle: handle || 'Student', vuid, program, points: 0, is_admin: D.users.length === 1, premium_until: null, created_at: nowIso() };
        D.session = u.id; save(); if (authCb) authCb(); return { id: u.id, email, email_confirmed_at: u.created };
      },
      async signIn({ email, password }) { const u = D.users.find(u => u.email === email && u.password === password); if (!u) throw new Error('Invalid email or password'); D.session = u.id; save(); if (authCb) authCb(); return u; },
      async signOut() { D.session = null; save(); if (authCb) authCb(); },
      async resetPassword() { throw new Error('Password reset is not available in demo mode'); },
      async profile() { return me() || null; },
      async updateProfile(f) { needU(); Object.assign(me(), f); save(); return me(); },
      async courses() { return (window.PB_COURSES || []).map(([code, name, category]) => ({ code, name, category })).concat(D.courses); },
      async courseStats() { const m = {}; D.items.filter(i => i.status === 'approved').forEach(i => { const s = m[i.course_code] = m[i.course_code] || { code: i.course_code, items: 0, mcqs: 0 }; s.items++; s.mcqs += i.mcq_count || 0; }); return Object.values(m); },
      async addCourse(code, name) { D.courses.push({ code, name, category: 'OTHER' }); save(); },
      async items({ course, type }) { return D.items.filter(i => i.course_code === course && i.status === 'approved' && (!type || i.type === type)).sort((a, b) => (b.votes - a.votes) || b.created_at.localeCompare(a.created_at)); },
      async item(id) { return D.items.find(i => i.id === id) || null; },
      async myItems() { return D.items.filter(i => i.uploader === uid()); },
      async createItem(item, file) {
        needU();
        const qs = item.questions || [];
        const it = { ...item, id: id(), uploader: uid(), status: D.settings.moderation === 'on' && !me().is_admin ? 'pending' : 'approved', votes: 0, mcq_count: qs.filter(q => q.options && q.options.length >= 2).length, q_count: qs.length, created_at: nowIso(), file_path: file ? 'demo:' + file.name : null };
        D.items.unshift(it); me().points += 10; save(); return it;
      },
      fileUrl() { return '#'; },
      async setStatus(id, status) { const it = D.items.find(i => i.id === id); if (it) it.status = status; save(); },
      async deleteItem(id) { D.items = D.items.filter(i => i.id !== id); save(); },
      async vote(itemId) { needU(); const k = itemId + ':' + uid(); const it = D.items.find(i => i.id === itemId); if (D.votes.includes(k)) { D.votes = D.votes.filter(v => v !== k); it.votes--; save(); return -1; } D.votes.push(k); it.votes++; save(); return 1; },
      async report(itemId, reason) { needU(); D.reports.push({ id: id(), item_id: itemId, user_id: uid(), reason, created_at: nowIso() }); save(); },
      async questions(course, terms) { return D.items.filter(i => i.course_code === course && i.status === 'approved' && terms.includes(i.term)).map(i => ({ id: i.id, type: i.type, term: i.term, questions: i.questions })); },
      async startPaper(course, term) {
        needU(); const p = me(); const prem = p.premium_until && new Date(p.premium_until) > new Date();
        const lim = +(D.settings.free_daily_papers || 1); const today = D.runs.filter(r => r.user_id === uid() && Date.now() - new Date(r.created_at) < 86400000).length;
        if (!prem && !p.is_admin && today >= lim) throw err('limit', 'Daily limit reached');
        const r = { id: id(), user_id: uid(), course_code: course, term, score: null, total: null, created_at: nowIso() }; D.runs.unshift(r); save(); return r.id;
      },
      async finishPaper(id, score, total) { const r = D.runs.find(r => r.id === id); if (r) { r.score = score; r.total = total; save(); } },
      async myRuns() { return D.runs.filter(r => r.user_id === uid()); },
      async requestPremium(req) { needU(); D.prem.unshift({ ...req, id: id(), user_id: uid(), status: 'pending', created_at: nowIso() }); save(); },
      async myPremiumRequests() { return D.prem.filter(r => r.user_id === uid()); },
      async settings() { return { ...D.settings }; },
      admin: {
        async setSetting(k, v) { D.settings[k] = v; save(); },
        async premiumRequests() { return D.prem.map(r => ({ ...r, profiles: D.profiles[r.user_id] })); },
        async approvePremium(id, months) { const r = D.prem.find(r => r.id === id); r.status = 'approved'; const p = D.profiles[r.user_id]; const base = p.premium_until && new Date(p.premium_until) > new Date() ? new Date(p.premium_until) : new Date(); base.setMonth(base.getMonth() + months); p.premium_until = base.toISOString(); save(); },
        async rejectPremium(id) { const r = D.prem.find(r => r.id === id); r.status = 'rejected'; save(); },
        async reports() { return D.reports.map(r => ({ ...r, items: D.items.find(i => i.id === r.item_id) })); },
        async dismissReport(id) { D.reports = D.reports.filter(r => r.id !== id); save(); },
        async recentItems() { return D.items.slice(0, 60); },
        async stats() { return { students: D.users.length, uploads: D.items.length, 'practice papers': D.runs.length, 'premium requests': D.prem.length }; }
      }
    };
    return api;
  }

  window.PB_API = live ? makeLive() : makeDemo();
})();
