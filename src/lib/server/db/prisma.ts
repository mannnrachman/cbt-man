import { PrismaClient } from "@prisma/client";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { createSqliteAdapter, loadLocalEnv } from "./sqlite-adapter.mjs";

loadLocalEnv();

// Salinan soal beku berukuran besar dan memuat kunci, jadi hanya dimuat bila diminta dengan jelas.
const createClient = () =>
  new PrismaClient({ adapter: createSqliteAdapter(), omit: { ujian: { soalBeku: true } } });
type Client = ReturnType<typeof createClient>;

declare global {
  var __cbtmanPrisma: Client | undefined;
}

function isSqliteFileUrl(url: string | undefined): boolean {
  return Boolean(url?.trim().startsWith("file:"));
}

async function applySqlitePragmas(client: Client): Promise<void> {
  if (!isSqliteFileUrl(process.env.DATABASE_URL)) return;
  await client.$queryRawUnsafe("PRAGMA journal_mode=WAL");
  await client.$queryRawUnsafe("PRAGMA busy_timeout=5000");
}

export const prisma = globalThis.__cbtmanPrisma ?? createClient();

void applySqlitePragmas(prisma).catch(() => undefined);

if (process.env.NODE_ENV !== "production") {
  globalThis.__cbtmanPrisma = prisma;
}
