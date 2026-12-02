import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Fix 1 (2 Dec): the assistant's camera button only shows while the ai_photo_diagnosis switch is on.
// (The API refuses photos on its own; see photo-diagnosis-flag.test.ts.)

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

import { AiFarmAssistant } from "@/components/account/ai-farm-assistant";

const FARM = { id: "11111111-1111-4111-8111-111111111111", name: "Iseyin plot", state: "Oyo", zone: "derived_savanna" };

function render(photoDiagnosisEnabled: boolean) {
  return renderToStaticMarkup(
    createElement(AiFarmAssistant, {
      farms: [FARM],
      plots: [],
      cycles: [],
      aiConsentGranted: true,
      photoDiagnosisEnabled,
      lang: "en",
    }),
  );
}

describe("assistant camera button", () => {
  it("is hidden while photo diagnosis is switched off", () => {
    const html = render(false);
    expect(html).not.toContain("crop-photo-upload");
    expect(html).not.toMatch(/upload crop photos|photo diagnosis/i);
  });

  it("is shown while photo diagnosis is switched on", () => {
    const html = render(true);
    expect(html).toContain('id="crop-photo-upload"');
  });
});
