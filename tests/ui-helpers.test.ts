import { describe, expect, it } from "vitest";
import {
  buildWhatsAppShareUrl,
  calculateJobProgressPercent,
  FRIENDLY_PROGRESS_STEPS,
  getFriendlyStepStatus,
  lengthToSceneCount,
} from "@/lib/ui-helpers";
import enMessages from "@/messages/en.json";
import teMessages from "@/messages/te.json";

describe("Phase 5 UI helpers & i18n parity", () => {
  it("maps 15/20/30 s length chips to scene counts", () => {
    expect(lengthToSceneCount(15)).toBe(2);
    expect(lengthToSceneCount(20)).toBe(3);
    expect(lengthToSceneCount(30)).toBe(5);
  });

  it("calculates progress percent and friendly step statuses", () => {
    const stages = [
      { stage: "story" as const, status: "done" as const },
      { stage: "script" as const, status: "done" as const },
      { stage: "backgrounds" as const, status: "running" as const },
      { stage: "tts" as const, status: "pending" as const },
      { stage: "timing" as const, status: "pending" as const },
      { stage: "compose" as const, status: "pending" as const },
      { stage: "mux" as const, status: "pending" as const },
      { stage: "upload" as const, status: "pending" as const },
    ];
    expect(calculateJobProgressPercent(stages)).toBe(30);
    expect(getFriendlyStepStatus(FRIENDLY_PROGRESS_STEPS[0]!, stages)).toBe("done");
    expect(getFriendlyStepStatus(FRIENDLY_PROGRESS_STEPS[2]!, stages)).toBe("running");
    expect(getFriendlyStepStatus(FRIENDLY_PROGRESS_STEPS[3]!, stages)).toBe("pending");
  });

  it("builds safe encoded WhatsApp share links", () => {
    const url = buildWhatsAppShareUrl("తాత కళ్లద్దాలు", "https://example.com/v.mp4");
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("https://example.com/v.mp4");
  });

  it("maintains full Telugu/English key parity with non-empty values", () => {
    const teKeys = Object.keys(teMessages).sort();
    const enKeys = Object.keys(enMessages).sort();
    expect(teKeys).toEqual(enKeys);
    for (const key of teKeys) {
      const teVal = (teMessages as Record<string, unknown>)[key];
      const enVal = (enMessages as Record<string, unknown>)[key];
      if (typeof teVal === "string") {
        expect(teVal.trim().length).toBeGreaterThan(0);
        expect(String(enVal).trim().length).toBeGreaterThan(0);
      }
    }
  });
});
