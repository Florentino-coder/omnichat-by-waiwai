# แผน AI-First Redesign — Chat-Wai (OmniChat SaaS)

> สถานะ: **Draft — รอ founder approve** (ยังไม่มีการแก้โค้ด)
> วันที่: 2026-11-29
> ขอบเขต: ปรับ UX ของ Stage 1–4 ให้แต่ละ role ใช้งานต่างกัน + Stage 11 Full AI Agent + ปรับ Super Owner Console
> อ้างอิง: `AGENTS.md`, `docs/roadmap/codex-first-master-plan.md`, `docs/security/permission-matrix.md`

---

## 0. เป้าหมาย

1. **AI ตอบลูกค้าเองเป็นค่าเริ่มต้น** คนเข้ามาเฉพาะแชทที่ AI ส่งต่อ (handoff)
2. **แต่ละ role เห็นระบบไม่เหมือนกัน** Owner คุมภาพรวม Agent จัดการคิวที่ AI ส่งต่อ QC/Viewer ดูคุณภาพและรายงาน
3. **Super Owner Console แยกจากฝั่งลูกค้าชัดเจน** ทั้งหน้าตาและเมนู
4. **ดีไซน์มีเอกลักษณ์ของตัวเอง** เลิกใช้ gradient, glow, glass และ emoji

### ตัวชี้วัดความสำเร็จ

| Metric | เป้า | วัดจาก |
|---|---|---|
| AI resolution rate (แชทที่ AI ปิดได้เองโดยไม่มีคน) | ≥ 60% ใน 4 สัปดาห์แรกของ dogfood | `AiAgentRun.outcome` |
| Handoff ที่มีสรุปเหตุผล | 100% | `Conversation.handoffSummary` ไม่เป็น null |
| เวลาตอบครั้งแรก (AI) | p95 < 15 วินาที | `AiAgentRun.latencyMs` |
| ข้อความหาย/ตอบซ้ำ | 0 | idempotency key `inboundMessageId` |
| Coverage | > 80% | `pnpm test:cov` |

---

## 1. สภาพระบบปัจจุบัน (ผล audit)

### 1.1 AI

| มีแล้ว | ไฟล์ |
|---|---|
| โหมด `OFF` / `WHEN_UNASSIGNED` / `ALWAYS` / `OFF_HOURS_ONLY` | `apps/api/src/ai/ai-auto-reply.constants.ts` |
| Confidence threshold (default 0.80) + escalate | `apps/api/src/ai/ai-auto-reply.service.ts` |
| Escalation keywords, policy blocked topics, guardrail | `ai-guardrail.service.ts`, `ai-policy.service.ts` |
| RAG จาก knowledge + ประวัติแชท 15 ข้อความ | `ai-reply-generator.service.ts` |
| Provider: Gemini (default), OpenAI | `ai-llm.util.ts`, `common/llm/*` |
| AuditAction: `AI_AUTO_REPLY_SENT/SKIPPED/ESCALATED/FAILED`, `AI_POLICY_BLOCKED` | `prisma/schema.prisma` |
| Webhook ผ่าน BullMQ `line-webhooks` (มี inline fallback) | `line/line-webhook-queue.service.ts` |

| ปัญหา / ที่ยังขาด | ผลกระทบ |
|---|---|
| AI ตอบ**ภายใน job ของ webhook** (`line-webhook.service.ts:366`) | ถ้า job retry อาจตอบลูกค้าซ้ำ และ LLM ที่ช้าทำให้ job ข้อความอื่นช้าตาม |
| ไม่มี idempotency ต่อ `inboundMessageId` | เสี่ยงตอบซ้ำ |
| AI อ่านเฉพาะ `lineMessage.text` | รูป สลิป และ sticker ไม่มีใครตอบ |
| ไม่มีสถานะว่าใครดูแลแชท (AI / คน) | Agent ไม่รู้ว่าแชทไหนต้องเข้าไปดู และ AI อาจตอบทับคน |
| AI ทำได้แค่ตอบข้อความ | ติด tag, อัปเดตข้อมูลลูกค้า, เช็คสลิป, ปิดแชท และ handoff พร้อมสรุป ทำไม่ได้ |
| ลูกค้าส่งข้อความมาติดกันหลายข้อความ AI ตอบทีละข้อความ | ได้คำตอบซ้ำหรือขัดกันเอง |
| ไม่มี metric ผลงาน AI | Owner ไม่รู้ว่า AI ช่วยได้แค่ไหน |

### 1.2 UI

| จุด | ปัญหา |
|---|---|
| `apps/web/app/app/layout.tsx` | เมนูมีแต่ไอคอน (`w-14`) ไม่มีชื่อ ไม่บอกว่าอยู่หน้าไหน และทุก role ใช้ shell เดียวกัน |
| header | "Chat-Wai / By Florentino." ไม่มีชื่อ workspace ไม่มี plan ไม่มีสถานะ agent และปุ่มภาษาใช้ emoji 🌐 |
| ไม่มีหน้า Home | Owner เข้าระบบแล้วไม่เห็นภาพรวม |
| ไม่มีหน้า Contacts | API `customers` มีแล้ว แต่ข้อมูลลูกค้าอยู่ใน panel ของ inbox อย่างเดียว |
| `/app/settings` | ทุกอย่างอยู่หน้าเดียว (channel, AI, workflow, account) |
| `apps/web/app/super-admin/page.tsx` | gradient `from-[#F7F7FA] to-[#EBEBFF]`, blob เบลอ 2 วง, logo ไล่สี `#4636D7 → #8B5CF6` + เงา indigo, header `backdrop-blur`, pill "Console", `font-bold` และ `rounded-xl` ทุกจุด, `transition-all`, เมนูเป็นปุ่มบน header |

---

## 2. Design Direction

- **Product:** ร้านค้าไทยให้ AI ตอบลูกค้าใน LINE และคนเข้ามาช่วยเฉพาะเคสที่ AI ไม่แน่ใจ
- **Character:** ใจเย็น ตอบไว รู้ว่าเมื่อไหร่ต้องเรียกคน
- **World:** เคาน์เตอร์หน้าร้าน มีใบเสร็จ ตรายาง และกองแชทที่จัดเรียงไว้แล้ว
- **Moments:**
  - Owner Home: กราฟ "AI ปิดเอง vs ส่งต่อคน" รายวัน
  - Agent: การ์ดสรุปเหตุผลที่ AI ส่งต่อ แสดงบนแชท
- **Signature:** ป้ายบอกว่าใครดูแลแชท `AI · 0.86` / `คน · สมชาย` (ตัวเลขเป็น mono) แสดงทุกแชท ทุกหน้า และอยู่ตำแหน่งเดิมเสมอ

### 2.1 Tokens

| Token | Tenant app | Super Owner |
|---|---|---|
| Surface | warm graphite light: `#FAFAF9` / `#FFFFFF` / `#F4F4F2` | graphite dark: `#141415` / `#1C1C1E` / `#242426` |
| Text primary / secondary / muted | `#1C1B19` / `#57534E` / `#8A857F` | `#F2F2F0` / `#B4B2AD` / `#7C7A76` |
| Border | text primary ที่ 8% | text primary ที่ 8% |
| Accent | เขียวหมึก `#0F6B4F` (text on accent ผ่าน 4.5:1) | อำพัน `#C98A1B` (ใช้เป็น selection และตัวเลขสำคัญเท่านั้น primary button เป็น off-white) |
| Semantic | success `#2F7D4F`, warning `#B7791F`, danger `#B4372F` (โทนลด) | เหมือนกัน |
| Font | IBM Plex Sans Thai (UI) + IBM Plex Mono (ตัวเลข, confidence, meta) | เหมือนกัน |
| Weight | 400 / 500, 600 ใช้น้อยมาก | เหมือนกัน |
| Radius | control 8, card 12, panel 16 | เหมือนกัน |
| Spacing | grid 4px; nav row 36, gap 2; card padding 20 | เหมือนกัน |
| Motion | `transition-colors` 120ms, `cubic-bezier(0.2,0,0,1)`, ห้าม `transition-all` และห้าม pulse ในสิ่งที่ไม่ live | เหมือนกัน |
| Icon | lucide 16px stroke 1.5 สีตาม text role | เหมือนกัน |

> ต้องขออนุมัติ: font IBM Plex Sans Thai / Mono โหลดผ่าน `next/font/google` ไม่ต้องเพิ่ม npm dependency แต่เป็นการเปลี่ยน brand

### 2.2 Shell

```
┌───────────────┬──────────────────────────────────────────────┐
│ Chat-Wai      │ ร้านขนมบ้านสวน ▾   Pro · 3,120/5,000 AI      │
│               │                       ● Online ▾   TH  [avatar]│
│ แชท           ├──────────────────────────────────────────────┤
│  หน้าแรก      │                                              │
│  Inbox   12   │                 content                      │
│  ลูกค้า        │                                              │
│ AI            │                                              │
│  AI Agent     │                                              │
│  คลังความรู้   │                                              │
│ ...           │                                              │
└───────────────┴──────────────────────────────────────────────┘
 sidebar 248px (พับเหลือ 56px ได้, จำค่าใน localStorage)
```

- ชื่อกลุ่มเมนูเป็น sentence case, ห่างเมนูกลุ่มบน 24 และห่างเมนูในกลุ่มตัวเอง 8
- เมนู active: พื้น `#F4F4F2` + hairline ไม่มี glow
- ตัวเลขในเมนู (เช่น Inbox 12) เป็นตัวเลข mono สี muted ไม่ใช่ pill
- sidebar ของ Super Owner ใช้โทนมืดและติดคำว่า "Platform" ที่ header

---

## 3. เมนูและหน้าแรกตาม role

| Role | หน้าแรก | กลุ่มเมนู |
|---|---|---|
| OWNER | `/app/home` | **แชท:** หน้าแรก, Inbox, ลูกค้า · **AI:** AI Agent, คลังความรู้, Scenario · **การตลาด:** Broadcast · **ร้าน:** ทวนสอบสลิป · **รายงาน:** Reports, QA · **Workspace:** ทีม, ช่องทาง, Plan & usage, ตั้งค่า, Audit log |
| ADMIN | `/app/home` | เหมือน OWNER แต่ไม่มี Plan & usage |
| AGENT | `/app/inbox?view=handoff` | **แชท:** Inbox (แท็บ ส่งต่อให้ฉัน / ยังไม่มีคนรับ / ทั้งหมด), ลูกค้า · **เครื่องมือ:** Quick replies, คลังความรู้ (อ่านอย่างเดียว) |
| QC | `/app/qa` | QA, Reports, Inbox (อ่านอย่างเดียว) |
| VIEWER | `/app/reports` | Reports |
| SUPER OWNER | `/super-admin` | Overview, Tenants, Plans, AI & cost, Integrations, Backups, Security |

- คอนฟิกเมนูย้ายไปไว้ใน `apps/web/app/lib/nav-config.ts` ไฟล์เดียว อ่าน role แล้ว render ได้เลย
- เช็คสิทธิ์ใน frontend ใช้ `settings-rbac.ts` ที่มีอยู่ และ backend ต้องมี `RolesGuard` ทุก route เสมอ (ซ่อนเมนูไม่นับเป็นการป้องกันสิทธิ์)
- หน้าแรกของแต่ละ role ทำใน `apps/web/app/lib/middleware-session.ts` (redirect `/app` ไปหน้าที่ถูก role)
- ต้องอัปเดต `docs/security/permission-matrix.md` (ไม่ได้เพิ่ม role ใหม่ แค่เพิ่ม resource ใหม่)

---

## 4. Phase A — Design system + Shell (frontend อย่างเดียว)

**ไม่แก้ API และไม่แก้ schema**

### งาน

1. `packages/ui` และ `apps/web/tailwind.config.*`: ใส่ token ตามข้อ 2.1 เป็น CSS variables (`--surface-0..2`, `--text-1..3`, `--border`, `--accent`)
2. `apps/web/app/layout.tsx`: โหลดฟอนต์ IBM Plex Sans Thai + Mono ด้วย `next/font`
3. `apps/web/app/app/layout.tsx`: แตกเป็น
   - `app-shell.tsx` (โครง)
   - `sidebar.tsx` (มีชื่อเมนู, แบ่งกลุ่ม, พับได้, active state จาก `usePathname`)
   - `topbar.tsx` (ชื่อ workspace, badge plan + AI credit จาก `ai-credit-status.ts`, ปุ่มภาษาแบบ text "TH/EN", `UserMenu`)
4. `apps/web/app/lib/nav-config.ts`: เมนูตามข้อ 3
5. Redirect หน้าแรกตาม role
6. ตัด emoji, `transition-all`, `font-bold` ที่ใช้เป็น hierarchy และ arbitrary spacing ใน shell
7. Settings: แยก tab group ที่มีอยู่เป็น route ย่อย
   - **ที่ทำจริง (2026-11-29):** ใช้ URL `?tab=` เดิมต่อ ให้ sidebar ลิงก์ไปที่แต่ละ tab ตรงๆ และหน้า Settings แสดงเฉพาะ tab ในกลุ่มเดียวกัน วิธีนี้ทำให้ลิงก์เดิมไม่เสีย การแยกเป็น route จริงย้ายไปทำพร้อมหน้า AI Agent ใน Phase C
   - `/app/settings/channels`
   - `/app/settings/ai` (ย้ายไปเป็นเมนู AI Agent ใน Phase C)
   - `/app/settings/workflow`
   - `/app/settings/account`
   - `/app/settings/team` (มีอยู่แล้ว)
   - `/app/settings/audit-logs` (มีอยู่แล้ว)
   - ลิงก์เดิม `?tab=` ต้อง redirect ไปหน้าใหม่ให้ถูก

### Test

- Jest/RTL: sidebar render เมนูถูกตาม 5 role, active state ถูก, พับ/ขยายแล้วจำค่า
- Playwright: login 5 role แล้วเข้าหน้าแรกที่ถูก (ต่อยอดจาก `playwright-*-rbac-*.png` ที่มีอยู่)
- ลิงก์ `?tab=` เดิมยังพาไปหน้าที่ถูก

### Done เมื่อ

- ไม่มี emoji หรือ gradient ใน shell
- ทุก role เห็นเมนูไม่เหมือนกัน และเข้าหน้าแรกที่ถูก
- CI ผ่าน, lint ผ่าน, coverage > 80%

---

## 5. Phase B — Stage 11 Full AI Agent (backend)

### 5.1 Prisma schema (migration: `prisma migrate dev --name stage11-full-ai-agent`)

```prisma
enum ConversationHandler {
  AI
  HUMAN
}

enum AiAgentRunOutcome {
  REPLIED
  HANDED_OFF
  SKIPPED
  FAILED
}

enum MemberAvailability {
  ONLINE
  AWAY
  OFFLINE
}

model Conversation {
  // ... ฟิลด์เดิม ...
  handler            ConversationHandler @default(AI)
  handlerChangedAt   DateTime?           @map("handler_changed_at")
  handoffReason      String?             @map("handoff_reason")   // keyword | low_confidence | policy | customer_request | tool_failure | max_turns | media
  handoffSummary     String?             @map("handoff_summary")  // AI สรุปให้ agent อ่าน 2-3 บรรทัด
  aiPausedUntil      DateTime?           @map("ai_paused_until")
  aiTurnCount        Int                 @default(0) @map("ai_turn_count")
  aiAgentRuns        AiAgentRun[]

  @@index([tenantId, handler, status])
}

model AiAgentRun {
  id               String            @id @default(uuid())
  tenantId         String            @map("tenant_id")
  tenant           Tenant            @relation(fields: [tenantId], references: [id])
  conversationId   String            @map("conversation_id")
  conversation     Conversation      @relation(fields: [conversationId], references: [id])
  inboundMessageId String            @unique @map("inbound_message_id") // idempotency
  outcome          AiAgentRunOutcome?
  confidence       Float?
  toolCalls        Json?             @map("tool_calls")     // [{ name, args, result, ok }]
  provider         String?
  model            String?
  latencyMs        Int?              @map("latency_ms")
  inputTokens      Int?              @map("input_tokens")
  outputTokens     Int?              @map("output_tokens")
  creditsUsed      Int               @default(0) @map("credits_used")
  errorCode        String?           @map("error_code")
  createdAt        DateTime          @default(now()) @map("created_at")
  updatedAt        DateTime          @updatedAt @map("updated_at")

  @@index([tenantId, createdAt])
  @@index([tenantId, outcome])
  @@index([conversationId])
  @@map("ai_agent_runs")
}

model TenantSettings {
  // ... ฟิลด์เดิม ...
  aiAgentName              String   @default("น้องไว") @map("ai_agent_name")
  aiAgentPersona           String?  @map("ai_agent_persona")
  aiMaxTurnsBeforeHandoff  Int      @default(8)   @map("ai_max_turns_before_handoff")
  aiHandBackAfterMinutes   Int      @default(30)  @map("ai_hand_back_after_minutes")
  aiDebounceSeconds        Int      @default(4)   @map("ai_debounce_seconds")
  aiEnabledTools           String[] @default(["add_tag", "update_customer", "verify_slip", "close_conversation", "handoff"]) @map("ai_enabled_tools")
}

model WorkspaceMember {
  // ... ฟิลด์เดิม ...
  availability          MemberAvailability @default(OFFLINE)
  availabilityChangedAt DateTime?          @map("availability_changed_at")
}

model Customer {
  // ... ฟิลด์เดิม ...
  attributes Json?   // ข้อมูลที่ AI เก็บได้ เช่น ที่อยู่, ขนาด, ความชอบ (key/value)
  notes      String?
}
```

**Backfill:** แชทเดิมที่มี `assignedToMemberId` ให้ตั้ง `handler = HUMAN` นอกนั้นเป็น `AI`

**PlanLimit:** ไม่ต้องเพิ่ม field เพราะใช้ `maxAiCreditsPerMonth` เดิม แต่ต้องเช็คก่อนทุก run (ข้อ 5.3)

### 5.2 AuditAction ใหม่

```
AI_AGENT_SETTINGS_UPDATED
AI_HANDOFF_TO_HUMAN
AI_HANDBACK_TO_AI
CONVERSATION_TAKEN_OVER
AI_TOOL_EXECUTED
AI_TOOL_FAILED
MEMBER_AVAILABILITY_CHANGED
CUSTOMER_UPDATED
```

ของเดิมยังใช้: `AI_AUTO_REPLY_SENT`, `AI_AUTO_REPLY_ESCALATED`, `AI_AUTO_REPLY_FAILED`, `AI_POLICY_BLOCKED`, `PLAN_LIMIT_EXCEEDED`

### 5.3 Pipeline ใหม่

```
LINE webhook
  -> line-webhooks queue (มีอยู่) -> บันทึก Message (เหมือนเดิม)
  -> enqueue ai-agent job (queue ใหม่ "ai-agent")
        jobId = `${conversationId}` + delay = aiDebounceSeconds
        (ข้อความติดกันภายใน 4 วินาทีรวมเป็น job เดียว)
  -> AiAgentWorker
       1. lock ต่อ conversation (Redis SET NX, TTL 60s)
       2. สร้าง AiAgentRun (inboundMessageId unique — ถ้าซ้ำให้หยุด)
       3. Gate:
          - settings.enableAiAutoReply + mode guard (เดิม)
          - conversation.handler === AI และ aiPausedUntil ผ่านไปแล้ว
          - PlanLimit: credit เดือนนี้ < maxAiCreditsPerMonth ถ้าเกินให้ handoff(reason=plan_limit) + PLAN_LIMIT_EXCEEDED
          - aiTurnCount < aiMaxTurnsBeforeHandoff
       4. Pre-check: escalation keyword, policy (เดิม)
       5. สร้าง context: ข้อความล่าสุด 15 ข้อความ + RAG + Customer.attributes + persona
       6. LLM + tool calling (ข้อ 5.4) วนได้สูงสุด 3 รอบ
       7. Guardrail กับข้อความตอบ (เดิม)
       8. confidence < threshold -> handoff(low_confidence)
       9. ส่ง LINE reply (ถ้าใช้ reply token ไม่ทันให้ใช้ push) -> AI_AUTO_REPLY_SENT
      10. อัปเดต AiAgentRun (outcome, tokens, latency, credits) + aiTurnCount++
       11. ส่ง SSE event `conversation.updated` ไปที่ inbox
```

- ไฟล์ใหม่: `apps/api/src/ai/agent/ai-agent-queue.service.ts`, `ai-agent.worker.ts`, `ai-agent-orchestrator.service.ts`, `ai-agent-tools.ts`, `ai-handoff.service.ts`
- `line-webhook.service.ts:366`: เปลี่ยนจาก `await tryAutoReply()` เป็น `enqueue` อย่างเดียว
- `ai-auto-reply.service.ts`: logic gate/guardrail เดิมย้ายไปใช้ใน orchestrator ไม่ลบ test เดิม แต่ย้ายตาม
- Inline fallback (ไม่มี Redis): ใช้แบบเดียวกับ `createInlineLineWebhookQueue` สำหรับ dev

### 5.4 AI Tools (function calling)

| Tool | ทำอะไร | ข้อจำกัด | Audit |
|---|---|---|---|
| `add_tag` | ติด tag ที่มีอยู่แล้วใน tenant | สร้าง tag ใหม่ไม่ได้ | `CONVERSATION_TAG_ADDED` (actor = AI) |
| `update_customer` | เขียน `phone`, `email`, `attributes.*` | ห้ามเขียนทับค่าที่คนแก้ไว้ภายใน 24 ชม. | `CUSTOMER_UPDATED` |
| `verify_slip` | เรียก `slip.service` กับรูปล่าสุด | ต้องเปิด `enableSlipAutoAcknowledge` | `AI_TOOL_EXECUTED` |
| `search_knowledge` | ค้น RAG เพิ่มเติม | อ่านอย่างเดียว | ไม่ต้อง audit |
| `close_conversation` | ตั้ง status = RESOLVED | ลูกค้าต้องยืนยันว่าจบแล้ว | `CONVERSATION_STATUS_CHANGED` |
| `handoff` | ส่งต่อให้คน พร้อม reason + summary | บังคับใส่ summary | `AI_HANDOFF_TO_HUMAN` |

- Tool ทุกตัวรับ `tenantId` จาก job context เท่านั้น ห้ามรับจาก LLM (กันไม่ให้ข้าม tenant)
- Validate args ด้วย class-validator DTO ทุกครั้ง ถ้า args ไม่ผ่านให้นับเป็น `AI_TOOL_FAILED` แล้ว handoff
- `LLMClient` ต้องรองรับ tool calling ทั้ง Gemini และ OpenAI ถ้า client เดิมยังไม่รองรับต้องเพิ่ม interface `generateWithTools()`

### 5.5 Handoff / Takeover / Handback

| Event | Trigger | ผล |
|---|---|---|
| Handoff | AI เรียก `handoff`, confidence ต่ำ, keyword, policy, เกิน max turns, ลูกค้าส่ง media ที่ไม่รองรับ, credit หมด | `handler=HUMAN`, ใส่ reason + summary, ติด tag `ai-escalated` (เดิม), assign ให้ agent ที่ `ONLINE` ที่มีงานน้อยสุด (ถ้าไม่มีให้ปล่อย unassigned), แจ้งเตือน SSE |
| Takeover | Agent กด "รับช่วงต่อ" หรือพิมพ์ตอบเอง | `handler=HUMAN`, `CONVERSATION_TAKEN_OVER` |
| Handback | Agent กด "คืนให้ AI" หรือไม่มีใครตอบเกิน `aiHandBackAfterMinutes` (เฉพาะกรณีที่ไม่มีคนรับ) | `handler=AI`, `aiTurnCount=0`, `AI_HANDBACK_TO_AI` |

ข้อความถึงลูกค้าตอน handoff ตั้งได้ใน settings เช่น "ขอส่งต่อให้เจ้าหน้าที่นะคะ รอสักครู่ค่ะ"

### 5.6 API ใหม่

| Method | Path | Role | Audit |
|---|---|---|---|
| `POST` | `/api/v1/inbox/conversations/:id/takeover` | OWNER, ADMIN, AGENT | `CONVERSATION_TAKEN_OVER` |
| `POST` | `/api/v1/inbox/conversations/:id/handback` | OWNER, ADMIN, AGENT | `AI_HANDBACK_TO_AI` |
| `GET` | `/api/v1/inbox/conversations?handler=AI\|HUMAN&view=handoff` | ทุก role ที่เข้า inbox ได้ | — |
| `GET` | `/api/v1/ai/agent/settings` | OWNER, ADMIN | — |
| `PATCH` | `/api/v1/ai/agent/settings` | OWNER, ADMIN | `AI_AGENT_SETTINGS_UPDATED` |
| `GET` | `/api/v1/ai/agent/runs?conversationId=` | OWNER, ADMIN, QC | — |
| `POST` | `/api/v1/ai/agent/test` (sandbox ลองถาม AI โดยไม่ส่ง LINE) | OWNER, ADMIN | — |
| `PATCH` | `/api/v1/users/me/availability` | OWNER, ADMIN, AGENT | `MEMBER_AVAILABILITY_CHANGED` |
| `GET` | `/api/v1/customers` (list, search, page) | OWNER, ADMIN, AGENT, QC | — |
| `PATCH` | `/api/v1/customers/:id` | OWNER, ADMIN, AGENT | `CUSTOMER_UPDATED` |
| `GET` | `/api/v1/reporting/ai-agent?from=&to=` | OWNER, ADMIN, QC, VIEWER | — |

ทุก route ต้องมี `@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)` ทุก query ต้อง filter `tenantId` และ response ใช้ envelope มาตรฐาน

### 5.7 รองรับ media (แยกเป็น B2 — ต้องขออนุมัติ)

- รูป: ถ้าเป็นสลิป (ใช้ `slip-qr-decode.util.ts` ที่มีอยู่) ให้ verify ถ้าไม่ใช่สลิปให้ส่งเข้า vision model (Gemini/OpenAI รองรับรูปอยู่แล้ว **ไม่ต้องเพิ่ม dependency** แต่ใช้ credit มากขึ้น)
- Sticker: แปลงเป็นข้อความ "[sticker]" ส่งเป็น context ให้ AI ไม่ต้องตอบทุก sticker
- เสียง/วิดีโอ/ไฟล์: handoff(reason=media)

**ที่ทำจริง (2026-11-30):** รูปที่ระบบตรวจสลิปให้คะแนน ≥ 60 แล้วจะไม่อ่านซ้ำ รูปอื่นให้ Gemini vision บอกว่าเป็นสลิปหรือบรรยายรูป (ใช้ 1 เครดิตต่อรูป อ่านสูงสุด 2 รูปล่าสุดต่อรอบ) ถ้าเป็นสลิปอย่างเดียวจะไม่ตอบและปล่อยให้ระบบตรวจสลิปตอบ, สติกเกอร์อย่างเดียวไม่ตอบ, เสียง/วิดีโอ/ไฟล์ส่งต่อคนพร้อมสรุป, อ่านรูปไม่ได้ส่งต่อคน, เครดิตไม่พอส่งต่อ `plan_limit` รายละเอียดใน `docs/api/stage-11-ai-agent.md` หัวข้อ Media ยังไม่มีสวิตช์เปิด/ปิดการอ่านรูปแยกต่อร้าน (ใช้ตามการเปิด AI ตอบอัตโนมัติ)

### 5.8 Test (Phase B)

- Unit:
  - orchestrator gate ทุกกรณี
  - idempotency (inboundMessageId ซ้ำ)
  - debounce ข้อความติดกัน
  - tool แต่ละตัว รวม args ไม่ผ่าน
  - handoff เลือก agent ที่ ONLINE
  - เช็ค PlanLimit
- Integration (Supertest): takeover/handback/settings/availability/customers ทุก role ทั้งที่ได้รับ 403 และที่ผ่าน
- E2E:
  - **tenant isolation**: tool ของ tenant A แตะข้อมูล tenant B ไม่ได้ แม้ LLM ส่ง id ของ B มา
  - webhook retry แล้วไม่ตอบซ้ำ
  - คนตอบอยู่แล้ว AI ไม่ตอบทับ
- LLM ใช้ fake client ใน test ทั้งหมด

### Done เมื่อ

- ทุกข้อในข้อ 5.8 ผ่าน, coverage > 80%
- dogfood กับ tenant ของ founder 1 สัปดาห์ ไม่มีข้อความตอบซ้ำหรือหาย

---

## 6. Phase C — AI Agent UI (frontend)

### 6.1 Inbox

- **รายการแชท:**
  - ป้าย signature `AI · 0.86` / `คน · สมชาย` ทุกแถว
  - filter: ส่งต่อให้ฉัน / ยังไม่มีคนรับ / AI กำลังดูแล / ทั้งหมด
- **หัวแชท:** ป้าย handler + ปุ่ม "รับช่วงต่อ" (ตอน AI ดูแล) หรือ "คืนให้ AI" (ตอนคนดูแล)
- **การ์ด handoff** (moment ของ Agent): แสดงบนสุดของแชท
  - เหตุผล
  - สรุป 2-3 บรรทัด
  - ข้อมูลลูกค้าที่ AI เก็บได้
  - tool ที่ AI ใช้ไปแล้ว
- **ในแต่ละข้อความที่ AI ตอบ:** แสดง confidence (mono), แหล่ง knowledge ที่ใช้ (citations เดิม) และปุ่ม "ดูเหตุผล" เปิดดู `AiAgentRun`
- **composer:** ถ้า AI กำลังดูแลแล้ว agent พิมพ์ ให้ถามยืนยันก่อนว่าจะรับช่วงต่อ
- ไฟล์: `inbox-client.tsx`, `hooks/useConversations.ts`, `hooks/useInboxSSE.ts`, ไฟล์ใหม่ `handoff-card.tsx`, `handler-badge.tsx`

### 6.2 หน้า AI Agent (`/app/ai`)

แยกเป็นหน้าเดียวที่อ่านจากบนลงล่างได้:

1. **ตัวตน:** ชื่อ, เพศ (`aiAgentGender` เดิม), persona, คำแนะนำเพิ่มเติม
2. **เมื่อไหร่ให้ตอบ:** โหมด + เวลาทำการ
3. **ทำอะไรได้บ้าง:** สวิตช์เปิด/ปิด tool แต่ละตัว
4. **เมื่อไหร่ต้องส่งต่อ:** threshold, keyword, หัวข้อห้าม, max turns, เวลา handback, ข้อความถึงลูกค้าตอน handoff
5. **ลองคุยกับ AI** (sandbox ใช้ `POST /ai/agent/test`)

form ใช้ React Hook Form + Zod

### 6.3 สถานะ Agent

- Topbar: `● Online ▾` เลือก Online / Away / Offline (ใช้จุดสีเป็นสถานะ ไม่กระพริบ)
- ปิด tab นานเกิน 10 นาทีให้เป็น Away อัตโนมัติ (ฝั่ง client)

### Test

- RTL: handler badge, handoff card, ปุ่ม takeover/handback, form validation ของหน้า AI Agent
- Playwright: แชทที่ AI ส่งต่อขึ้นในคิวของ agent → agent รับ → ตอบ → คืนให้ AI

### ที่ทำจริง (2026-11-30)

- ทำแล้ว: ป้าย handler ทุกแถวและหัวแชท, filter "รอคนตอบ" กับ "AI ดูแล", ปุ่ม "รับช่วงต่อ" / "คืนให้ AI", การ์ด handoff, แถบแจ้ง "AI กำลังตอบ" เหนือ composer, หน้า AI Agent พร้อม sandbox, เมนูสถานะ Online/Away/Offline พร้อม auto-away 10 นาที
- ต่างจากแผน:
  - filter "ส่งต่อให้ฉัน" ยังไม่ได้ทำ เพราะ frontend ไม่รู้ `memberId` ของตัวเอง ใช้ "รอคนตอบ" (ทุกแชทที่ AI ส่งต่อและยังไม่ปิด) แทน
  - composer ไม่มี dialog ยืนยัน แสดงแถบแจ้งแทน เพราะ API รับช่วงต่อให้อัตโนมัติเมื่อคนตอบ
  - confidence แสดงที่ป้ายหัวแชทจาก `AiAgentRun` ล่าสุด (เฉพาะ OWNER/ADMIN/QC) ยังไม่แสดงรายข้อความ และยังไม่มีปุ่ม "ดูเหตุผล"
  - หน้า AI Agent อยู่ใน `/app/settings?tab=ai` ยังไม่ได้แยกเป็น `/app/ai`
  - ไม่มี API อ่านสถานะ availability เลยจำค่าที่เลือกไว้ใน `localStorage` (server เริ่มที่ OFFLINE)
- Playwright ยังไม่ได้เขียน ต้องมี B1 กับ DB จริงก่อน

---

## 7. Phase D — Home + Contacts

### 7.1 Home (`/app/home`, OWNER/ADMIN)

```
┌ พฤศจิกายน 2026 ─────────────────────────────── 7 วัน | 30 วัน ┐
│ แชทวันนี้     AI ปิดเอง      รอคน        เวลาตอบเฉลี่ย          │
│ 184           71%            6           12 วิ                  │
│ +9% vs เมื่อวาน +4 จุด vs สัปดาห์ก่อน                            │
├───────────────────────────────────────────┬──────────────────┤
│ AI ปิดเอง vs ส่งต่อคน (รายวัน)  <- moment   │ เหตุผลที่ส่งต่อ     │
│ เส้นเขียวหมึก = AI, เส้นเทา = คน            │ low_confidence 41%│
│                                           │ keyword       22%│
│                                           │ media         18%│
├───────────────────────────────────────────┴──────────────────┤
│ ตั้งค่าให้ครบ: ✓ เชื่อม LINE  ✓ เพิ่มความรู้ 12 รายการ  ○ เชิญทีม  ○ เปิด AI Agent │
│ Usage: AI credit 3,120 / 5,000 · Agent 3 / 5                   │
└──────────────────────────────────────────────────────────────┘
```

- ข้อมูลมาจาก `GET /reporting/summary` (เดิม) + `GET /reporting/ai-agent` (ใหม่ใน B)
- Checklist ซ่อนเมื่อทำครบ
- stat card มีแค่ตัวเลข label และค่าที่เปลี่ยนเทียบกับช่วงก่อน ไม่มี sparkline

### 7.2 Contacts (`/app/contacts`)

- ตาราง: ชื่อ, ช่องทาง, เบอร์, tag, แชทล่าสุด, จำนวนแชท, ใครดูแล
- ค้นหา + filter tag + เลื่อนหน้า (`meta: { page, limit, total }`)
- หน้ารายละเอียด `/app/contacts/[id]`: ข้อมูล, `attributes` ที่ AI เก็บได้ (แก้ได้), notes, ประวัติแชท
- ใช้ API `customers` (เดิม `GET :id` + ใหม่ list/PATCH จาก B)

### Test

- RTL: stat card format ตัวเลข (`tabular-nums`, รูปแบบเดียวกันทั้งหน้า), checklist, ตาราง contacts
- Integration: `reporting/ai-agent` คำนวณ rate ถูก และ filter tenant

### ที่ทำจริง (2026-11-30)

- ทำแล้ว: หน้า `/app/home` (OWNER/ADMIN, role อื่นถูกส่งไปหน้าแรกของตัวเอง) มี stat 4 ช่อง, กราฟ AI ปิดเอง vs ส่งต่อคน, เหตุผลที่ส่งต่อ, checklist ตั้งค่า และ usage, หน้า `/app/contacts` (ค้นหา, เลื่อนหน้า) และ `/app/contacts/[id]` (แก้เบอร์ อีเมล บันทึก และ `attributes`, ดูประวัติแชท)
- หน้าแรกของ OWNER/ADMIN เปลี่ยนเป็น `/app/home` และเพิ่มเมนู หน้าแรก กับ ลูกค้า
- แก้ backend เพิ่มเติม (อ่านอย่างเดียว ไม่ต้องมี AuditAction): `/reporting/ai-agent` เพิ่ม `daily`, `GET /customers` เพิ่ม `conversation_count` / `last_message_at` / `handler`, `GET /customers/:id` เพิ่ม `conversations`
- ต่างจากแผน: Contacts ยังไม่มี filter tag เพราะ API ยังไม่รองรับ, "รอคน" นับจาก `view=handoff` สูงสุด 50 (เกินกว่านั้นแสดง `50+`), กราฟรายวันแบ่งวันตาม UTC เหมือน `/reporting/charts`

---

## 8. Phase E — Super Owner Console

### 8.1 Shell

- shell เดียวกับข้อ 2.2 แต่ใช้ token โทนมืด + accent อำพัน + คำว่า "Platform" ที่ topbar
- `apps/web/app/super-admin/layout.tsx` (ใหม่) ใช้ `useSuperOwnerGate` (เดิม)
- ลบ gradient, blob, glass, logo ไล่สี และ pill "Console"

### 8.2 หน้า

| หน้า | เนื้อหา | API |
|---|---|---|
| Overview | จำนวน tenant (active/suspended), ข้อความ 30 วัน, AI credit ที่ใช้ทั้งระบบ, ค่า LLM ต่อ provider, 10 tenant ที่ใช้มากสุด | ใหม่ `GET /super-admin/overview` |
| Tenants | ตาราง + ค้นหา + ปุ่มสร้าง (ย้ายฟอร์มเดิมเป็น dialog) | เดิม |
| Tenant detail `/super-admin/tenants/[id]` | ข้อมูล, plan (เปลี่ยนได้), users, LINE channels, usage เดือนนี้ เทียบ PlanLimit, AI resolution rate, ปุ่ม suspend/reactivate | ใหม่ `GET /super-admin/tenants/:id`, `PATCH /super-admin/tenants/:id/status` |
| Plans | ดู/แก้ `PlanLimit` | ใหม่ `GET/PATCH /super-admin/plans` |
| AI & cost | ย้ายจาก `/super-admin/ai` + ค่า token ต่อ tenant | เดิม + `AiAgentRun` |
| Integrations, Backups, Security | หน้าเดิม ใส่ใน shell ใหม่ | เดิม |

### 8.3 AuditAction ใหม่

```
TENANT_SUSPENDED
TENANT_REACTIVATED
PLAN_LIMIT_UPDATED
```

- Suspend: ตั้ง `Tenant.isActive=false` (field เดิม) แล้ว `TenantGuard` ปฏิเสธทุก request ของ tenant นั้นด้วย 403 `TENANT_SUSPENDED` และ webhook ยังรับและบันทึกข้อความต่อ แต่ไม่ให้ AI ตอบ
- **ไม่ทำ impersonate tenant ใน phase นี้** (เสี่ยงด้าน security ต้องออกแบบแยก)

### Test

- Integration: super-admin route ต้องเป็น super owner เท่านั้น (tenant OWNER ได้ 403)
- E2E: suspend แล้ว user ของ tenant นั้นเรียก API ไม่ได้ และ tenant อื่นไม่โดนผลกระทบ

### ที่ทำจริง (2026-11-30)

- API: `GET /super-admin/overview`, `GET /super-admin/tenants/:id`, `PATCH /super-admin/tenants/:id/status`, `GET /super-admin/plans`, `PATCH /super-admin/plans/:planId` (รายละเอียดใน `docs/api/super-owner-console.md`), AuditAction ใหม่ 3 ตัว + migration `20261130090000_super_owner_console`
- Suspend: `TenantGuard` เช็ค `Tenant.isActive` ทุก request (cache 30 วินาที ล้างทันทีเมื่อเปลี่ยนสถานะ), AI agent ข้ามด้วย `tenant_suspended`, webhook ยังเก็บข้อความ
- Web: shell ใหม่ใน `super-admin/layout.tsx` (sidebar/topbar โทนมืด accent อำพัน), หน้า Overview, Tenants (ค้นหา, กรองสถานะ, สร้างผ่าน dialog), Tenant detail (เปลี่ยน plan, suspend พร้อมเหตุผล, usage, activity 30 วัน, สมาชิก, LINE channel), Plans (แก้ limit), หน้าเดิม AI / Backups / Integrations / Security ย้ายเข้า shell
- ต่างจากแผน:
  - พื้นที่เนื้อหายังเป็นโทนสว่าง เฉพาะ sidebar กับ topbar เป็นโทนมืด และใช้สีอำพันแทนเขียวทั้ง console (ผ่าน `.platform-console`) เพื่อไม่ต้อง restyle หน้าเดิมทุกหน้า
  - `AuditLog.tenantId` บังคับมีค่า เลยบันทึก `PLAN_LIMIT_UPDATED` ลง audit log ของทุก tenant ที่ใช้ plan นั้น ถ้าไม่มี tenant ใช้ plan นั้นจะเขียนแค่ log ของ server
  - "ค่า LLM ต่อ provider" แสดงเป็นจำนวน call และ latency ต่อ provider (ยังไม่มีข้อมูลราคา)

---

## 9. ลำดับและการ merge

| ลำดับ | Phase | Branch | ขึ้นกับ | ขนาดโดยประมาณ |
|---|---|---|---|---|
| 0 | เคลียร์งานค้างใน `fix/2fa-verify-request` (line-channel form ที่ยังไม่ commit) | เดิม | — | เล็ก |
| 1 | A Shell + design tokens | `feat/role-based-shell` | — | กลาง |
| 2 | B1 Pipeline + schema + handoff + tools (text) | `feat/stage11-ai-agent` | — (ทำคู่กับ A ได้) | ใหญ่ |
| 3 | C AI Agent UI | `feat/stage11-ai-agent-ui` | A, B1 | กลาง |
| 4 | D Home + Contacts | `feat/home-contacts` | A, B1 | กลาง |
| 5 | B2 Media (รูป/สลิป/sticker) | `feat/stage11-ai-media` | B1 | กลาง |
| 6 | E Super Owner Console | `feat/super-owner-console` | A | กลาง |
| 7 | Dogfood 2 สัปดาห์ แล้วแก้ bug เป็นงาน Stage 1–4/11 | — | ทั้งหมด | — |

A กับ B1 แตะไฟล์คนละส่วน (web กับ api) เลยทำคู่กันได้

---

## 10. ความเสี่ยง

| ความเสี่ยง | วิธีลด |
|---|---|
| AI ตอบผิดเรื่องราคาหรือนโยบาย | threshold 0.80 (เดิม), หัวข้อห้าม, ให้ตอบจาก knowledge เท่านั้น ถ้าไม่มีให้ handoff, QA scorer (เดิม) ตรวจย้อนหลัง |
| LLM เรียก tool ข้าม tenant | tenantId มาจาก job เท่านั้น + E2E test |
| Credit หมดกลางเดือน | เช็ค PlanLimit ก่อนทุก run, แจ้งเตือนที่ 80% (`USAGE_THRESHOLD_REACHED` เดิม), พอหมดให้ handoff ไม่ใช่เงียบ |
| ตอบซ้ำตอน retry | `AiAgentRun.inboundMessageId @unique` + lock ต่อ conversation |
| Reply token ของ LINE หมดอายุ (debounce + LLM ช้า) | ถ้าไม่ทันให้ใช้ push message (นับ quota LINE) และบันทึกเป็น metric |
| Agent ไม่รู้ว่ามีงาน | SSE + browser notification (เดิม) เฉพาะ handoff |
| เปลี่ยน UI ใหญ่ ผู้ใช้เดิมสับสน | redirect ลิงก์เดิมทั้งหมด, ปล่อย A ก่อนแล้วค่อยเปิด B ให้ tenant ทีละราย |

---

## 11. สิ่งที่ต้องให้ founder ตัดสินใจ

1. Approve design direction (ข้อ 2) และฟอนต์ IBM Plex Sans Thai
2. Approve schema change Phase B (ข้อ 5.1) และค่า default `handler = AI` สำหรับแชทใหม่
3. ชื่อ AI default ("น้องไว") และข้อความตอน handoff
4. B2 ใช้ vision model กับรูป (ค่า credit ต่อรูปเท่าไหร่)
5. ลำดับ: A + B1 ทำคู่กัน หรือทำทีละ phase

## 12. นอก scope (ไม่ทำในแผนนี้)

- Billing และการจ่ายเงิน (Stage 18) ทำแค่แสดง usage เทียบ plan
- ช่องทางอื่นนอกจาก LINE (Stage 19)
- Impersonate tenant จาก Super Owner
- Automation ขั้นสูง / SLA (Stage 14)
- OpenSearch (Stage 15) โดย Contacts ใช้ Postgres `ILIKE` ไปก่อน
