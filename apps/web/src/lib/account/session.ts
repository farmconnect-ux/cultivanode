import { redirect } from "next/navigation";
import { cache } from "react";
import type { Locale } from "@/i18n/config";
import { timed } from "@/lib/perf";
import { createClient } from "@/lib/supabase/server";

export type AccountProfile = {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  state: string | null;
  lga: string | null;
  preferred_language: "en" | "yo" | "pcm";
  verification_tier: number;
  account_type: "individual" | "business";
  onboarded_at: string | null;
  suspended_at: string | null;
  suspended_reason: string | null;
};

export type Account = {
  userId: string;
  profile: AccountProfile;
  roles: { role: string; provider_type: string | null }[];
  isFarmer: boolean;
  isAgent: boolean;
  /** Buys on the marketplace. */
  isCustomer: boolean;
  /** Holds only the customer role: sees orders, messages and account settings, nothing farm-related. */
  isCustomerOnly: boolean;
  /** Machinery owner (equipment listings). */
  isOwner: boolean;
  /** Approved service types (service listings). */
  serviceTypes: string[];
  orgIds: string[];
};

/** The signed-in person with profile and roles, once per request (layout and page share it). */
// Fix prompt 16: identity from the locally verified token (`getClaims`), not a network call to Auth on every page.
export const loadAccount = cache(async (): Promise<Account | null> => timed("account.load", async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const uid = data?.claims?.sub;
  if (!uid) return null;
  const [{ data: profile }, { data: roles }, { data: orgs }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, phone, email, state, lga, preferred_language, verification_tier, account_type, onboarded_at, suspended_at, suspended_reason")
      .eq("id", uid)
      .maybeSingle(),
    supabase.from("user_roles").select("role, provider_type").eq("profile_id", uid),
    supabase.from("org_members").select("organization_id").eq("profile_id", uid),
  ]);
  if (!profile) return null;
  const held = roles ?? [];
  return {
    userId: uid,
    profile: profile as AccountProfile,
    roles: held,
    isFarmer: held.some((r) => r.role === "crop_farmer" || r.role === "animal_farmer"),
    isAgent: held.some((r) => r.role === "field_agent"),
    isCustomer: held.some((r) => r.role === "customer"),
    isCustomerOnly: held.length > 0 && held.every((r) => r.role === "customer"),
    isOwner: held.some((r) => r.role === "machinery_owner"),
    serviceTypes: held.filter((r) => r.role === "service_provider" && r.provider_type).map((r) => r.provider_type as string),
    orgIds: (orgs ?? []).map((o) => o.organization_id),
  };
}));

/** Where a marketplace-only customer lands in the account area. */
export const customerHome = (lang: Locale) => `/${lang}/account/marketplace/orders`;

/**
 * For account pages: signed in and set up, or a redirect to sign-in / onboarding.
 * Pages are closed to marketplace-only customers unless they pass `{ customer: true }`
 * (their orders, messages, notifications and account settings).
 */
export async function requireAccount(lang: Locale, opts: { customer?: boolean } = {}): Promise<Account> {
  const account = await loadAccount();
  if (!account) redirect(`/${lang}/sign-in`);
  if (!account.profile.onboarded_at) redirect(`/${lang}/onboarding`);
  if (account.isCustomerOnly && !opts.customer) redirect(customerHome(lang));
  return account;
}
