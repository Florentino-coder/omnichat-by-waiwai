-- CreateEnum
CREATE TYPE "ConversationHandler" AS ENUM ('AI', 'HUMAN');

-- CreateEnum
CREATE TYPE "AiAgentRunOutcome" AS ENUM ('REPLIED', 'HANDED_OFF', 'SKIPPED', 'FAILED');

-- CreateEnum
CREATE TYPE "MemberAvailability" AS ENUM ('ONLINE', 'AWAY', 'OFFLINE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'AI_AGENT_SETTINGS_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'AI_HANDOFF_TO_HUMAN';
ALTER TYPE "AuditAction" ADD VALUE 'AI_HANDBACK_TO_AI';
ALTER TYPE "AuditAction" ADD VALUE 'CONVERSATION_TAKEN_OVER';
ALTER TYPE "AuditAction" ADD VALUE 'AI_TOOL_EXECUTED';
ALTER TYPE "AuditAction" ADD VALUE 'AI_TOOL_FAILED';
ALTER TYPE "AuditAction" ADD VALUE 'MEMBER_AVAILABILITY_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'CUSTOMER_UPDATED';

-- AlterTable
ALTER TABLE "tenant_settings" ADD COLUMN     "ai_agent_name" TEXT NOT NULL DEFAULT 'น้องไว',
ADD COLUMN     "ai_agent_persona" TEXT,
ADD COLUMN     "ai_debounce_seconds" INTEGER NOT NULL DEFAULT 4,
ADD COLUMN     "ai_enabled_tools" TEXT[] DEFAULT ARRAY['add_tag', 'update_customer', 'verify_slip', 'close_conversation', 'handoff']::TEXT[],
ADD COLUMN     "ai_hand_back_after_minutes" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "ai_handoff_message" TEXT NOT NULL DEFAULT 'ขอส่งต่อให้เจ้าหน้าที่นะคะ รอสักครู่ค่ะ',
ADD COLUMN     "ai_max_turns_before_handoff" INTEGER NOT NULL DEFAULT 8;

-- AlterTable
ALTER TABLE "workspace_members" ADD COLUMN     "availability" "MemberAvailability" NOT NULL DEFAULT 'OFFLINE',
ADD COLUMN     "availability_changed_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "ai_paused_until" TIMESTAMP(3),
ADD COLUMN     "ai_turn_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "handler" "ConversationHandler" NOT NULL DEFAULT 'AI',
ADD COLUMN     "handler_changed_at" TIMESTAMP(3),
ADD COLUMN     "handoff_reason" TEXT,
ADD COLUMN     "handoff_summary" TEXT;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "attributes" JSONB,
ADD COLUMN     "notes" TEXT;

-- CreateTable
CREATE TABLE "ai_agent_runs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "inbound_message_id" TEXT NOT NULL,
    "outcome" "AiAgentRunOutcome",
    "confidence" DOUBLE PRECISION,
    "tool_calls" JSONB,
    "provider" TEXT,
    "model" TEXT,
    "latency_ms" INTEGER,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "credits_used" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_agent_runs_inbound_message_id_key" ON "ai_agent_runs"("inbound_message_id");

-- CreateIndex
CREATE INDEX "ai_agent_runs_tenant_id_created_at_idx" ON "ai_agent_runs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_agent_runs_tenant_id_outcome_idx" ON "ai_agent_runs"("tenant_id", "outcome");

-- CreateIndex
CREATE INDEX "ai_agent_runs_conversation_id_idx" ON "ai_agent_runs"("conversation_id");

-- CreateIndex
CREATE INDEX "conversations_tenantId_handler_status_idx" ON "conversations"("tenantId", "handler", "status");

-- AddForeignKey
ALTER TABLE "ai_agent_runs" ADD CONSTRAINT "ai_agent_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_agent_runs" ADD CONSTRAINT "ai_agent_runs_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill: conversations already assigned to a person stay with that person.
UPDATE "conversations"
SET "handler" = 'HUMAN', "handler_changed_at" = CURRENT_TIMESTAMP
WHERE "assignedToMemberId" IS NOT NULL;
