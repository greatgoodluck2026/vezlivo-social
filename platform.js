export const BACKEND_API_URL = "https://vezlive-backend.vezlivo-api.workers.dev";

const SESSION_STORAGE_KEYS = [
  "vezlivo_session_v1",
  "vezlivo_user",
  "vezlivo_session",
  "vezlivo_auth_user",
  "vz_user",
  "vz_session_user"
];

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

export function readStoredSession() {
  if (typeof window === "undefined") return null;
  for (const key of SESSION_STORAGE_KEYS) {
    for (const store of [localStorage, sessionStorage]) {
      try {
        const raw = store?.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const user = parsed.user && typeof parsed.user === "object" ? parsed.user : parsed;
          const uid = String(user.uid || user.id || parsed.uid || "").trim();
          const token = String(parsed.token || user.token || "").trim();
          const email = String(user.email || parsed.email || "").trim().toLowerCase();
          if (uid || token || email) {
            return { ...user, ...parsed, uid, token, email };
          }
        }
      } catch (_) {}
    }
  }
  return null;
}

export function writeStoredSession(session = {}) {
  if (typeof window === "undefined") return;
  const existing = readStoredSession() || {};
  const merged = {
    ...existing,
    ...session,
    uid: String(session.uid || session.user?.uid || existing.uid || "").trim(),
    token: String(session.token || existing.token || "").trim(),
    email: String(session.email || session.user?.email || existing.email || "").trim().toLowerCase()
  };
  const serialized = JSON.stringify(merged);
  for (const key of ["vezlivo_session_v1", "vezlivo_user"]) {
    for (const store of [localStorage, sessionStorage]) {
      try {
        store?.setItem(key, serialized);
      } catch (_) {}
    }
  }
  try {
    window.__VEZLIVO_UID__ = merged.uid;
    window.__VEZLIVO_AUTH_TOKEN__ = merged.token;
    window.vezlivoSession = merged;
  } catch (_) {}
}

export function clearStoredSession() {
  if (typeof window === "undefined") return;
  for (const key of [...SESSION_STORAGE_KEYS, "vezlivo_auth", "vz_auth_token"]) {
    for (const store of [localStorage, sessionStorage]) {
      try {
        store?.removeItem(key);
      } catch (_) {}
    }
  }
  try {
    window.__VEZLIVO_UID__ = "";
    window.__VEZLIVO_AUTH_TOKEN__ = "";
    window.vezlivoSession = null;
  } catch (_) {}
}

export async function backendRequest(path, { method = "GET", body, uid, token, timeoutMs = 4500 } = {}) {
  const baseUrl = getBackendUrl();
  const normalizedPath = String(path || "").startsWith("/") ? path : `/${path}`;
  const headers = { "Content-Type": "application/json" };

  const stored = readStoredSession();
  const effectiveToken = String(token || stored?.token || "").trim();
  const effectiveUid = String(uid || stored?.uid || "").trim();

  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  } else if (effectiveUid) {
    headers["X-User-Id"] = effectiveUid;
  }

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
      const err = new Error(data.error || `Backend request failed (${res.status})`);
      err.status = res.status;
      err.code = data.code || "";
      throw err;
    }
    return data;
  } finally {
    timeout.clear();
  }
}

export async function registerEmailAccount({ email, password, name, handle, avatarKey, secondaryAvatarKey, timeoutMs = 8000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const data = await backendRequest("/auth/register-email", {
    method: "POST",
    body: { email: cleanEmail, password, name, handle, avatarKey, secondaryAvatarKey },
    timeoutMs
  });
  writeStoredSession({ ...data, ...(data.user || {}), email: cleanEmail });
  return data;
}

export async function loginEmailAccount({ email, password, name, handle, avatarKey, secondaryAvatarKey, timeoutMs = 8000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const data = await backendRequest("/auth/login-email", {
    method: "POST",
    body: { email: cleanEmail, password, name, handle, avatarKey, secondaryAvatarKey },
    timeoutMs
  });
  writeStoredSession({ ...data, ...(data.user || {}), email: cleanEmail });
  return data;
}

export async function registerAccount({ email, name, handle, password, timeoutMs = 8000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const data = await backendRequest("/auth/register", {
    method: "POST",
    body: { email: cleanEmail, name, handle, password },
    timeoutMs
  });
  const user = data.user || { uid: data.uid, email: cleanEmail, name, handle };
  writeStoredSession({
    ...user,
    uid: data.uid || user.uid,
    email: user.email || cleanEmail,
    token: data.token || ""
  });
  return data;
}

export async function loginAccount({ email, handle, password, timeoutMs = 8000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const data = await backendRequest("/auth/login", {
    method: "POST",
    body: { email: cleanEmail, handle, password },
    timeoutMs
  });
  const user = data.user || { uid: data.uid, email: cleanEmail, handle };
  writeStoredSession({
    ...user,
    uid: data.uid || user.uid,
    email: user.email || cleanEmail,
    token: data.token || ""
  });
  return data;
}

export async function logoutAccount({ token, timeoutMs = 5000 } = {}) {
  const stored = readStoredSession();
  const effectiveToken = String(token || stored?.token || "").trim();
  try {
    await backendRequest("/auth/logout", {
      method: "POST",
      token: effectiveToken,
      timeoutMs
    });
  } catch (_) {}
  clearStoredSession();
}

export async function fetchMeBackend({ uid, token, timeoutMs = 6000 } = {}) {
  const stored = readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();
  const query = effectiveUid ? `?uid=${encodeURIComponent(effectiveUid)}` : "";
  return backendRequest(`/me${query}`, {
    method: "GET",
    uid: effectiveUid,
    token: effectiveToken,
    timeoutMs
  });
}

export async function uploadAvatarFile(file, { uid, token, timeoutMs = 15000 } = {}) {
  if (!file) throw new Error("No image file selected");

  const stored = readStoredSession();
  const cleanUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();

  if (!cleanUid || cleanUid === "demo-user") {
    throw new Error("Missing signed-in user ID for avatar upload");
  }

  const baseUrl = getBackendUrl();
  const contentType = file.type || "image/jpeg";
  const headers = {
    "Content-Type": contentType
  };

  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  } else {
    headers["X-User-Id"] = cleanUid;
  }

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

    writeStoredSession({
      uid: cleanUid,
      token: effectiveToken,
      avatar: rawUrl || avatarUrl,
      avatarUrl: rawUrl || avatarUrl
    });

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

export async function uploadVideoFile(file, { uid, token, onProgress, timeoutMs = 120000 } = {}) {
  if (!file) throw new Error("No video file selected");

  const stored = readStoredSession();
  const cleanUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();

  if (!cleanUid || cleanUid === "demo-user") {
    throw new Error("Missing signed-in user ID for video upload");
  }

  const baseUrl = getBackendUrl();
  const params = new URLSearchParams({
    uid: cleanUid,
    filename: file.name || "clip.mp4"
  });

  const headers = {
    "Content-Type": file.type || "video/mp4"
  };

  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  } else {
    headers["X-User-Id"] = cleanUid;
  }

  if (typeof onProgress === "function") onProgress(10);

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/videos/upload?${params.toString()}`, {
      method: "PUT",
      headers,
      body: file,
      signal: timeout.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false || !data?.videoUrl) {
      throw new Error(data.error || `Video upload failed (${res.status})`);
    }
    if (typeof onProgress === "function") onProgress(100);
    return data;
  } finally {
    timeout.clear();
  }
}

export async function fetchVideosBackend({ uid, token, timeoutMs = 8000 } = {}) {
  const stored = readStoredSession();
  const cleanUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();
  const query = cleanUid ? `?uid=${encodeURIComponent(cleanUid)}` : "";
  return backendRequest(`/videos${query}`, {
    method: "GET",
    uid: cleanUid,
    token: effectiveToken,
    timeoutMs
  });
}

export async function updateProfileBackend(patch, { uid, token, timeoutMs = 8000 } = {}) {
  const stored = readStoredSession();
  const cleanUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();
  if (!cleanUid) throw new Error("Missing signed-in user ID for profile update");

  const data = await backendRequest(`/profile?uid=${encodeURIComponent(cleanUid)}`, {
    method: "PATCH",
    body: patch,
    uid: cleanUid,
    token: effectiveToken,
    timeoutMs
  });

  writeStoredSession({
    ...(data.user || {}),
    uid: cleanUid,
    token: effectiveToken
  });

  return data;
}
