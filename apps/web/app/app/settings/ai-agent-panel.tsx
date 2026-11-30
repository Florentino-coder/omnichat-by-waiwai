"use client";

import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@omnichat/ui";
import { apiFetch } from "../../lib/api-client";
import { formatConfidence, handoffReasonLabel } from "../../lib/ai-handler";
import type { Locale } from "../../lib/i18n";

export const AI_AGENT_TOOLS = [
  "add_tag",
  "update_customer",
  "verify_slip",
  "search_knowledge",
  "close_conversation",
  "handoff"
] as const;

export type AiAgentTool = (typeof AI_AGENT_TOOLS)[number];

const TOOL_LABELS: Record<AiAgentTool, Record<Locale, { name: string; detail: string }>> = {
  add_tag: {
    th: { name: "ติด tag", detail: "ใช้ tag ที่มีอยู่แล้วเท่านั้น" },
    en: { name: "Add tags", detail: "Existing tags only" }
  },
  update_customer: {
    th: { name: "บันทึกข้อมูลลูกค้า", detail: "เบอร์ อีเมล และข้อมูลที่ลูกค้าบอก ไม่ทับค่าที่คนแก้ใน 24 ชม." },
    en: { name: "Save customer details", detail: "Phone, email and details the customer shares; never overwrites edits from the last 24 h" }
  },
  verify_slip: {
    th: { name: "ตรวจสลิป", detail: "ต้องเปิดการตอบรับสลิปอัตโนมัติก่อน" },
    en: { name: "Check slips", detail: "Needs slip auto-acknowledge on" }
  },
  search_knowledge: {
    th: { name: "ค้นคลังความรู้", detail: "อ่านอย่างเดียว" },
    en: { name: "Search knowledge", detail: "Read only" }
  },
  close_conversation: {
    th: { name: "ปิดแชท", detail: "เฉพาะเมื่อลูกค้ายืนยันว่าเรียบร้อยแล้ว" },
    en: { name: "Close chats", detail: "Only after the customer confirms" }
  },
  handoff: {
    th: { name: "ส่งต่อให้คน", detail: "พร้อมสรุปเหตุผลให้ทีม" },
    en: { name: "Hand off to a person", detail: "With a summary for the team" }
  }
};

const settingsSchema = z.object({
  aiAgentName: z.string().trim().min(1).max(50),
  aiAgentPersona: z.string().max(2000),
  aiMaxTurnsBeforeHandoff: z.number().int().min(1).max(50),
  aiHandBackAfterMinutes: z.number().int().min(0).max(1440),
  aiDebounceSeconds: z.number().int().min(0).max(60),
  aiEnabledTools: z.array(z.enum(AI_AGENT_TOOLS)),
  aiHandoffMessage: z.string().max(500)
});

export type AiAgentSettingsValues = z.infer<typeof settingsSchema>;

type AiAgentSettingsResponse = Partial<Omit<AiAgentSettingsValues, "aiAgentPersona">> & {
  aiAgentPersona?: string | null;
  enableAiAutoReply?: boolean;
  aiAutoReplyConfidenceThreshold?: number;
  availableTools?: string[];
};

type AiAgentTestResult = {
  reply: string | null;
  confidence: number | null;
  wouldSend: boolean;
  wouldHandOff: string | null;
  toolCalls: Array<{ name: string }>;
  provider?: string;
  latencyMs?: number;
};

const DEFAULTS: AiAgentSettingsValues = {
  aiAgentName: "น้องไว",
  aiAgentPersona: "",
  aiMaxTurnsBeforeHandoff: 8,
  aiHandBackAfterMinutes: 30,
  aiDebounceSeconds: 4,
  aiEnabledTools: [...AI_AGENT_TOOLS],
  aiHandoffMessage: ""
};

function isTool(value: string): value is AiAgentTool {
  return (AI_AGENT_TOOLS as readonly string[]).includes(value);
}

function toFormValues(data: AiAgentSettingsResponse): AiAgentSettingsValues {
  return {
    aiAgentName: data.aiAgentName ?? DEFAULTS.aiAgentName,
    aiAgentPersona: data.aiAgentPersona ?? "",
    aiMaxTurnsBeforeHandoff: data.aiMaxTurnsBeforeHandoff ?? DEFAULTS.aiMaxTurnsBeforeHandoff,
    aiHandBackAfterMinutes: data.aiHandBackAfterMinutes ?? DEFAULTS.aiHandBackAfterMinutes,
    aiDebounceSeconds: data.aiDebounceSeconds ?? DEFAULTS.aiDebounceSeconds,
    aiEnabledTools: (data.aiEnabledTools ?? DEFAULTS.aiEnabledTools).filter(isTool),
    aiHandoffMessage: data.aiHandoffMessage ?? ""
  };
}

const fieldClass =
  "w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-light focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";
const numberFieldClass = `${fieldClass} font-mono tabular-nums`;

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 border-t border-border pt-6 first:border-t-0 first:pt-0">
      <div className="space-y-1">
        <h3 className="text-base font-medium text-foreground">{title}</h3>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function FieldError({ message }: { message?: string }) {
  return message ? <p className="text-xs text-danger">{message}</p> : null;
}

export function AiAgentPanel({ locale }: { locale: Locale }) {
  const th = locale === "th";
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "error">("idle");
  const [availableTools, setAvailableTools] = useState<AiAgentTool[]>([...AI_AGENT_TOOLS]);
  const [autoReplyOn, setAutoReplyOn] = useState<boolean | null>(null);
  const [threshold, setThreshold] = useState<number | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting, isDirty }
  } = useForm<AiAgentSettingsValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: DEFAULTS
  });

  useEffect(() => {
    let active = true;
    apiFetch<AiAgentSettingsResponse>("/api/v1/ai/agent/settings")
      .then((data) => {
        if (!active || !data) return;
        reset(toFormValues(data));
        if (Array.isArray(data.availableTools)) {
          setAvailableTools(data.availableTools.filter(isTool));
        }
        setAutoReplyOn(typeof data.enableAiAutoReply === "boolean" ? data.enableAiAutoReply : null);
        setThreshold(typeof data.aiAutoReplyConfidenceThreshold === "number" ? data.aiAutoReplyConfidenceThreshold : null);
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(error instanceof Error ? error.message : th ? "โหลดการตั้งค่า AI Agent ไม่สำเร็จ" : "Could not load AI Agent settings");
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reset, th]);

  const enabledTools = watch("aiEnabledTools");

  function toggleTool(tool: AiAgentTool, checked: boolean): void {
    const next = checked ? [...new Set([...enabledTools, tool])] : enabledTools.filter((item) => item !== tool);
    setValue("aiEnabledTools", next, { shouldDirty: true });
  }

  async function onSubmit(values: AiAgentSettingsValues): Promise<void> {
    setSaveState("idle");
    try {
      const saved = await apiFetch<AiAgentSettingsResponse>("/api/v1/ai/agent/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values)
      });
      reset(saved ? toFormValues(saved) : values);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">{th ? "กำลังโหลด AI Agent" : "Loading AI Agent"}</p>;
  }

  if (loadError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {loadError}
      </p>
    );
  }

  return (
    <div className="space-y-8">
      {autoReplyOn === false ? (
        <p data-testid="ai-agent-off-notice" className="rounded-md border border-border bg-secondary px-4 py-3 text-sm text-foreground">
          {th
            ? "AI ยังไม่ตอบลูกค้าเอง เปิด \"AI ตอบอัตโนมัติ\" ในการตั้งค่า AI ด้านล่างก่อน"
            : "AI is not replying to customers yet. Turn on auto reply in the AI settings below"}
        </p>
      ) : null}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-8" aria-label="AI Agent settings">
        <Section title={th ? "ตัวตน" : "Identity"} hint={th ? "ชื่อและบุคลิกที่ลูกค้าเห็น" : "The name and voice customers see"}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="text-foreground">{th ? "ชื่อ AI" : "AI name"}</span>
              <input {...register("aiAgentName")} className={fieldClass} />
              <FieldError message={errors.aiAgentName ? (th ? "ใส่ชื่อ 1-50 ตัวอักษร" : "Use 1-50 characters") : undefined} />
            </label>
          </div>
          <label className="block space-y-1.5 text-sm">
            <span className="text-foreground">{th ? "บุคลิกและวิธีพูด" : "Persona"}</span>
            <textarea
              {...register("aiAgentPersona")}
              rows={4}
              className={fieldClass}
              placeholder={th ? "เช่น สุภาพ เป็นกันเอง ลงท้ายด้วยค่ะ" : "For example: polite, friendly, short answers"}
            />
            <FieldError message={errors.aiAgentPersona ? (th ? "ไม่เกิน 2000 ตัวอักษร" : "2000 characters max") : undefined} />
          </label>
        </Section>

        <Section title={th ? "ทำอะไรได้บ้าง" : "What AI can do"} hint={th ? "ปิดเครื่องมือที่ไม่อยากให้ AI ใช้เอง" : "Turn off actions AI should not take on its own"}>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {availableTools.map((tool) => {
              const label = TOOL_LABELS[tool][locale];
              const id = `ai-tool-${tool}`;
              return (
                <li key={tool} className="flex items-start gap-3 px-4 py-3">
                  <input
                    id={id}
                    type="checkbox"
                    checked={enabledTools.includes(tool)}
                    onChange={(event) => toggleTool(tool, event.target.checked)}
                    className="mt-1 h-4 w-4 accent-[var(--primary)]"
                  />
                  <label htmlFor={id} className="min-w-0 text-sm">
                    <span className="block text-foreground">{label.name}</span>
                    <span className="block text-muted-foreground">{label.detail}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </Section>

        <Section
          title={th ? "เมื่อไหร่ต้องส่งต่อ" : "When to hand off"}
          hint={
            threshold != null
              ? th
                ? `AI ส่งต่อเมื่อความมั่นใจต่ำกว่า ${formatConfidence(threshold)} (ตั้งในการตั้งค่า AI)`
                : `AI hands off below ${formatConfidence(threshold)} confidence (set in AI settings)`
              : undefined
          }
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="space-y-1.5 text-sm">
              <span className="text-foreground">{th ? "คุยได้สูงสุด (รอบ)" : "Max AI turns"}</span>
              <input type="number" {...register("aiMaxTurnsBeforeHandoff", { valueAsNumber: true })} className={numberFieldClass} />
              <FieldError message={errors.aiMaxTurnsBeforeHandoff ? "1-50" : undefined} />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-foreground">{th ? "คืนให้ AI ถ้าไม่มีคนรับ (นาที)" : "Hand back if unpicked (min)"}</span>
              <input type="number" {...register("aiHandBackAfterMinutes", { valueAsNumber: true })} className={numberFieldClass} />
              <FieldError message={errors.aiHandBackAfterMinutes ? (th ? "0-1440, 0 คือไม่คืน" : "0-1440, 0 turns it off") : undefined} />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-foreground">{th ? "รอข้อความต่อ (วินาที)" : "Wait for more messages (s)"}</span>
              <input type="number" {...register("aiDebounceSeconds", { valueAsNumber: true })} className={numberFieldClass} />
              <FieldError message={errors.aiDebounceSeconds ? "0-60" : undefined} />
            </label>
          </div>
          <label className="block space-y-1.5 text-sm">
            <span className="text-foreground">{th ? "ข้อความถึงลูกค้าตอนส่งต่อ" : "Message to the customer on handoff"}</span>
            <textarea
              {...register("aiHandoffMessage")}
              rows={2}
              className={fieldClass}
              placeholder={th ? "ขอส่งต่อให้เจ้าหน้าที่นะคะ รอสักครู่ค่ะ" : "Passing you to our team, one moment please"}
            />
            <FieldError message={errors.aiHandoffMessage ? (th ? "ไม่เกิน 500 ตัวอักษร" : "500 characters max") : undefined} />
          </label>
        </Section>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isSubmitting || !isDirty}>
            {isSubmitting ? (th ? "กำลังบันทึก" : "Saving") : th ? "บันทึก" : "Save"}
          </Button>
          {saveState === "saved" ? (
            <p role="status" className="text-sm text-success">
              {th ? "บันทึกแล้ว" : "Saved"}
            </p>
          ) : null}
          {saveState === "error" ? (
            <p role="alert" className="text-sm text-danger">
              {th ? "บันทึกไม่สำเร็จ" : "Could not save"}
            </p>
          ) : null}
        </div>
      </form>

      <AiAgentSandbox locale={locale} />
    </div>
  );
}

function AiAgentSandbox({ locale }: { locale: Locale }) {
  const th = locale === "th";
  const [message, setMessage] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<AiAgentTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runTest(): Promise<void> {
    const trimmed = message.trim();
    if (!trimmed) return;
    setIsRunning(true);
    setError(null);
    setResult(null);
    try {
      const data = await apiFetch<AiAgentTestResult>("/api/v1/ai/agent/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed.slice(0, 1000) })
      });
      setResult(data);
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : th ? "ลองไม่สำเร็จ" : "Test failed");
    } finally {
      setIsRunning(false);
    }
  }

  const confidence = formatConfidence(result?.confidence);

  return (
    <Section
      title={th ? "ลองคุยกับ AI" : "Try the AI"}
      hint={th ? "ไม่ส่งถึงลูกค้าและไม่ทำงานจริง ใช้ 1 เครดิตต่อครั้ง" : "Nothing is sent and no action runs. Uses 1 credit per try"}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          aria-label={th ? "ข้อความทดสอบ" : "Test message"}
          value={message}
          maxLength={1000}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void runTest();
            }
          }}
          placeholder={th ? "เช่น ร้านเปิดกี่โมง" : "For example: what time do you open"}
          className={fieldClass}
        />
        <Button type="button" onClick={() => void runTest()} disabled={isRunning || !message.trim()}>
          {isRunning ? (th ? "กำลังถาม" : "Asking") : th ? "ถาม" : "Ask"}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {result ? (
        <div data-testid="ai-agent-test-result" className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="text-foreground">
              {result.wouldHandOff
                ? th
                  ? "จะส่งต่อให้คน"
                  : "Would hand off"
                : result.wouldSend
                  ? th
                    ? "จะตอบลูกค้า"
                    : "Would reply"
                  : th
                    ? "จะไม่ตอบ"
                    : "Would not reply"}
            </span>
            {confidence ? <span className="font-mono tabular-nums">{th ? "ความมั่นใจ" : "Confidence"} {confidence}</span> : null}
            {result.latencyMs != null ? <span className="font-mono tabular-nums">{result.latencyMs} ms</span> : null}
          </div>
          {result.reply ? <p className="whitespace-pre-line text-sm leading-6 text-foreground">{result.reply}</p> : null}
          {result.wouldHandOff ? (
            <p className="text-sm text-muted-foreground">{handoffReasonLabel(result.wouldHandOff, locale)}</p>
          ) : null}
          {result.toolCalls.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {th ? "เครื่องมือที่จะใช้" : "Would use"}:{" "}
              <span className="font-mono">{result.toolCalls.map((call) => call.name).join(", ")}</span>
            </p>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}
