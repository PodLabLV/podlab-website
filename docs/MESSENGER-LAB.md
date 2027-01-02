# Messenger Lab

A portal client connects the places they know people, gets one clean list of
everyone, sorts it, and (from phase 2) sends approved messages from the portal.
Replies, referrals and bookings land in the CRM.

**Where it lives:** the client portal (podlablv.com/portal/messenger). The
portal is the app for everyone outside PodLab, and the CRM is the team's app.
Both use the same Supabase project. Decided Dec 31 2026.

**Source:** [MESSENGER-LAB-HANDOFF.md](MESSENGER-LAB-HANDOFF.md) (framework and lessons from
the one-Mac prototype). Its section 8 rules and Jaxon's section 11 questions are
not ours to change.

## Status

| Phase | What | State |
|---|---|---|
| 1. The list | Google, .vcf and CSV/LinkedIn upload, merge, suggestions with reasons, filters, sorting in batches, plus the simple setup flow below | **PR #92**, migration applied, DB test 5/5, not deployed |
| 2. First sends | Templates, checks, approval, suppression, message log, one-tap text/call, Gmail send | Not started |
| 3. More sources | Facebook/Instagram/LinkedIn files, Microsoft, one-tap social | Not started (LinkedIn CSV already works) |
| 4. Replies + automation | IG/FB replies in window, opted-in business texting, trusted templates, reports | Not started |

## Phase 1: how it works

```
browser reads file ─▶ column matching (CSV) ─▶ batches of 1,000 ─▶ /api/portal/messenger/imports
Google consent ─▶ /google/callback ─▶ encrypted refresh token ─▶ People API sync (daily cron)
                                    │
                    lib/messenger/store.applyContacts
                    clean again ─▶ planMerge ─▶ people / identifiers / source_records
                                    │
                    suggestGroup + fitScore (rules, always with a reason)
```

**Files**

| Path | What |
|---|---|
| `supabase/migrations/20261231_messenger_lab.sql` | 9 tables, RLS on, no client policies, composite `(client_id, id)` foreign keys |
| `lib/messenger/normalize.ts` | One contact shape; E.164 phones, lowercase emails, Facebook mojibake fix |
| `lib/messenger/csv.ts` / `vcf.ts` | Spreadsheet (Google, Outlook, LinkedIn exports auto-matched) and vCard parsing |
| `lib/messenger/merge.ts` | Who is the same person (pure) |
| `lib/messenger/suggest.ts` | Group + reason, fit + reason (pure) |
| `lib/messenger/store.ts` | Database side: apply, rescore, rebuild, delete an import, merge, list |
| `lib/messenger/google.ts` | OAuth + People API sync |
| `lib/messenger/access.ts` / `secrets.ts` | Who may open a list; AES-256-GCM tokens, signed OAuth state |
| `app/api/portal/messenger/*` | Routes (see each file's header) |
| `app/api/cron/messenger-sync` | Daily Google sync, 11:20 UTC |
| `app/portal/messenger/*` | Sources, Setup, Approve, Sort, Everyone |
| `components/portal/messenger/StaffSwitch.tsx` | Staff turn it on, set the goal, make the setup link (client Manage page) |

**Merge rules.** Same phone or email merges, unless both first names exist and
plainly differ (a shared front-desk or family line): that becomes a suggestion.
Name-only matches are always suggestions. The same contact from the same source
again is skipped (`unique (client_id, source, external_key)`), which is why
importing a file twice adds nobody. Hand edits are never overwritten by a sync.

**Groups.** Do not contact, Needs a look (nothing to reach them by, or a name
that would make a bad greeting: a business, handle, initials, all caps), Warm
(flags, "I know them", contact in the last year), Cold (everything else). Fit is
separate: phone and email, knows you, matches the ideal person (title/company),
in the area (an area code counts as a hint only).

**Separation.** RLS is on with no policies for `anon`/`authenticated`, so a
browser can read nothing directly; every route takes `client_id` from the
token. Composite foreign keys make a cross-customer link impossible in the
database itself. Staff can view a list only when the client turns on staff
access, read-only, and each view is written to `messenger_audit`.

**No AI in phase 1.** Rules only, so no contact data leaves our database
(rule 8).

## The simple flow (for clients who find tech tiring)

Added Jan 1 2027. The client taps a link, picks their phone, follows one step
per screen and taps Approve. No password, no settings.

```
staff: switch on ─▶ set the goal ─▶ Make setup link ─▶ Copy / Text it / Email it
client: tap link ─▶ /api/portal/access (parks token) ─▶ /login/continue ─▶ tap Start
        ─▶ /api/portal/magic-login (spends token, returns session) ─▶ /portal/messenger/setup
        ─▶ pick phone ─▶ steps ─▶ "Got it. We found N people." ─▶ /portal/messenger/approve
```

**Staff side** (client page, Messenger Lab section, `StaffSwitch.tsx`):
- Goal: the same `goal_ask` / `ideal_person` / `area` fields. Saving re-ranks the
  client's list on the server; staff see no names or counts. Audited as `settings`.
- Setup link: only when Messenger Lab is on and the client has a login.
  `POST /api/portal/messenger/staff { action: 'setup_link', send?: 'email' }`
  makes a Supabase `magiclink` for the login that owns the portal. Copy link;
  Text it opens an `sms:` link on the staff member's own phone (we send no SMS
  from the server); Email it sends the `setup` copy through Resend from info@.
  Each creation is audited as `setup_link` (never the link itself). Links work
  once and expire per Supabase (an hour by default); a new link can cancel the
  last, so send the newest. `resolveStaff` refuses view-as sessions.

**The link.** `/api/portal/access` now also takes `type=magiclink` with a `next`
path. `next` must be a same-site `/portal/` path (`lib/portal-next.ts`,
tested): anything else becomes `/portal`, so it can never be an open redirect.
The token is parked in the same httpOnly cookie and only spent when the client
taps Start on `/login/continue`, so a text or email preview opening the link
burns nothing. `set-password` still refuses a magiclink cookie.

**Setup screens** (`/portal/messenger/setup`, one per screen, 19px text,
60px full-width buttons, Back, "Step 2 of 6"):

| Screen | Headline | Button |
|---|---|---|
| Phone | What phone do you have? | iPhone / Android / I use Gmail / Not sure |
| Not sure | Here's how to tell (apple on the back = iPhone) | It's an iPhone / It's an Android |
| iPhone 2 of 6 | Open your Contacts app | I did that |
| iPhone 3 of 6 | Tap Lists | I did that |
| iPhone 4 of 6 | Press and hold All Contacts (then Export) | I did that |
| iPhone 5 of 6 | Tap Done, then Save to Files | I did that |
| iPhone 6 of 6 | Choose the file you just saved | Choose that file |
| Android 2 of 2 | Share your contacts (tap Select all, then Done) | Share my contacts |
| Android, no picker | Google instead, or: Save your contacts to a file | Choose that file |
| Gmail 2 of 2 | Sign in with Google (or "Gmail is coming soon" with phone options) | Connect Google |
| Adding | Adding your contacts (N of M) | none |
| Done | Got it. We found N people. | See who to ask first |

- iPhone pictures are drawn phone screens (`PhoneMock.tsx`), no screenshots or
  Apple artwork. The file is read in the browser and sent in batches.
- Android uses the Contact Picker (`navigator.contacts.select`, Chrome on
  Android only). Results go through `lib/messenger/picker.ts` and the same
  import route as a file, as source `vcf` labelled "Android contacts" (no DB change).
- Google returns to the setup screens (a fixed `messenger_oauth_back=setup`
  cookie, never a URL) and waits up to a minute for the first sync.

**Approve** (`/portal/messenger/approve`): the top 20 unsorted by fit, each with
name, one reason line and the suggested group, all ticked. Tap to untick;
"Looks right, approve" accepts the rest through the bulk sort PATCH (grouped,
100 ids max, `lib/messenger/approve.ts`). "Let me go through them" goes to the
full 25-at-a-time sort. Nobody is messaged.

**On the Sources page:** a set goal shows as one line ("Your goal: ...") with
Edit. "Set up in 2 minutes" is the main button; the source cards stay.

## To go live

1. **Apply the migration** (Supabase project `tncipuxobcbkwkmpcevt`). It is
   additive: new `messenger_*` tables only. **Applied Dec 31 2026.**
2. **Run the database test.** It creates two throwaway clients with fake
   contacts and deletes them. Keys come from Keychain (the legacy JWTs in old
   `.env.local` files were disabled Nov 13 2026):
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://tncipuxobcbkwkmpcevt.supabase.co \
   SUPABASE_SERVICE_ROLE_KEY=$(security find-generic-password -s supabase-key -w) \
   NEXT_PUBLIC_SUPABASE_ANON_KEY=$(security find-generic-password -s supabase-anon-key -w) \
   npm run test:messenger-db
   ```
   **Done Dec 31 2026:** migration applied, 5/5 pass, nothing left behind.
3. **Env on Vercel (podlab-site):**
   - `MESSENGER_TOKEN_KEY`: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
   - `GOOGLE_MESSENGER_CLIENT_ID`, `GOOGLE_MESSENGER_CLIENT_SECRET` (below)
   - `CRON_SECRET` already exists.
   Without the Google vars the Google card says "Coming soon" and uploads still work.
4. **Google Cloud** (a person has to do this; outside approvals set the pace):
   - A *separate* project for development. Unverified apps are capped at 100
     users for the life of the project, and Testing-status sign-ins expire
     after 7 days.
   - OAuth consent screen: scopes `openid`, `email`, `contacts.readonly`,
     `contacts.other.readonly` (sensitive, not restricted: verification, no
     security assessment). Never add `gmail.readonly`/`gmail.metadata`.
   - OAuth client (Web): redirect URI `https://podlablv.com/api/portal/messenger/google/callback`.
   - Verification needs a privacy policy that covers imported contacts and
     Google's Limited Use rules (no ads, no selling, limited human access).
5. **Switch it on** for the first test client from their Manage page.

## Open (Jaxon's questions, handoff §11)

| # | Question | What phase 1 does meanwhile |
|---|---|---|
| 1 | First test customer | Nobody has it on until staff switch it on |
| 2 | First goal | Free text; referrals to local business owners is the planning default |
| 3 | Staff access to a list | Off unless the client turns it on; read-only; every view logged |
| 4 | Included or paid add-on | Per-client switch, so either works. Decide before phase 2 |
| 5 | Where referrals flow | Nothing flows yet (phase 2+) |

## Known limits

- Upload batches must arrive in order (the UI does this). Two tabs uploading at
  once for the same client could create a duplicate person instead of merging.
- Area-code hints cover Nevada only (`AREA_HINTS` in `suggest.ts`).
- One-word names ("Mike") never produce name-match suggestions, on purpose.
- Merges can be undone only by removing the upload that caused them; a per-record
  "unmerge" button is phase 3 (the data model already supports it).
