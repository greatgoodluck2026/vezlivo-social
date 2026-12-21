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

export function appendCacheBuster(url, version = Date.now()) {
  const clean = String(url || "").trim();
  if (!clean) return "";
  if (clean.startsWith("data:") || clean.startsWith("blob:")) return clean;
  try {
    const parsed = new URL(clean);
    parsed.searchParams.set("v", String(version));
    return parsed.toString();
  } catch {
    const sep = clean.includes("?") ? "&" : "?";
    return `${clean}${sep}v=${encodeURIComponent(String(version))}`;
  }
}

export function extractAvatarUrl(payload) {
  if (!payload) return "";
  if (typeof payload === "string") return payload.trim();
  const user = payload.user && typeof payload.user === "object" ? payload.user : payload;
  const candidate =
    payload.avatarUrl ||
    payload.avatar_url ||
    payload.photoURL ||
    payload.photoUrl ||
    user.avatarUrl ||
    user.avatar_url ||
    user.photoURL ||
    user.photoUrl ||
    user.avatar ||
    user.picture ||
    user.image ||
    "";
  return String(candidate || "").trim();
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

export async function uploadAvatarFile(file, { uid, token, timeoutMs = 15000 } = {}) {
  if (!file) throw new Error("No image file selected");

  const cleanUid = String(uid || "").trim();
  if (!cleanUid || cleanUid === "demo-user") {
    throw new Error("Missing signed-in user ID for avatar upload");
  }

  const baseUrl = getBackendUrl();
  const contentType = file.type || "image/jpeg";
  const headers = {
    "Content-Type": contentType,
    "X-User-Id": cleanUid
  };

  if (token) headers["Authorization"] = `Bearer ${token}`;

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/profile/avatar?uid=${encodeURIComponent(cleanUid)}`, {
      method: "PUT",
      headers,
      body: file,
      signal: timeout.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Avatar upload failed (${res.status})`);
    }

    const rawUrl = extractAvatarUrl(data);
    const version = data.updatedAt || Date.now();
    const avatarUrl = rawUrl ? appendCacheBuster(rawUrl, version) : "";

    return {
      ...data,
      key: data.key || data.objectKey || "",
      avatarUrl,
      rawAvatarUrl: rawUrl
    };
  } finally {
    timeout.clear();
  }
}

export async function updateProfileBackend(patch, { uid, token, timeoutMs = 8000 } = {}) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) throw new Error("Missing signed-in user ID for profile update");

  return backendRequest(`/profile?uid=${encodeURIComponent(cleanUid)}`, {
    method: "PATCH",
    body: patch,
    uid: cleanUid,
    token,
    timeoutMs
  });
}
