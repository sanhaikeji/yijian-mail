/** Desktop Electron sets YIJIAN_DESKTOP=1. Hosted / `npm start` stay on the online policy. */
export function isDesktopRuntime() {
  return process.env.YIJIAN_DESKTOP === "1";
}
