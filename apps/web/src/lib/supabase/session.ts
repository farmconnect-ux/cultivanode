import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@cultivanode/shared";
import { supabaseEnv } from "./env";

/**
 * Refreshes the Supabase session cookie on signed-in areas (the admin console for now) and
 * sends signed-out visitors to the sign-in page. Public website pages never run this, so they stay static.
 */
export async function updateSession(request: NextRequest, signInPath: string): Promise<NextResponse> {
  const { url, key } = supabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getClaims() refreshes an expired session and verifies the token's signature against the project's
  // published signing key, so a forged or expired cookie never passes. With asymmetric keys (Production
  // uses ES256) this needs no call to Supabase Auth; with a shared secret it asks Auth, like getUser().
  // Fix prompt 16: this runs before every account page, prefetch and save, so the saved round trip counts.
  const { data } = await supabase.auth.getClaims();
  const onSignIn = request.nextUrl.pathname === signInPath;
  if (!data?.claims?.sub && !onSignIn) {
    const to = request.nextUrl.clone();
    to.pathname = signInPath;
    to.search = "";
    return NextResponse.redirect(to);
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
