import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter, loadLocalEnv } from "./sqlite-adapter.mjs";

loadLocalEnv();

declare global {
  var __cbtmanPrisma: PrismaClient | undefined;
}

function isSqliteFileUrl(url: string | undefined): boolean {
  return Boolean(url?.trim().startsWith("file:"));
}

async function applySqlitePragmas(client: PrismaClient): Promise<void> {
  if (!isSqliteFileUrl(process.env.DATABASE_URL)) return;
  await client.$queryRawUnsafe("PRAGMA journal_mode=WAL");
  await client.$queryRawUnsafe("PRAGMA busy_timeout=5000");
}

export const prisma = globalThis.__cbtmanPrisma ?? new PrismaClient({ adapter: createSqliteAdapter() });

void applySqlitePragmas(prisma).catch(() => undefined);

if (process.env.NODE_ENV !== "production") {
  globalThis.__cbtmanPrisma = prisma;
}
