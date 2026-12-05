# ACCOUNT VAULT

Encrypted ID & password vault — mobile-first, Thai/English.

## Two ways to run
1. **Hosted phone link (artifact build)** — `npm run build:spa` → `dist-spa/index.html` (single file).
   Data: IndexedDB on the device + encrypted snapshot sync to the page's private per-user storage.
2. **Production (Next.js + Supabase + Vercel)** — full auth, MFA, Postgres with RLS.

## Security model
- Master password → PBKDF2-SHA256 (600k) → key-encryption key; random 64-byte vault key wrapped by it.
- Each password: AES-256-GCM, random IV, account UUID as AAD. Duplicate detection via keyed HMAC (no decryption).
- Master password / keys never leave the browser. Recovery key (shown once) can reset the master password.
- IDs, titles, tags and notes are stored unencrypted (RLS-protected) for fast search — don't put secrets in notes.
- Auto-lock, manual lock, re-auth before exporting passwords, clipboard auto-clear (best effort).
- Activity log never stores passwords (also enforced by a DB CHECK constraint).

## Deploy (Supabase + Vercel)
1. Create a Supabase project → SQL editor → run `supabase/migrations/*.sql`.
2. Auth → enable email; optionally enable MFA (TOTP).
3. Copy `.env.example` → set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (never the service_role key).
4. Import the repo in Vercel, add the same env vars, deploy. Without env vars the app runs in clearly-labelled Development Mode.

## Commands
| | |
|---|---|
| `npm run dev` | dev server |
| `npm run build` / `typecheck` / `lint` | production checks |
| `npm test` | unit + integration + perf (46 tests) |
| `npm run test:db` | migration + RLS isolation + 100k-row benchmark on a throwaway Postgres |
| `npm run build:spa` | single-file phone build |

## Verified
- 46 unit/integration tests (parser incl. all 7 formats + mixed paste, crypto, duplicates, bulk actions, folders, search, backup/restore).
- 35 database checks incl. cross-user isolation; 100k rows: first page 1.7 ms, cursor page 0.5 ms, search ~120 ms.
- 10,000-row import ≈1.3 s. Mobile (390px) and desktop UI checked with Playwright.
- Not verified here: a live Supabase project, and the artifact cloud-sync path (needs the claude.ai runtime).
