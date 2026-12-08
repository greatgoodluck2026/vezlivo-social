import { isNativeApp } from "./platform.js";

let hideTimer = null;
let removeTimer = null;

export function runSplash(durationMs = 2000) {
  const splash = /** @type {HTMLElement | null} */ (document.getElementById("splash-screen"));
  if (!splash) return;

  splash.dataset.platform = isNativeApp() ? "native" : "web";

  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (removeTimer) {
    clearTimeout(removeTimer);
    removeTimer = null;
  }

  const delay = Math.max(0, Number(durationMs) || 0);

  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (!splash.isConnected) return;
    splash.classList.add("splash-hide");

    removeTimer = setTimeout(() => {
      removeTimer = null;
      if (splash.isConnected) {
        splash.remove();
      }
    }, 450);
  }, delay);
}