export const BACKEND_API_URL = "https://vezlive-backend.vezlivo-api.workers.dev";

export function isNativeApp() {
  return Boolean(
    typeof window !== "undefined" &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform()
  );
}

export function normalizeUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

export function createTimeoutController(timeoutMs = 4500) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  return {
    signal: controller ? controller.signal : undefined,
    clear: () => {
      if (timer) clearTimeout(timer);
    }
  };
}

export function getBackendUrl() {
  return normalizeUrl(BACKEND_API_URL);
}

export async function backendRequest(path, { method = "GET", body, uid, token, timeoutMs = 4500 } = {}) {
  const baseUrl = getBackendUrl();
  const normalizedPath = String(path || "").startsWith("/") ? path : `/${path}`;
  const headers = { "Content-Type": "application/json" };

  if (uid) headers["X-User-Id"] = uid;
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(`${baseUrl}${normalizedPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: timeout.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Backend request failed (${res.status})`);
    }
    return data;
  } finally {
    timeout.clear();
  }
}

export async function uploadAvatarFile(file, { uid = "demo-user", token, timeoutMs = 15000 } = {}) {
  if (!file) throw new Error("No image file selected");

  const baseUrl = getBackendUrl();
  const contentType = file.type || "image/jpeg";
  const headers = { "Content-Type": contentType };

  if (uid) headers["X-User-Id"] = uid;
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/profile/avatar?uid=${encodeURIComponent(uid)}`, {
      method: "PUT",
      headers,
      body: file,
      signal: timeout.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Avatar upload failed (${res.status})`);
    }
    return data; // { ok: true, key, avatarUrl }
  } finally {
    timeout.clear();
  }
}
