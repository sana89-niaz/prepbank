-- ============================================================
-- PrepBank — Supabase schema. Paste the whole file into the Supabase
-- SQL Editor and press Run. Safe to run more than once.
-- ============================================================
create extension if not exists pgcrypto;

-- ---------- tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  handle text not null default 'Student',
  vuid text,
  program text,
  points int not null default 0,
  is_admin boolean not null default false,
  premium_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.courses (
  code text primary key,
  name text not null,
  category text,
  created_at timestamptz not null default now()
);

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  course_code text not null references public.courses(code),
  type text not null check (type in ('quiz','assignment','gdb','midterm','final','notes')),
  term text not null default 'both' check (term in ('mid','final','both')),
  title text not null,
  body text,
  questions jsonb not null default '[]'::jsonb,
  mcq_count int not null default 0,
  q_count int not null default 0,
  file_path text,
  uploader uuid references public.profiles(id) on delete set null,
  status text not null default 'approved' check (status in ('pending','approved','rejected')),
  votes int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists items_course_idx on public.items (course_code, status, created_at desc);

create table if not exists public.votes (
  item_id uuid not null references public.items(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (item_id, user_id)
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.paper_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  course_code text,
  term text,
  score int,
  total int,
  created_at timestamptz not null default now()
);
create index if not exists runs_user_idx on public.paper_runs (user_id, created_at desc);

create table if not exists public.premium_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  vuid text,
  plan text,
  method text,
  txid text,
  amount int,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);

create table if not exists public.settings (
  key text primary key,
  value text not null default ''
);

-- ---------- helpers ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false)
$$;

create or replace function public.internal() returns boolean
language sql stable as $$
  select coalesce(current_setting('pb.internal', true), '') = '1'
$$;

-- ---------- triggers ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, handle, vuid, program)
  values (new.id,
          coalesce(nullif(new.raw_user_meta_data->>'handle',''), 'Student'),
          nullif(new.raw_user_meta_data->>'vuid',''),
          nullif(new.raw_user_meta_data->>'program',''))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- students cannot change their own points / admin flag / premium
create or replace function public.protect_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.internal() or public.is_admin() then return new; end if;
  new.points := old.points;
  new.is_admin := old.is_admin;
  new.premium_until := old.premium_until;
  return new;
end $$;
drop trigger if exists profiles_protect on public.profiles;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile();

create or replace function public.before_item_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.votes := 0;
  if auth.uid() is not null then new.uploader := auth.uid(); end if;
  if new.questions is null or jsonb_typeof(new.questions) <> 'array' then new.questions := '[]'::jsonb; end if;
  if not public.is_admin() then
    new.status := case when (select value from public.settings where key = 'moderation') = 'on' then 'pending' else 'approved' end;
  end if;
  new.mcq_count := (select count(*) from jsonb_array_elements(new.questions) q
                    where jsonb_typeof(q->'options') = 'array' and jsonb_array_length(q->'options') >= 2);
  new.q_count := jsonb_array_length(new.questions);
  return new;
end $$;
drop trigger if exists items_before_insert on public.items;
create trigger items_before_insert before insert on public.items
  for each row execute function public.before_item_insert();

create or replace function public.before_item_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.internal() then return new; end if;
  if not public.is_admin() then
    new.status := old.status; new.votes := old.votes; new.uploader := old.uploader;
  end if;
  if new.questions is distinct from old.questions then
    if new.questions is null or jsonb_typeof(new.questions) <> 'array' then new.questions := '[]'::jsonb; end if;
    new.mcq_count := (select count(*) from jsonb_array_elements(new.questions) q
                      where jsonb_typeof(q->'options') = 'array' and jsonb_array_length(q->'options') >= 2);
    new.q_count := jsonb_array_length(new.questions);
  end if;
  return new;
end $$;
drop trigger if exists items_before_update on public.items;
create trigger items_before_update before update on public.items
  for each row execute function public.before_item_update();

create or replace function public.award_upload_points() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.uploader is not null then
    perform set_config('pb.internal', '1', true);
    update public.profiles set points = points + 10 where id = new.uploader;
    perform set_config('pb.internal', '', true);
  end if;
  return new;
end $$;
drop trigger if exists items_points on public.items;
create trigger items_points after insert on public.items
  for each row execute function public.award_upload_points();

create or replace function public.bump_votes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('pb.internal', '1', true);
  if tg_op = 'INSERT' then update public.items set votes = votes + 1 where id = new.item_id;
  else update public.items set votes = greatest(votes - 1, 0) where id = old.item_id; end if;
  perform set_config('pb.internal', '', true);
  return null;
end $$;
drop trigger if exists votes_count on public.votes;
create trigger votes_count after insert or delete on public.votes
  for each row execute function public.bump_votes();

-- ---------- RPCs ----------
-- Starts a practice paper; enforces the free daily limit server-side.
create or replace function public.start_paper(p_course text, p_term text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n int; lim int; prem boolean; adm boolean; run_id uuid;
begin
  if uid is null then raise exception 'not_signed_in'; end if;
  select coalesce(premium_until > now(), false), coalesce(is_admin, false) into prem, adm from public.profiles where id = uid;
  lim := coalesce(nullif(regexp_replace(coalesce((select value from public.settings where key = 'free_daily_papers'), '1'), '\D', '', 'g'), '')::int, 1);
  if not coalesce(prem, false) and not coalesce(adm, false) then
    select count(*) into n from public.paper_runs where user_id = uid and created_at > now() - interval '1 day';
    if n >= lim then raise exception 'limit_reached'; end if;
  end if;
  insert into public.paper_runs (user_id, course_code, term) values (uid, upper(p_course), p_term) returning id into run_id;
  return run_id;
end $$;

create or replace function public.approve_premium(p_req uuid, p_months int) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  update public.premium_requests set status = 'approved' where id = p_req returning user_id into u;
  if u is null then raise exception 'request_not_found'; end if;
  perform set_config('pb.internal', '1', true);
  update public.profiles
     set premium_until = greatest(coalesce(premium_until, now()), now()) + make_interval(months => greatest(coalesce(p_months, 1), 1))
   where id = u;
  perform set_config('pb.internal', '', true);
end $$;

-- ---------- views ----------
create or replace view public.course_stats as
  select course_code as code, count(*)::int as items, coalesce(sum(mcq_count), 0)::int as mcqs
  from public.items where status = 'approved' group by course_code;

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.courses enable row level security;
alter table public.items enable row level security;
alter table public.votes enable row level security;
alter table public.reports enable row level security;
alter table public.paper_runs enable row level security;
alter table public.premium_requests enable row level security;
alter table public.settings enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select using (true);
drop policy if exists "profiles insert own" on public.profiles;
create policy "profiles insert own" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update using (auth.uid() = id or public.is_admin());

drop policy if exists "courses read" on public.courses;
create policy "courses read" on public.courses for select using (true);
drop policy if exists "courses add" on public.courses;
create policy "courses add" on public.courses for insert with check (auth.uid() is not null);
drop policy if exists "courses admin update" on public.courses;
create policy "courses admin update" on public.courses for update using (public.is_admin());
drop policy if exists "courses admin delete" on public.courses;
create policy "courses admin delete" on public.courses for delete using (public.is_admin());

drop policy if exists "items read" on public.items;
create policy "items read" on public.items for select using (status = 'approved' or uploader = auth.uid() or public.is_admin());
drop policy if exists "items insert" on public.items;
create policy "items insert" on public.items for insert with check (auth.uid() is not null);
drop policy if exists "items update" on public.items;
create policy "items update" on public.items for update using (uploader = auth.uid() or public.is_admin());
drop policy if exists "items delete" on public.items;
create policy "items delete" on public.items for delete using (uploader = auth.uid() or public.is_admin());

drop policy if exists "votes read" on public.votes;
create policy "votes read" on public.votes for select using (true);
drop policy if exists "votes insert own" on public.votes;
create policy "votes insert own" on public.votes for insert with check (auth.uid() = user_id);
drop policy if exists "votes delete own" on public.votes;
create policy "votes delete own" on public.votes for delete using (auth.uid() = user_id);

drop policy if exists "reports insert" on public.reports;
create policy "reports insert" on public.reports for insert with check (auth.uid() = user_id);
drop policy if exists "reports admin read" on public.reports;
create policy "reports admin read" on public.reports for select using (public.is_admin());
drop policy if exists "reports admin delete" on public.reports;
create policy "reports admin delete" on public.reports for delete using (public.is_admin());

drop policy if exists "runs read own" on public.paper_runs;
create policy "runs read own" on public.paper_runs for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "runs update own" on public.paper_runs;
create policy "runs update own" on public.paper_runs for update using (user_id = auth.uid());

drop policy if exists "premium insert own" on public.premium_requests;
create policy "premium insert own" on public.premium_requests for insert with check (auth.uid() = user_id);
drop policy if exists "premium read own" on public.premium_requests;
create policy "premium read own" on public.premium_requests for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "premium admin update" on public.premium_requests;
create policy "premium admin update" on public.premium_requests for update using (public.is_admin());

drop policy if exists "settings read" on public.settings;
create policy "settings read" on public.settings for select using (true);
drop policy if exists "settings admin insert" on public.settings;
create policy "settings admin insert" on public.settings for insert with check (public.is_admin());
drop policy if exists "settings admin update" on public.settings;
create policy "settings admin update" on public.settings for update using (public.is_admin());
drop policy if exists "settings admin delete" on public.settings;
create policy "settings admin delete" on public.settings for delete using (public.is_admin());

-- ---------- storage (uploaded PDFs / images, 10 MB each) ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', true, 10485760)
on conflict (id) do update set public = true, file_size_limit = 10485760;

drop policy if exists "uploads public read" on storage.objects;
create policy "uploads public read" on storage.objects for select using (bucket_id = 'uploads');
drop policy if exists "uploads insert own folder" on storage.objects;
create policy "uploads insert own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "uploads delete own" on storage.objects;
create policy "uploads delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'uploads' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ---------- seed ----------
insert into public.settings (key, value) values
  ('free_daily_papers', '1'), ('price_month', '199'), ('price_semester', '499'), ('moderation', 'off'),
  ('jazzcash', ''), ('easypaisa', ''), ('bank', ''), ('whatsapp', ''), ('announcement', '')
on conflict (key) do nothing;

insert into public.courses (code, name, category) values
  ('CS101', 'Introduction to Computing', 'CS'),
  ('CS201', 'Introduction to Programming', 'CS'),
  ('CS201P', 'Introduction to Programming (Practical)', 'CS'),
  ('CS202', 'Fundamentals of Front End Development', 'CS'),
  ('CS205', 'Information Security', 'CS'),
  ('CS206', 'Introduction to Network Design and Analysis', 'CS'),
  ('CS301', 'Data Structures', 'CS'),
  ('CS302', 'Digital Logic Design', 'CS'),
  ('CS304', 'Object Oriented Programming', 'CS'),
  ('CS310', 'Open Source Web Application Development', 'CS'),
  ('CS311', 'Introduction to Web Services Development', 'CS'),
  ('CS312', 'Database Modeling and Design', 'CS'),
  ('CS314', 'Introduction to Cellular Networks', 'CS'),
  ('CS315', 'Network Security', 'CS'),
  ('CS401', 'Computer Architecture and Assembly Language Programming', 'CS'),
  ('CS402', 'Theory of Automata', 'CS'),
  ('CS403', 'Database Management Systems', 'CS'),
  ('CS407', 'Routing and Switching', 'CS'),
  ('CS408', 'Human Computer Interaction', 'CS'),
  ('CS410', 'Visual Programming', 'CS'),
  ('CS411', 'Visual Programming', 'CS'),
  ('CS432', 'Network Modeling and Simulation', 'CS'),
  ('CS435', 'Cloud Computing', 'CS'),
  ('CS441', 'Big Data', 'CS'),
  ('CS501', 'Advance Computer Architecture', 'CS'),
  ('CS502', 'Fundamentals of Algorithms', 'CS'),
  ('CS504', 'Software Engineering I', 'CS'),
  ('CS506', 'Web Design and Development', 'CS'),
  ('CS507', 'Information Systems', 'CS'),
  ('CS508', 'Modern Programming Languages', 'CS'),
  ('CS510', 'Software Requirements and Specifications', 'CS'),
  ('CS601', 'Data Communication', 'CS'),
  ('CS602', 'Computer Graphics', 'CS'),
  ('CS604', 'Operating Systems', 'CS'),
  ('CS605', 'Software Engineering II', 'CS'),
  ('CS606', 'Compiler Construction', 'CS'),
  ('CS607', 'Artificial Intelligence', 'CS'),
  ('CS609', 'System Programming', 'CS'),
  ('CS610', 'Computer Networks', 'CS'),
  ('CS614', 'Data Warehousing', 'CS'),
  ('CS615', 'Software Project Management', 'CS'),
  ('CS619', 'Final Project', 'CS'),
  ('CS620', 'Modelling and Simulation', 'CS'),
  ('CS625', 'Professional Practices', 'CS'),
  ('IT430', 'E-Commerce', 'CS'),
  ('MTH101', 'Calculus and Analytical Geometry', 'MTH'),
  ('MTH202', 'Discrete Mathematics', 'MTH'),
  ('MTH301', 'Calculus II', 'MTH'),
  ('MTH302', 'Business Mathematics and Statistics', 'MTH'),
  ('MTH303', 'Mathematical Methods', 'MTH'),
  ('MTH401', 'Differential Equations', 'MTH'),
  ('MTH501', 'Linear Algebra', 'MTH'),
  ('MTH601', 'Operations Research', 'MTH'),
  ('MTH603', 'Numerical Analysis', 'MTH'),
  ('STA301', 'Statistics and Probability', 'MTH'),
  ('STA630', 'Research Methods', 'MTH'),
  ('PHY101', 'Physics', 'SCI'),
  ('PHY301', 'Circuit Theory', 'SCI'),
  ('CHE201', 'General Chemistry', 'SCI'),
  ('GSC101', 'General Science', 'GEN'),
  ('ENG101', 'English Comprehension', 'ENG'),
  ('ENG201', 'Business and Technical English Writing', 'ENG'),
  ('ENG301', 'Business Communication', 'ENG'),
  ('ENG401', 'Introduction to Linguistics', 'ENG'),
  ('ENG501', 'History of English Language', 'ENG'),
  ('PAK301', 'Pakistan Studies', 'GEN'),
  ('PAK302', 'Pakistan Studies', 'GEN'),
  ('ISL201', 'Islamic Studies', 'GEN'),
  ('ISL202', 'Islamic Studies', 'GEN'),
  ('ETH201', 'Ethics', 'GEN'),
  ('URD101', 'Urdu', 'GEN'),
  ('MGT101', 'Financial Accounting', 'MGT'),
  ('MGT111', 'Introduction to Public Administration', 'MGT'),
  ('MGT201', 'Financial Management', 'MGT'),
  ('MGT211', 'Introduction to Business', 'MGT'),
  ('MGT301', 'Principles of Marketing', 'MGT'),
  ('MGT401', 'Financial Accounting II', 'MGT'),
  ('MGT402', 'Cost and Management Accounting', 'MGT'),
  ('MGT411', 'Money and Banking', 'MGT'),
  ('MGT501', 'Human Resource Management', 'MGT'),
  ('MGT502', 'Organizational Behavior', 'MGT'),
  ('MGT503', 'Principles of Management', 'MGT'),
  ('MGT510', 'Total Quality Management', 'MGT'),
  ('MGT520', 'International Business', 'MGT'),
  ('MGT601', 'SME Management', 'MGT'),
  ('MGT602', 'Entrepreneurship', 'MGT'),
  ('MGT603', 'Strategic Management', 'MGT'),
  ('MGT604', 'Management of Financial Institutions', 'MGT'),
  ('MGT610', 'Business Ethics', 'MGT'),
  ('MGT611', 'Business and Labor Law', 'MGT'),
  ('MGT613', 'Production / Operations Management', 'MGT'),
  ('MGMT611', 'Human Relations', 'MGT'),
  ('MGMT614', 'Supply Chain Management', 'MGT'),
  ('MGMT617', 'Production Planning and Inventory Control', 'MGT'),
  ('MGMT623', 'Leadership and Team Management', 'MGT'),
  ('MGMT625', 'Change Management', 'MGT'),
  ('MGMT627', 'Project Management', 'MGT'),
  ('MGMT628', 'Organizational Development', 'MGT'),
  ('MGMT630', 'Knowledge Management', 'MGT'),
  ('MGIT661', 'Final Project 1 (Organizational Analysis Report)', 'MGT'),
  ('MGIT662', 'Final Project 2 (Organizational Analysis Report)', 'MGT'),
  ('ECO401', 'Economics', 'ECO'),
  ('ECO402', 'Microeconomics', 'ECO'),
  ('ECO403', 'Macroeconomics', 'ECO'),
  ('ECO404', 'Managerial Economics', 'ECO'),
  ('ACC311', 'Fundamentals of Auditing', 'ACC'),
  ('ACC501', 'Business Finance', 'ACC'),
  ('FIN611', 'Advanced Financial Accounting', 'FIN'),
  ('FIN621', 'Financial Statement Analysis', 'FIN'),
  ('FIN622', 'Corporate Finance', 'FIN'),
  ('FIN623', 'Taxation Management', 'FIN'),
  ('FIN624', 'Islamic Mode of Financing', 'FIN'),
  ('FIN625', 'Credit and Risk Management', 'FIN'),
  ('FIN630', 'Investment Analysis and Portfolio Management', 'FIN'),
  ('MKT501', 'Marketing Management', 'MKT'),
  ('MKT530', 'Consumer Behavior', 'MKT'),
  ('MKT610', 'Customer Relationship Management', 'MKT'),
  ('MKT621', 'Advertising and Promotion', 'MKT'),
  ('MKT624', 'Brand Management', 'MKT'),
  ('MKT630', 'International Marketing', 'MKT'),
  ('HRM611', 'Human Relations', 'HRM'),
  ('HRM613', 'Performance Management', 'HRM'),
  ('HRM617', 'Training and Development', 'HRM'),
  ('HRM624', 'Conflict Management', 'HRM'),
  ('HRM626', 'Recruitment and Selection', 'HRM'),
  ('HRM627', 'Human Resource Development', 'HRM'),
  ('BNK601', 'Banking Laws and Practices', 'BNK'),
  ('BNK603', 'Consumer Banking', 'BNK'),
  ('BNK604', 'Management of Financial Institutions', 'BNK'),
  ('MCM301', 'Communication Skills', 'MCM'),
  ('MCM304', 'Mass Media in Pakistan', 'MCM'),
  ('MCM310', 'Journalistic Writing', 'MCM'),
  ('MCM311', 'Reporting and Sub-Editing', 'MCM'),
  ('MCM401', 'Fundamentals of Public Relations', 'MCM'),
  ('MCM404', 'Globalization of Media', 'MCM'),
  ('MCM411', 'Introduction to Broadcasting', 'MCM'),
  ('MCM431', 'Development Communication', 'MCM'),
  ('MCM501', 'Advertising for Print and Electronic Media', 'MCM'),
  ('MCM511', 'Theories of Communication', 'MCM'),
  ('MCM514', 'Features and Column Writing', 'MCM'),
  ('MCM515', 'Radio News Reporting and Production', 'MCM'),
  ('MCM516', 'TV News Reporting and Production', 'MCM'),
  ('MCM517', 'Online Journalism', 'MCM'),
  ('MCM520', 'Contemporary Mass Media', 'MCM'),
  ('MCM531', 'Community Journalism', 'MCM'),
  ('MCM532', 'Magazine Journalism', 'MCM'),
  ('PSY101', 'Introduction to Psychology', 'PSY'),
  ('PSY401', 'Clinical Psychology', 'PSY'),
  ('PSY402', 'Experimental Psychology', 'PSY'),
  ('PSY403', 'Social Psychology', 'PSY'),
  ('PSY404', 'Abnormal Psychology', 'PSY'),
  ('PSY405', 'Personality Psychology', 'PSY'),
  ('PSY406', 'Educational Psychology', 'PSY'),
  ('PSY407', 'Sport Psychology', 'PSY'),
  ('PSY408', 'Health Psychology', 'PSY'),
  ('PSY409', 'Positive Psychology', 'PSY'),
  ('PSY502', 'History and Systems of Psychology', 'PSY'),
  ('PSY504', 'Cognitive Psychology', 'PSY'),
  ('PSY510', 'Organizational Psychology', 'PSY'),
  ('PSY511', 'Psychological Testing and Measurement', 'PSY'),
  ('PSY512', 'Gender Issues in Psychology', 'PSY'),
  ('PSY513', 'Forensic Psychology', 'PSY'),
  ('PSY514', 'Consumer Psychology', 'PSY'),
  ('PSY515', 'Cross Cultural Psychology', 'PSY'),
  ('SOC101', 'Introduction to Sociology', 'SOC'),
  ('SOC401', 'Cultural Anthropology', 'SOC'),
  ('EDU101', 'Foundations of Education', 'EDU'),
  ('EDU201', 'Learning Theories', 'EDU'),
  ('EDU301', 'General Methods of Teaching', 'EDU'),
  ('EDU302', 'Human Development and Learning', 'EDU'),
  ('EDU303', 'Child Development', 'EDU'),
  ('EDU304', 'Introduction to Guidance and Counseling', 'EDU'),
  ('EDU305', 'Classroom Management', 'EDU'),
  ('EDU401', 'Contemporary Issues and Trends in Education', 'EDU'),
  ('EDU402', 'Curriculum Development', 'EDU'),
  ('EDU403', 'Art, Crafts and Calligraphy', 'EDU'),
  ('EDU405', 'Classroom Assessment', 'EDU'),
  ('EDU406', 'Critical Thinking and Reflective Practices', 'EDU'),
  ('EDU410', 'Teaching of Literacy Skills', 'EDU'),
  ('EDU411', 'Teaching of General Science', 'EDU'),
  ('EDU430', 'ICT in Education', 'EDU'),
  ('EDU431', 'Test Development and Evaluation', 'EDU'),
  ('EDU501', 'School, Community and Teacher', 'EDU'),
  ('EDU505', 'Comparative Education', 'EDU'),
  ('EDU510', 'Teaching of Mathematics', 'EDU'),
  ('EDU512', 'Teaching of Urdu', 'EDU'),
  ('EDU515', 'Teaching of Islamic Studies', 'EDU'),
  ('EDU516', 'Teaching of English', 'EDU'),
  ('EDU601', 'Philosophy of Education', 'EDU'),
  ('EDU602', 'Educational Leadership and Management', 'EDU'),
  ('EDU603', 'Educational Governance and Management', 'EDU'),
  ('BIO101', 'Basic I - Cell Biology', 'BIO'),
  ('BIO201', 'Basic II - Genetics', 'BIO'),
  ('BIO202', 'Biochemistry', 'BIO'),
  ('BIO301', 'Essentials of Genetics', 'BIO'),
  ('BIO302', 'Molecular Biology', 'BIO'),
  ('BT101', 'Ecology, Biodiversity and Evolution I', 'BIO'),
  ('BT102', 'Ecology, Biodiversity and Evolution II', 'BIO'),
  ('BT301', 'Introduction to Biotechnology', 'BIO'),
  ('BT302', 'Immunology', 'BIO'),
  ('BT401', 'Genetic Resources and Conservation', 'BIO'),
  ('BT402', 'Molecular Genetics', 'BIO'),
  ('BIF401', 'Bioinformatics I', 'BIO'),
  ('BIF501', 'Bioinformatics II', 'BIO'),
  ('BIF601', 'Bioinformatics Computing I', 'BIO'),
  ('BIF602', 'Bioinformatics Computing II', 'BIO'),
  ('BIF604', 'Statistics for Bioinformatics', 'BIO'),
  ('ZOO502', 'Animal Form and Function I', 'BIO')
on conflict (code) do nothing;

-- ---------- after you sign up in the app, make yourself admin ----------
-- update public.profiles set is_admin = true
--  where id = (select id from auth.users where email = 'YOUR_EMAIL_HERE');
