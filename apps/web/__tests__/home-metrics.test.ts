import {
  countChange,
  formatCount,
  formatPercent,
  formatSeconds,
  isoDay,
  periodRanges,
  rankReasons,
  rateChange,
  shortDayLabel
} from "../app/lib/home-metrics";
import { attributeKeyError, attributePatch, contactName, formatContactTime } from "../app/lib/contacts";

describe("home-metrics", () => {
  it("builds the current and previous period in Bangkok days", () => {
    // 2026-11-30 01:00 Bangkok is still 2026-11-29 in UTC.
    const now = new Date("2026-11-29T18:00:00.000Z");
    expect(isoDay(now)).toBe("2026-11-30");
    const ranges = periodRanges(7, now);
    expect(ranges.today).toBe("2026-11-30");
    expect(ranges.yesterday).toBe("2026-11-29");
    expect(ranges.current).toEqual({ from: "2026-11-24", to: "2026-11-30" });
    expect(ranges.previous).toEqual({ from: "2026-11-17", to: "2026-11-23" });
    expect(periodRanges(30, now).current.from).toBe("2026-11-01");
  });

  it("formats counts, rates and seconds", () => {
    expect(formatCount(1234)).toBe("1,234");
    expect(formatCount(null)).toBe("—");
    expect(formatPercent(0.7149)).toBe("71%");
    expect(formatPercent(undefined)).toBe("—");
    expect(formatSeconds(2140, "th")).toBe("2.1 วิ");
    expect(formatSeconds(12400, "en")).toBe("12 s");
    expect(formatSeconds(null, "en")).toBe("—");
  });

  it("compares counts with what came before", () => {
    expect(countChange(184, 169, "vs yesterday")).toBe("+9% vs yesterday");
    expect(countChange(80, 100, "vs yesterday")).toBe("-20% vs yesterday");
    expect(countChange(0, 0, "vs yesterday")).toBe("0 vs yesterday");
    expect(countChange(5, 0, "vs yesterday")).toBeNull();
    expect(countChange(null, 3, "vs yesterday")).toBeNull();
  });

  it("compares rates in points", () => {
    expect(rateChange(0.71, 0.67, "th", "vs ช่วงก่อน")).toBe("+4 จุด vs ช่วงก่อน");
    expect(rateChange(0.6, 0.61, "en", "vs previous period")).toBe("-1 pt vs previous period");
    expect(rateChange(0.5, 0.6, "en", "vs previous period")).toBe("-10 pts vs previous period");
    expect(rateChange(0.5, undefined, "en", "x")).toBeNull();
  });

  it("ranks handoff reasons by share", () => {
    expect(rankReasons({ keyword: 2, low_confidence: 5, media: 0, policy: 2 })).toEqual([
      { reason: "low_confidence", count: 5, share: 5 / 9 },
      { reason: "keyword", count: 2, share: 2 / 9 },
      { reason: "policy", count: 2, share: 2 / 9 }
    ]);
    expect(rankReasons(undefined)).toEqual([]);
  });

  it("labels days for the chart axis", () => {
    expect(shortDayLabel("2026-11-30", "en")).toBe("30 Nov");
    expect(shortDayLabel("not-a-day", "en")).toBe("not-a-day");
  });
});

describe("contacts helpers", () => {
  it("falls back when a contact has no name", () => {
    expect(contactName({ display_name: "  " }, "No name")).toBe("No name");
    expect(contactName({ display_name: "Som" }, "No name")).toBe("Som");
  });

  it("formats times and handles missing values", () => {
    expect(formatContactTime(null, "en")).toBe("—");
    expect(formatContactTime("nope", "en")).toBe("—");
    expect(formatContactTime("2026-11-30T03:00:00.000Z", "en")).toMatch(/30 Nov/);
  });

  it("validates attribute names like the API", () => {
    expect(attributeKeyError("size", "en")).toBeNull();
    expect(attributeKeyError(" ", "en")).toBe("Enter a name");
    expect(attributeKeyError("a.b", "th")).toBe("ห้ามมี . หรือ $");
    expect(attributeKeyError("$x", "en")).toBe("No . or $");
    expect(attributeKeyError("x".repeat(41), "en")).toBe("40 characters max");
  });

  it("sends only changed, new and removed attributes", () => {
    expect(attributePatch({ size: "S", color: "red" }, { size: "M", color: "red", city: "BKK" })).toEqual({
      size: "M",
      city: "BKK"
    });
    expect(attributePatch({ size: "S", old: "x" }, { size: "S" })).toEqual({ old: null });
    expect(attributePatch({ size: "S" }, { size: "S" })).toBeNull();
  });
});
