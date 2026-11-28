import { isNativeApp } from "./platform.js";

export function runSplash(durationMs = 2000) {
  const splash = document.getElementById("splash-screen");
  if (!splash) return;

  splash.dataset.platform = isNativeApp() ? "native" : "web";

  setTimeout(() => {
    splash.classList.add("splash-hide");
    setTimeout(() => splash.remove(), 450);
  }, durationMs);
}