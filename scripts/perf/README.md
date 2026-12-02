# Performance measurement (fix prompt 16)

Two tools, used before and after every performance change:

1. **Timing logs in the app.** `apps/web/src/lib/perf.ts` writes one line per span, for example
   `{"level":"info","event":"perf","span":"account.load","ms":103,"ok":true}`. Spans today:
   `account.load` (every signed-in page), `auth.claims.action` (every save), `auth.verify_code` and
   `auth.verify_code.profile` (sign-in code check), `onboarding.complete` (onboarding finish).
   Anything over 1.5 s is logged at warn. On Vercel, filter runtime logs by `"event":"perf"` and take
   p50/p95 per `span`.
2. **End-to-end harness** (this folder): the real web app against a local Supabase, with a proxy that
   adds a fixed delay to every request to reproduce the Vercel-to-Supabase round trip.

## Running the harness

```bash
# Local Supabase with an ES256 signing key, like Production (do not commit signing_keys.json)
npx supabase gen signing-key --algorithm ES256 > supabase/signing_keys.json   # wrap the object in [ ]
# set [auth] signing_keys_path = "./signing_keys.json" in supabase/config.toml (locally only)
npx supabase start

node scripts/perf/latency-proxy.mjs --delay 90 &           # +90 ms per Supabase request
cd apps/web
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54400 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable> npx next build
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54400 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable> npx next start -p 3100 &
cd ../..
SUPABASE_SECRET_KEY=<secret> SUPABASE_PUBLISHABLE_KEY=<publishable> node scripts/perf/measure.mjs --runs 15
```

`measure.mjs` creates a throwaway farmer with one farm and five plots, signs in, and times:
the home page a person lands on after the code check, the farms list, a farm page, and
"Add plot" from submit until the new plot is on screen.
