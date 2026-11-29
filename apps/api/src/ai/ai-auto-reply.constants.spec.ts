import { AiAutoReplyMode } from "@prisma/client";
import {
  getEscalationKeywordsForMatching,
  getMatchedEscalationKeywords,
  matchesEscalationKeyword,
  passesAutoReplyModeGuard,
  sanitizeAutoReplyText
} from "./ai-auto-reply.constants";

// Moved from ai-auto-reply.service.spec.ts when the auto-reply flow became the Stage 11 agent.
describe("ai-auto-reply constants", () => {
  it("matches escalation keywords case-insensitively", () => {
    expect(matchesEscalationKeyword("ขอคุยกับแอดมินหน่อย", ["แอดมิน"])).toBe(true);
    expect(matchesEscalationKeyword("hello", ["แอดมิน"])).toBe(false);
    expect(getMatchedEscalationKeywords("Call ADMIN now", ["admin", "x"])).toEqual(["admin"]);
  });

  it("uses default keywords only when none were ever stored", () => {
    expect(getEscalationKeywordsForMatching(null).length).toBeGreaterThan(0);
    expect(getEscalationKeywordsForMatching([])).toEqual([]);
  });

  it("applies each auto-reply mode", () => {
    const base = { assignedToMemberId: null, currentHour: 10, businessHourStart: 8, businessHourEnd: 23 };
    expect(passesAutoReplyModeGuard({ ...base, mode: AiAutoReplyMode.OFF })).toBe(false);
    expect(passesAutoReplyModeGuard({ ...base, mode: AiAutoReplyMode.ALWAYS })).toBe(true);
    expect(passesAutoReplyModeGuard({ ...base, mode: AiAutoReplyMode.WHEN_UNASSIGNED })).toBe(true);
    expect(
      passesAutoReplyModeGuard({
        ...base,
        mode: AiAutoReplyMode.WHEN_UNASSIGNED,
        assignedToMemberId: "member-1"
      })
    ).toBe(false);
    expect(passesAutoReplyModeGuard({ ...base, mode: AiAutoReplyMode.OFF_HOURS_ONLY })).toBe(false);
    expect(
      passesAutoReplyModeGuard({ ...base, mode: AiAutoReplyMode.OFF_HOURS_ONLY, currentHour: 2 })
    ).toBe(true);
  });

  it("strips markdown from replies", () => {
    expect(sanitizeAutoReplyText("**สวัสดี** ## ค่ะ")).toBe("สวัสดี ค่ะ");
  });
});
