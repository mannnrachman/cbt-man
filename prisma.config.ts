import { defineConfig } from "prisma/config";
// @ts-expect-error -- helper is an untyped .mjs module shared with plain Node scripts
import { loadLocalEnv, resolveSqliteUrl } from "./src/lib/server/db/sqlite-adapter.mjs";

loadLocalEnv();

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "node prisma/seed.mjs",
  },
  // `prisma generate` dan `validate` tidak butuh database, jadi URL boleh kosong di sana.
  ...(process.env.DATABASE_URL && {
    datasource: { url: resolveSqliteUrl(process.env.DATABASE_URL) },
  }),
});
