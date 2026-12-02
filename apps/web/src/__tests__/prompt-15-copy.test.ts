// Fix prompt 15: copy conflicts and polish. Each test failed before the change and passes after it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/i18n/dictionaries/en";

const SRC = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(SRC, rel), "utf8");

/** Every .ts/.tsx file a visitor's page can render text from (tests, admin staff screens and the
 *  English-keyed Yorùbá lookup tables are left out). */
function userFacingFiles(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      return ["__tests__", "admin", "yo-marketing"].includes(name) ? [] : userFacingFiles(p);
    }
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("one payments statement everywhere", () => {
  const files = userFacingFiles();
  const offenders = (re: RegExp) => files.filter((f) => re.test(readFileSync(f, "utf8"))).map((f) => path.relative(SRC, f));

  it("nothing promises card, bank transfer or USSD at checkout", () => {
    expect(offenders(/card, bank transfer or USSD/i)).toEqual([]);
  });

  it("nothing says money is already held in escrow on bookings", () => {
    expect(offenders(/held in escrow upon operator confirmation|Verified escrow terms apply/)).toEqual([]);
  });

  it("the marketplace and how-it-works pages use the shared statement", async () => {
    const { PAYMENTS_STATEMENT } = await import("@/lib/payments-copy");
    expect(PAYMENTS_STATEMENT).toMatch(/Escrow is not live yet/);
    expect(PAYMENTS_STATEMENT).toMatch(/pay the seller or provider directly/);
    for (const f of ["components/screens/open-marketplace.tsx", "components/screens/how-it-works.tsx"]) {
      expect(read(f)).toMatch(/PAYMENTS_STATEMENT/);
    }
  });
});

describe("sign-up and onboarding agree on how long set-up takes", () => {
  it("both say about two minutes", () => {
    expect(en.onboarding.intro).toMatch(/about two minutes/);
    expect(read("components/account/auth-page.tsx")).toMatch(/About two minutes to set up/);
  });
});

describe("full name hint", () => {
  it("does not mention the NIN slip unless the identity-check consent is ticked", () => {
    expect(en.onboarding.fullNameHint).not.toMatch(/NIN/);
    expect(en.onboarding.fullNameHintIdentity).toMatch(/NIN slip/);
    const form = read("components/account/onboarding-form.tsx");
    expect(form).toMatch(/identityConsent \? o\.fullNameHintIdentity : o\.fullNameHint/);
    expect(form).toMatch(/c\.name === "consent_data"/);
  });
});

describe("avatar initials", () => {
  it("are the first letters of the first two words", async () => {
    const { initials } = await import("@/lib/account/initials");
    expect(initials("Quadri Adeyemi Bello")).toBe("QA");
    expect(initials("quadri adeyemi")).toBe("QA");
    expect(initials("  Ọlá  ")).toBe("Ọ");
    expect(initials("")).toBe("C");
  });
});

describe("sticky headers", () => {
  it("are opaque on phones (no see-through background)", () => {
    expect(read("components/ds/app-shell.tsx")).not.toMatch(/sticky top-0 z-30[^"]*bg-surface\/\d+/);
    expect(read("components/ds/site-header.tsx")).not.toMatch(/sticky top-0[^"]*bg-surface-container-lowest\/\d+/);
    expect(read("app/globals.css")).not.toMatch(/\.site-header\[data-scrolled\] \{\s*background-color: color-mix/);
  });
});

describe("saved toasts", () => {
  it('read "Plot saved" and "Crop cycle saved"', () => {
    const ops = read("actions/farm-ops.ts");
    expect(ops).toMatch(/ok\("Plot saved\."\)/);
    expect(ops).toMatch(/ok\("Crop cycle saved\."\)/);
  });
});
