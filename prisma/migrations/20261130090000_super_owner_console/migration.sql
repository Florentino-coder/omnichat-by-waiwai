-- Super Owner Console (Phase E): audit actions for tenant suspension and plan limit edits.
ALTER TYPE "AuditAction" ADD VALUE 'TENANT_SUSPENDED';
ALTER TYPE "AuditAction" ADD VALUE 'TENANT_REACTIVATED';
ALTER TYPE "AuditAction" ADD VALUE 'PLAN_LIMIT_UPDATED';
