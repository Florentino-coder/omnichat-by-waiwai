import { render, screen } from "@testing-library/react";
import { HandlerBadge } from "../components/inbox/HandlerBadge";
import { HandoffCard } from "../components/inbox/HandoffCard";
import {
  formatConfidence,
  handoffReasonLabel,
  isAwaitingHuman,
  isMemberAvailability,
  resolveHandler
} from "../app/lib/ai-handler";

describe("ai-handler helpers", () => {
  it("defaults to AI when the handler is missing", () => {
    expect(resolveHandler(undefined)).toBe("AI");
    expect(resolveHandler({})).toBe("AI");
    expect(resolveHandler({ handler: "HUMAN" })).toBe("HUMAN");
  });

  it("only counts open AI handoffs as waiting for a person", () => {
    expect(isAwaitingHuman({ handler: "HUMAN", handoffReason: "keyword", status: "OPEN" })).toBe(true);
    expect(isAwaitingHuman({ handler: "HUMAN", handoffReason: "keyword", status: "RESOLVED" })).toBe(false);
    expect(isAwaitingHuman({ handler: "HUMAN", handoffReason: null })).toBe(false);
    expect(isAwaitingHuman({ handler: "AI", handoffReason: "keyword" })).toBe(false);
    expect(isAwaitingHuman(null)).toBe(false);
  });

  it("formats confidence with two decimals and clamps it", () => {
    expect(formatConfidence(0.856)).toBe("0.86");
    expect(formatConfidence(1.4)).toBe("1.00");
    expect(formatConfidence(-1)).toBe("0.00");
    expect(formatConfidence(null)).toBeNull();
    expect(formatConfidence(Number.NaN)).toBeNull();
  });

  it("labels known reasons and passes unknown ones through", () => {
    expect(handoffReasonLabel("plan_limit", "th")).toBe("เครดิต AI เดือนนี้หมด");
    expect(handoffReasonLabel("plan_limit", "en")).toBe("AI credits for this month ran out");
    expect(handoffReasonLabel("something_new", "en")).toBe("something_new");
    expect(handoffReasonLabel(null, "en")).toBeNull();
  });

  it("recognises availability values", () => {
    expect(isMemberAvailability("ONLINE")).toBe(true);
    expect(isMemberAvailability("BUSY")).toBe(false);
    expect(isMemberAvailability(null)).toBe(false);
  });
});

describe("HandlerBadge", () => {
  it("shows AI with confidence in mono", () => {
    render(<HandlerBadge handler="AI" confidence={0.86} locale="th" />);
    const badge = screen.getByTestId("handler-badge");
    expect(badge).toHaveTextContent("AI·0.86");
    expect(screen.getByText("0.86")).toHaveClass("font-mono");
  });

  it("shows the assignee for human chats", () => {
    render(<HandlerBadge handler="HUMAN" assigneeName="สมชาย" locale="th" />);
    expect(screen.getByTestId("handler-badge")).toHaveTextContent("คน·สมชาย");
  });

  it("shows the role alone when there is no detail", () => {
    render(<HandlerBadge handler="HUMAN" locale="en" size="md" />);
    expect(screen.getByTestId("handler-badge")).toHaveTextContent(/^Human$/);
  });
});

describe("HandoffCard", () => {
  it("shows reason, summary and assignee", () => {
    render(
      <HandoffCard
        reason="max_turns"
        summary="ลูกค้าต้องการเปลี่ยนไซซ์"
        handedOffAt="2026-11-30T03:15:00.000Z"
        assigneeName="สมชาย"
        locale="th"
      />
    );
    const card = screen.getByTestId("handoff-card");
    expect(card).toHaveTextContent("คุยกับ AI ครบจำนวนรอบแล้ว");
    expect(card).toHaveTextContent("ลูกค้าต้องการเปลี่ยนไซซ์");
    expect(card).toHaveTextContent("ส่งให้ สมชาย");
  });

  it("says when there is no summary or assignee", () => {
    render(<HandoffCard reason={null} summary={null} handedOffAt="not a date" locale="en" />);
    const card = screen.getByTestId("handoff-card");
    expect(card).toHaveTextContent("No summary from AI");
    expect(card).toHaveTextContent("Not picked up yet");
  });
});
