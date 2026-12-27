import { getContainer } from "@repo/core/application/di/containerStore";
import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import { appServerErrorAdapter } from "@/presentation/appServerErrorAdapter";

const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
  // Compared only when the browser sends no `Sec-Fetch-Site`. Behind a proxy
  // `request.url` carries the internal scheme and host, so the public URL has
  // to be accepted as well.
  origin: async (origin, { request }) => {
    const { config } = await getContainer();
    return [request.url, config.appUrl].some(
      (url) => new URL(url).origin === origin,
    );
  },
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
  serializationAdapters: [appServerErrorAdapter],
}));
