# 17c. Operations plan with reminders and cost lines to the books

## What the farmer gets
- On the crop cycle page, the operations plan lists each job with its date.
- A reminder (in-app notification, plus phone push/email when those channels are on) **3 days
  before** and **on the day** of planting and of each scheduled operation.
- On each operation, optional "Cost lines" (item, amount in naira, paid to). When the operation is
  marked done, each cost line is posted once to Farm Books as an expense.

## What already exists
`crop_cycle_operations` (scheduled_date, status, required_inputs, actual_cost_kobo), the alerts
scheduler (`private.run_scheduled_task`, PR #32/#50/#58) with upcoming/overdue alerts, quiet hours,
`notifications`, and farm finance records.

## Build
- **Reminders:** a new scheduler task `operation_reminders` (daily 06:00 Africa/Lagos) that inserts
  one notification per operation per offset (`-3d`, `0d`), idempotent on
  `(operation_id, offset)` via a small `operation_reminders_sent` table. It respects quiet hours and
  the farmer's channel preferences. `run_scheduled_task` is redefined with all its existing branches
  (latest copy in 20261130000800).
- **Cost lines:** new table `crop_operation_cost_lines (id, operation_id, label, amount_kobo,
  payee, posted_expense_id)`. On completion, an RPC posts each unposted line to the farm expense
  table (`farm_financial_transactions`) with category from the operation type (Inputs, Labour, Machinery) and stores
  `posted_expense_id`, so re-running posts nothing twice. Stock items used still go through the
  existing PR-6b stock movement path; cost lines are for cash costs only, so nothing is counted twice.
- Migration is additive (two tables, one RPC, one scheduler branch).

## Tests
pgTAP: reminder inserted once at -3d and 0d, not again; quiet hours respected; cost lines post once;
RLS for both tables. Web: form validation.

## Open question for Quadri
Should reminders also go out by SMS? Proposed: not until the SMS provider is live and priced.
