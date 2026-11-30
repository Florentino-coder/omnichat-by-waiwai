import { randomUUID } from "crypto";

/**
 * Small in-memory stand-in for PrismaClient used by the Stage 11 AI agent flow
 * tests. It understands the subset of Prisma the agent code uses: equality,
 * null, `in`/`notIn`/`not`, `lt`/`lte`/`gt`/`gte`, `contains`, `OR`/`AND`,
 * compound unique keys, `increment`/`decrement`, `orderBy`, `skip`/`take` and
 * unique constraints. `select`/`include` are ignored (full rows come back).
 */
export type Row = Record<string, unknown>;

type ModelDefaults = Record<string, () => unknown>;

const MODEL_DEFAULTS: Record<string, ModelDefaults> = {
  conversation: {
    handler: () => "AI",
    aiTurnCount: () => 0,
    status: () => "OPEN",
    priority: () => "NORMAL",
    assignedToMemberId: () => null,
    aiPausedUntil: () => null,
    handlerChangedAt: () => null,
    handoffReason: () => null,
    handoffSummary: () => null,
    deletedAt: () => null
  },
  aiAgentRun: { creditsUsed: () => 0, outcome: () => null },
  workspaceMember: {
    availability: () => "OFFLINE",
    availabilityChangedAt: () => null,
    isActive: () => true
  },
  message: { deletedAt: () => null, rawPayload: () => null },
  conversationTag: { deletedAt: () => null },
  conversationTagLink: { deletedAt: () => null },
  customer: { deletedAt: () => null, attributes: () => null, phone: () => null, email: () => null },
  auditLog: { userId: () => null }
};

const UNIQUE_FIELDS: Record<string, string[]> = {
  aiAgentRun: ["inboundMessageId"],
  tenantSettings: ["tenantId"]
};

const OPERATORS = new Set([
  "equals",
  "not",
  "in",
  "notIn",
  "lt",
  "lte",
  "gt",
  "gte",
  "contains",
  "mode",
  "has"
]);

function comparable(value: unknown): unknown {
  return value instanceof Date ? value.getTime() : value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function matchesValue(actual: unknown, condition: unknown): boolean {
  if (condition === null) {
    return actual === null || actual === undefined;
  }
  if (!isPlainObject(condition)) {
    return comparable(actual) === comparable(condition);
  }
  const keys = Object.keys(condition);
  if (!keys.every((key) => OPERATORS.has(key))) {
    return isPlainObject(actual) ? matchesWhere(actual, condition) : false;
  }
  const insensitive = condition.mode === "insensitive";
  for (const [op, expected] of Object.entries(condition)) {
    const a = comparable(actual) as number | string;
    const e = comparable(expected) as number | string;
    switch (op) {
      case "equals":
        if (!matchesValue(actual, expected)) return false;
        break;
      case "not":
        if (matchesValue(actual, expected)) return false;
        break;
      case "in":
        if (!(expected as unknown[]).some((item) => comparable(item) === a)) return false;
        break;
      case "notIn":
        if ((expected as unknown[]).some((item) => comparable(item) === a)) return false;
        break;
      case "lt":
        if (actual === null || actual === undefined || !(a < e)) return false;
        break;
      case "lte":
        if (actual === null || actual === undefined || !(a <= e)) return false;
        break;
      case "gt":
        if (actual === null || actual === undefined || !(a > e)) return false;
        break;
      case "gte":
        if (actual === null || actual === undefined || !(a >= e)) return false;
        break;
      case "contains": {
        if (typeof actual !== "string") return false;
        const haystack = insensitive ? actual.toLowerCase() : actual;
        const needle = insensitive ? String(expected).toLowerCase() : String(expected);
        if (!haystack.includes(needle)) return false;
        break;
      }
      case "has":
        if (!Array.isArray(actual) || !actual.includes(expected)) return false;
        break;
      default:
        break;
    }
  }
  return true;
}

export function matchesWhere(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  for (const [key, condition] of Object.entries(where)) {
    if (condition === undefined) continue;
    if (key === "OR") {
      if (!(condition as Row[]).some((sub) => matchesWhere(row, sub))) return false;
      continue;
    }
    if (key === "AND") {
      const list = Array.isArray(condition) ? condition : [condition];
      if (!(list as Row[]).every((sub) => matchesWhere(row, sub))) return false;
      continue;
    }
    if (key === "NOT") {
      if (matchesWhere(row, condition as Row)) return false;
      continue;
    }
    if (!(key in row) && isPlainObject(condition) && !Object.keys(condition).some((k) => OPERATORS.has(k))) {
      // Compound unique input such as `tenantId_metric_periodStart`.
      if (!matchesWhere(row, condition)) return false;
      continue;
    }
    if (!matchesValue(row[key], condition)) return false;
  }
  return true;
}

function applyData(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (isPlainObject(value) && "increment" in value) {
      row[key] = Number(row[key] ?? 0) + Number(value.increment);
    } else if (isPlainObject(value) && "decrement" in value) {
      row[key] = Number(row[key] ?? 0) - Number(value.decrement);
    } else if (isPlainObject(value) && "set" in value) {
      row[key] = value.set;
    } else {
      row[key] = isDbNull(value) ? null : value;
    }
  }
  row.updatedAt = new Date();
}

function isDbNull(value: unknown): boolean {
  const name = (value as { constructor?: { name?: string } } | null)?.constructor?.name;
  return name === "DbNull" || name === "JsonNull" || name === "NullTypesEnumValue";
}

type OrderBy = Record<string, "asc" | "desc"> | Record<string, "asc" | "desc">[];

function sortRows(rows: Row[], orderBy: OrderBy | undefined): Row[] {
  if (!orderBy) return rows;
  const orders = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...rows].sort((left, right) => {
    for (const order of orders) {
      for (const [field, direction] of Object.entries(order)) {
        const a = comparable(left[field]) as number | string | null | undefined;
        const b = comparable(right[field]) as number | string | null | undefined;
        if (a === b) continue;
        if (a === null || a === undefined) return direction === "asc" ? -1 : 1;
        if (b === null || b === undefined) return direction === "asc" ? 1 : -1;
        const result = a < b ? -1 : 1;
        return direction === "asc" ? result : -result;
      }
    }
    return 0;
  });
}

export class UniqueConstraintError extends Error {
  readonly code = "P2002";
}

type FindArgs = { where?: Row; orderBy?: OrderBy; skip?: number; take?: number };

function createModel(name: string, rows: Row[]) {
  const clone = (row: Row): Row => ({ ...row });
  const find = (args: FindArgs = {}) => {
    const matched = sortRows(
      rows.filter((row) => matchesWhere(row, args.where)),
      args.orderBy
    );
    const start = args.skip ?? 0;
    return matched.slice(start, args.take === undefined ? undefined : start + args.take);
  };
  const assertUnique = (candidate: Row, ignore?: Row) => {
    for (const field of UNIQUE_FIELDS[name] ?? []) {
      if (rows.some((row) => row !== ignore && row[field] === candidate[field])) {
        throw new UniqueConstraintError(`Unique constraint failed on ${name}.${field}`);
      }
    }
  };
  const create = (data: Row): Row => {
    const now = new Date();
    const row: Row = { id: randomUUID(), createdAt: now, updatedAt: now };
    for (const [field, factory] of Object.entries(MODEL_DEFAULTS[name] ?? {})) {
      row[field] = factory();
    }
    Object.assign(row, data);
    assertUnique(row);
    rows.push(row);
    return row;
  };

  return {
    rows,
    findFirst: async (args: FindArgs = {}) => {
      const [row] = find({ ...args, take: 1 });
      return row ? clone(row) : null;
    },
    findUnique: async (args: FindArgs = {}) => {
      const [row] = find({ where: args.where, take: 1 });
      return row ? clone(row) : null;
    },
    findMany: async (args: FindArgs = {}) => find(args).map(clone),
    count: async (args: FindArgs = {}) => find({ where: args.where }).length,
    create: async (args: { data: Row }) => clone(create(args.data)),
    update: async (args: { where: Row; data: Row }) => {
      const row = rows.find((candidate) => matchesWhere(candidate, args.where));
      if (!row) throw new Error(`${name}.update: record not found`);
      applyData(row, args.data);
      return clone(row);
    },
    updateMany: async (args: { where?: Row; data: Row }) => {
      const matched = rows.filter((row) => matchesWhere(row, args.where));
      matched.forEach((row) => applyData(row, args.data));
      return { count: matched.length };
    },
    upsert: async (args: { where: Row; create: Row; update: Row }) => {
      const row = rows.find((candidate) => matchesWhere(candidate, args.where));
      if (row) {
        applyData(row, args.update);
        return clone(row);
      }
      return clone(create(args.create));
    },
    deleteMany: async (args: { where?: Row } = {}) => {
      const keep = rows.filter((row) => !matchesWhere(row, args.where));
      const count = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return { count };
    }
  };
}

const MODELS = [
  "tenant",
  "tenantSettings",
  "planLimit",
  "usageCounter",
  "conversation",
  "message",
  "aiAgentRun",
  "auditLog",
  "conversationTag",
  "conversationTagLink",
  "customer",
  "workspaceMember",
  "aiSuggestion",
  "slipVerification"
] as const;

export type InMemoryModel = ReturnType<typeof createModel>;
export type InMemoryPrisma = Record<(typeof MODELS)[number], InMemoryModel>;

export function createInMemoryPrisma(): InMemoryPrisma {
  const prisma = {} as InMemoryPrisma;
  for (const model of MODELS) {
    prisma[model] = createModel(model, []);
  }
  return prisma;
}

/** Seeds a row with defaults and returns it (the stored object, not a copy). */
export function seed(prisma: InMemoryPrisma, model: (typeof MODELS)[number], data: Row): Row {
  const now = new Date();
  const row: Row = { id: randomUUID(), createdAt: now, updatedAt: now };
  for (const [field, factory] of Object.entries(MODEL_DEFAULTS[model] ?? {})) {
    row[field] = factory();
  }
  Object.assign(row, data);
  prisma[model].rows.push(row);
  return row;
}
