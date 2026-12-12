import { AsyncLocalStorage } from "node:async_hooks";

export const viewerContext = new AsyncLocalStorage();

export function getViewerId() {
  return viewerContext.getStore()?.viewerId || "dev-local";
}

export function runWithViewer(viewerId, fn) {
  return viewerContext.run({ viewerId }, fn);
}