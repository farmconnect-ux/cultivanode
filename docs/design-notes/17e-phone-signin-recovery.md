# 17e. Phone sign-in (OTP) and an account recovery/help path

## What already exists
Phone OTP sign-in (`actions/auth.ts`, `PhoneSignInScreen` on mobile), behind the `phone_sign_in`
flag, which needs a working SMS provider in Admin > Integrations. Email OTP works today.

## Gaps this note covers
1. No way out when the code doesn't arrive or the person lost access to their phone/email.
2. No clear help path on the sign-in page.

## Build
- **On the sign-in page:** a "Didn't get a code?" line after 30 seconds with: resend (rate limited
  to 3 per 15 minutes, already enforced by Supabase Auth), "use email instead" / "use phone instead",
  and "I can't get into my account".
- **"I can't get into my account" page** (`/[lang]/sign-in/help`): a short form (name, the phone or
  email they used, a new contact, what happened). It creates a support ticket in the existing
  support desk (`support_tickets`, as in `actions/ecosystem.ts`) with category `account_recovery`. Nothing is changed on the account
  automatically: staff verify the person (field agent, or identity check if they consented) and then
  update the contact in Admin. The page says plainly how long this takes.
- **Abuse:** rate limit per IP and per contact, and the reply
  never says whether an account exists.
- **No SMS provider change** and no flag change by Claude; going live with phone OTP stays Quadri's
  switch.

## Tests
Web: the help form never reveals account existence; rate limit; ticket created with the right kind.

## Open question for Quadri
Which SMS provider will be used (Termii was mentioned)? Only affects copy, not this build.
