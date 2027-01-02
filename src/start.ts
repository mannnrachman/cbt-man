import { createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { galatUntukPengguna } from "./lib/server/db/galat";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(error), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

const galatMiddleware = createMiddleware({ type: "function" }).server(async ({ next, serverFnMeta }) => {
  try {
    return await next();
  } catch (error) {
    throw galatUntukPengguna(serverFnMeta?.name ?? "serverFn", error);
  }
});

export const startInstance = createStart(() => ({
  functionMiddleware: [galatMiddleware],
  requestMiddleware: [errorMiddleware],
}));
