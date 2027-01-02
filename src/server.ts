import "./lib/error-capture";

import { randomBytes } from "node:crypto";
import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { contentSecurityPolicy, securityHeaders } from "./lib/server/security-headers";

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { nonce: string } };
  }
}

type ServerEntry = {
  fetch: (
    request: Request,
    options: { context: { nonce: string } },
  ) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!body.includes('"unhandled":true') || !body.includes('"message":"HTTPError"')) {
    return response;
  }

  const error = consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`);
  console.error(error);
  return new Response(renderErrorPage(error), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

// Harus selesai sebelum permintaan pertama, supaya tidak ada unggahan yang masuk ke folder yang salah.
const siap = import("./lib/server/files/functions")
  .then((files) => files.recoverFileRestore())
  .catch((error) => console.error("Sisa pemulihan backup gagal diperiksa", error));

async function handle(request: Request, nonce: string): Promise<Response> {
  try {
    await siap;
    const handler = await getServerEntry();
    const response = await handler.fetch(request, { context: { nonce } });
    return await normalizeCatastrophicSsrResponse(response);
  } catch (error) {
    console.error(error);
    return new Response(renderErrorPage(error), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
}

/** Dipakai server.mjs untuk aset statis, yang tidak melewati `fetch`. */
export function staticHeaders(): Record<string, string> {
  return { ...securityHeaders(), "content-security-policy": contentSecurityPolicy() };
}

export default {
  async fetch(request: Request) {
    const nonce = randomBytes(16).toString("base64");
    const response = await handle(request, nonce);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(securityHeaders())) headers.set(name, value);
    // Vite dev menyisipkan script HMR tanpa nonce.
    if (!import.meta.env.DEV) headers.set("content-security-policy", contentSecurityPolicy(nonce));
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
