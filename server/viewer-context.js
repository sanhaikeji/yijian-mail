import { AsyncLocalStorage } from "node:async_hooks";

export const viewerContext = new AsyncLocalStorage();

export function getViewerId() {
  return viewerContext.getStore()?.viewerId || "dev-local";
}

/** Keep ALS across Express async handlers started from next(). */
export function bindViewer(req) {
  const id = req?.yijianViewerId;
  if (!id) return (fn) => fn();
  return (fn) => viewerContext.run({ viewerId: id }, fn);
}

export function runWithViewer(viewerId, fn) {
  return viewerContext.run({ viewerId }, fn);
}