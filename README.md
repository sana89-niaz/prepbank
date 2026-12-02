# PrepBank

Exam-prep bank for Virtual University of Pakistan students: upload solved quizzes, assignments, GDBs and past papers by course code, and generate midterm / final practice tests in one tap. Freemium: free students get 1 practice paper a day and earn points by uploading; premium students (JazzCash / EasyPaisa, approved by you in the admin panel) get unlimited papers plus download and print.

Live site: see the repository's GitHub Pages URL.

## Stack (all free tiers)

| Part | Service | Cost |
| --- | --- | --- |
| Frontend | GitHub Pages (static HTML/CSS/JS, no build step) | Free |
| Database, auth, file storage | Supabase free tier (500 MB DB, 1 GB storage, 50k monthly users) | Free |
| AI predicted papers and explanations | Google Gemini, each student uses their **own** free key (bring-your-own-key) | Free to you |

Until Supabase is connected the site runs in **demo mode**: everything works, but data stays in the visitor's own browser.

## Go live in 10 minutes

1. **Create a Supabase project**: https://supabase.com → New project (free plan). Pick a region close to Pakistan (Mumbai or Singapore).
2. **Create the database**: open *SQL Editor* → *New query* → paste the whole of `supabase/schema.sql` → *Run*. It creates tables, security rules, the storage bucket and seeds the VU course list.
3. **Auth settings** (*Authentication → Providers → Email*): turn **Confirm email OFF** for frictionless signups (you can turn it back on later). Under *Authentication → URL Configuration* set *Site URL* to your GitHub Pages URL so password-reset links work.
4. **Connect the site**: *Project Settings → API* → copy *Project URL* and the *anon public* key into `config.js`, then:
   ```bash
   git add config.js && git commit -m "Connect Supabase" && git push
   ```
   The anon key is safe to publish; row-level security in the schema protects the data.
5. **Make yourself admin**: open the live site, create your account, then run in the SQL Editor (replace the email):
   ```sql
   update public.profiles set is_admin = true
    where id = (select id from auth.users where email = 'you@example.com');
   ```
6. **Set prices and payment details**: on the site go to *More → Admin → Settings* and fill in JazzCash / EasyPaisa, WhatsApp number, prices and the free daily limit.

## How money comes in

- Student taps **Premium**, sends Rs 199 (month) or Rs 499 (semester) to your JazzCash / EasyPaisa, submits the transaction ID.
- You see it in **Admin → Premium requests** and tap **Approve**. Their account is upgraded instantly (server-side, cannot be faked).
- Change prices anytime in Admin → Settings. Rough math: 500 paying students × Rs 499 per semester ≈ Rs 250,000 per semester with zero hosting cost.

## Growth playbook

1. Seed every course you have taken with your own solved quizzes first (empty courses do not convert).
2. Share the link in VU WhatsApp groups and Facebook groups one course at a time ("CS301 midterm practice test, free").
3. Points leaderboard and "upload to unlock" drive content. Turn **Moderation ON** in Admin → Settings once volume grows.
4. Add a custom domain later (GitHub Pages → Settings → Pages → Custom domain).

## Project files

- `index.html`, `styles.css` – shell and styling (mobile first, bottom tab bar).
- `app.js` – views: home, bank, course, item, prepare, paper, upload, premium, profile, settings, admin, auth.
- `api.js` – data layer; Supabase in live mode, localStorage in demo mode. Same interface, so swapping backends later is easy.
- `parser.js` – turns pasted quiz text / PDF / DOCX into MCQs (handles ►, A) B), 1) 2), "Answer: B", ✓ marks, page refs).
- `courses.js` – VU course catalogue (code, title, category). Admins can rename courses in the database; students can add missing codes in-app.
- `supabase/schema.sql` – tables, triggers (points, vote counts, protections), RPCs (`start_paper` daily limit, `approve_premium`), row-level security, storage bucket, seeds.

## Legal and safety notes

- The site is an independent student project and says so in the footer. Do not use VU logos or branding.
- Ask students to upload only their own solved work or material they may share; the **Report** button plus Admin → Reports lets you remove anything else quickly.
- Never put service-role keys or secrets in this repository; only the anon key belongs in `config.js`.

## Roadmap ideas

OCR for screenshots (Gemini vision with the student's key), leaderboard page, referral points, Flutter/WebView Android wrapper for the Play Store, AdSense on free pages, course-wise WhatsApp channels.
