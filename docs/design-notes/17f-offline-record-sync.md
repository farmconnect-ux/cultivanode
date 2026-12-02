# 17f. Offline sync for record entry (spec only)

Status: **spec, not to be built until approved.** Supersedes the "Rules for the build" in
`docs/OFFLINE_SYNC.md` for record entry; PR #55's outbox (feed decisions) is the base.

## Scope (first release)
Records a farmer or agent types in the field on the phone: crop observations (scouting, no photo AI),
operation completed/notes, stock movements (use only), livestock events, field visit notes.
**Out of scope:** money (payments, orders, Farm Books edits), farm/plot creation, anything that
needs a server decision. Those stay online-only and say so.

## Queue
- Each entry is written first to the on-device encrypted store (existing `encrypted-storage.ts`)
  with `local_id` (uuid v7), `kind`, `payload`, `farm_id`, `created_at`, `device_id`, `attempts`,
  `last_error`, `status` (queued, sending, synced, needs_attention).
- The UI shows queued items with a small "Waiting to send" badge and a count on the home screen.

## Sending and retry
- Sends when the app is in the foreground and online, oldest first, one at a time per farm.
- Backoff 5s, 30s, 2m, 10m, then every 30m; after 10 failures the item becomes `needs_attention`.
- Each server write is an idempotent RPC keyed by `local_id` (`client_ref` unique column per table),
  so a resend after a timeout never duplicates a row.

## Conflict rules
- **Append-only records** (observations, livestock events, visit notes): no conflict; server keeps all.
- **Stock use:** the server re-checks stock; if it would go negative the entry is stored as
  `needs_attention` with "Stock was lower than you thought" and the farmer chooses to keep it
  (records a shortfall) or discard it.
- **Operation status:** last-writer-wins by `occurred_at` (device time, clamped to server time);
  a "completed" never goes back to "pending" from an older device entry.
- **Access lost** (farm removed, role changed): entry becomes `needs_attention`, never silently dropped.
- Server-side RLS and validation apply to every synced write; the server is the source of truth.

## Migration (when built)
Additive `client_ref text unique` on the in-scope tables, plus `record_offline_entry(kind, payload,
client_ref)` RPC that dispatches to the existing write paths.

## Tests (when built)
Duplicate resend creates one row; stock conflict path; access-lost path; order preserved per farm.
