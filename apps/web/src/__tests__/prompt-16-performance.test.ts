// Fix prompt 16 (performance). Each test here failed before the change and passes after it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRedirect = vi.fn((url: string): never => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const mockGetUser = vi.fn();
const mockGetClaims = vi.fn();
const mockFrom = vi.fn();

vi.mock("next/navigation", () => ({ redirect: (url: string) => mockRedirect(url) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser, getClaims: mockGetClaims }, from: mockFrom }),
}));

const UID = "11111111-1111-4111-8111-111111111111";
const form = (lang = "en") => {
  const fd = new FormData();
  fd.set("lang", lang);
  return fd;
};
const src = (rel: string) => readFileSync(path.resolve(__dirname, "..", rel), "utf8");

beforeEach(() => {
  vi.clearAllMocks();
  mockGetClaims.mockResolvedValue({ data: { claims: { sub: UID } }, error: null });
  mockGetUser.mockResolvedValue({ data: { user: { id: UID } }, error: null });
});

describe("saves identify the person without a network call to Supabase Auth", () => {
  it("actor() reads the verified token claims and never calls getUser()", async () => {
    const { actor } = await import("@/lib/account/act");
    const { uid } = await actor(form());
    expect(uid).toBe(UID);
    expect(mockGetClaims).toHaveBeenCalledTimes(1);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it("actor() sends a signed-out person to sign-in in their language", async () => {
    mockGetClaims.mockResolvedValue({ data: null, error: { message: "no session" } });
    const { actor } = await import("@/lib/account/act");
    await expect(actor(form("yo"))).rejects.toThrow("NEXT_REDIRECT:/yo/sign-in");
  });

  it("actorWithUser() still fetches the full user for the AI photo gate", async () => {
    const { actorWithUser } = await import("@/lib/account/act");
    const { user } = await actorWithUser(form());
    expect(user.id).toBe(UID);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });
});

describe("pages identify the person without a network call to Supabase Auth", () => {
  it("loadAccount() uses the token claims", async () => {
    mockFrom.mockImplementation((table: string) =>
      table === "profiles"
        ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: UID, onboarded_at: "2026-11-01" } }) }) }) }
        : { select: () => ({ eq: async () => ({ data: [] }) }) },
    );
    const { loadAccount } = await import("@/lib/account/session");
    const account = await loadAccount();
    expect(account?.userId).toBe(UID);
    expect(mockGetClaims).toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it("the proxy session check uses getClaims(), not getUser()", () => {
    const s = src("lib/supabase/session.ts");
    expect(s).toMatch(/auth\.getClaims\(\)/);
    expect(s).not.toMatch(/auth\.getUser\(\)/);
  });
});

describe("fewer background page loads and round trips", () => {
  it("sidebar and shell links do not prefetch whole signed-in pages", () => {
    const s = src("components/ds/app-shell.tsx");
    const navLink = s.slice(s.indexOf("function NavLink"), s.indexOf("function NavLink") + 600);
    expect(navLink).toMatch(/prefetch=\{false\}/);
  });

  it("the account layout reads feature flags alongside its other queries", () => {
    const s = src("app/[lang]/account/layout.tsx");
    expect(s).not.toMatch(/flags=\{await getFlags\(\)\}/);
    expect(s).toMatch(/getFlags\(\),\n\s*\]\)/);
  });

  it("the farm page reads the farm and its records in one round trip", () => {
    const s = src("app/[lang]/account/farms/[id]/page.tsx");
    expect(s).not.toMatch(/await supabase/);
    expect(s.match(/await Promise\.all/g)?.length).toBe(1);
  });
});

describe("timing logs", () => {
  it("timed() logs one perf line with the span name and duration, and passes the result through", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { timed } = await import("@/lib/perf");
    await expect(timed("unit.test", async () => 42)).resolves.toBe(42);
    const line = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    expect(line).toMatchObject({ event: "perf", span: "unit.test", ok: true });
    expect(typeof line.ms).toBe("number");
    log.mockRestore();
  });
});
