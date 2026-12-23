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
  const profile = payload.profile && typeof payload.profile === "object" ? payload.profile : {};
  const candidate =
    payload.avatarUrl ||
    payload.avatar_url ||
    payload.photoURL ||
    payload.photoUrl ||
    profile.avatarUrl ||
    profile.avatar_url ||
    profile.photoURL ||
    profile.photoUrl ||
    profile.avatar ||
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

export function createTimeoutController(timeoutMs = 25000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(new Error("Connection timed out — tap Save to retry.")), timeoutMs)
    : null;
  return {
    signal: controller ? controller.signal : undefined,
    clear: () => {
      if (timer) clearTimeout(timer);
    }
  };
}

function normalizeNetworkError(err, fallback = "Connection timed out — tap Save to retry.") {
  if (!err) return new Error(fallback);
  const msg = String(err?.message || err || "");
  if (
    err?.name === "AbortError" ||
    msg.toLowerCase().includes("aborted") ||
    msg.toLowerCase().includes("timeout")
  ) {
    return new Error(fallback);
  }
  return err instanceof Error ? err : new Error(msg || fallback);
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
          const user = parsed.user && typeof parsed.user === "object" ? parsed.user : {};
          const profile = parsed.profile && typeof parsed.profile === "object" ? parsed.profile : {};
          const uid = String(user.uid || user.id || profile.uid || parsed.uid || parsed.id || "").trim();
          const token = String(parsed.token || user.token || "").trim();
          const email = String(user.email || profile.email || parsed.email || "").trim().toLowerCase();
          if (uid || token || email) {
            const avatar = extractAvatarUrl(parsed) || extractAvatarUrl(user) || extractAvatarUrl(profile);
            const avatarKey = String(
              parsed.avatarKey || user.avatarKey || profile.avatarKey || ""
            ).trim();
            const avatarUpdatedAt =
              parsed.avatarUpdatedAt || user.avatarUpdatedAt || profile.avatarUpdatedAt || "";
            return {
              ...parsed,
              ...profile,
              ...user,
              uid,
              token,
              email,
              avatar,
              avatarUrl: avatar,
              avatarKey,
              avatarUpdatedAt
            };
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
  const incomingAvatar = extractAvatarUrl(session) || existing.avatarUrl || existing.avatar || "";
  const avatarKey = String(
    session.avatarKey ||
      session.user?.avatarKey ||
      session.profile?.avatarKey ||
      existing.avatarKey ||
      ""
  ).trim();
  const avatarUpdatedAt =
    session.avatarUpdatedAt ||
    session.user?.avatarUpdatedAt ||
    session.profile?.avatarUpdatedAt ||
    existing.avatarUpdatedAt ||
    "";

  const merged = {
    ...existing,
    ...session,
    uid: String(session.uid || session.user?.uid || session.profile?.uid || existing.uid || "").trim(),
    token: String(session.token || existing.token || "").trim(),
    email: String(session.email || session.user?.email || existing.email || "").trim().toLowerCase(),
    avatar: incomingAvatar,
    avatarUrl: incomingAvatar,
    avatarKey,
    avatarUpdatedAt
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

export async function backendRequest(path, { method = "GET", body, uid, token, timeoutMs = 25000 } = {}) {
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
  } catch (err) {
    throw normalizeNetworkError(err, "Connection timed out — please try again.");
  } finally {
    timeout.clear();
  }
}

export async function hydrateAccountSession({ uid, token, timeoutMs = 25000 } = {}) {
  const stored = readStoredSession();
  if (!stored) return null;

  const effectiveUid = String(uid || stored.uid || "").trim();
  const effectiveToken = String(token || stored.token || "").trim();
  if (!effectiveUid && !effectiveToken) return stored;

  try {
    const me = await fetchMeBackend({ uid: effectiveUid, token: effectiveToken, timeoutMs });
    const meUser = me?.user && typeof me.user === "object" ? me.user : {};
    const meProfile = me?.profile && typeof me.profile === "object" ? me.profile : {};

    const avatar =
      extractAvatarUrl(me) ||
      extractAvatarUrl(meUser) ||
      extractAvatarUrl(meProfile) ||
      stored.avatarUrl ||
      stored.avatar ||
      "";
    const avatarKey = String(
      me?.avatarKey || meUser.avatarKey || meProfile.avatarKey || stored.avatarKey || ""
    ).trim();
    const avatarUpdatedAt =
      me?.avatarUpdatedAt ||
      me?.updatedAt ||
      meUser.avatarUpdatedAt ||
      meProfile.avatarUpdatedAt ||
      stored.avatarUpdatedAt ||
      "";

    const merged = {
      ...stored,
      ...meProfile,
      ...meUser,
      uid: String(meUser.uid || meProfile.uid || me?.uid || effectiveUid).trim(),
      token: effectiveToken,
      email: String(meUser.email || meProfile.email || me?.email || stored.email || "")
        .trim()
        .toLowerCase(),
      avatar,
      avatarUrl: avatar,
      avatarKey,
      avatarUpdatedAt
    };

    writeStoredSession(merged);
    return merged;
  } catch (_) {
    return stored;
  }
}

export async function registerEmailAccount({ email, password, name, handle, avatarKey, secondaryAvatarKey, timeoutMs = 25000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const data = await backendRequest("/auth/register-email", {
    method: "POST",
    body: { email: cleanEmail, password, name, handle, avatarKey, secondaryAvatarKey },
    timeoutMs
  });
  writeStoredSession({ ...data, ...(data.user || {}), email: cleanEmail });
  const hydrated = await hydrateAccountSession({
    uid: data?.uid || data?.user?.uid,
    token: data?.token,
    timeoutMs
  });
  return { ...data, session: hydrated };
}

export async function loginEmailAccount({ email, password, name, handle, avatarKey, secondaryAvatarKey, timeoutMs = 25000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const data = await backendRequest("/auth/login-email", {
    method: "POST",
    body: { email: cleanEmail, password, name, handle, avatarKey, secondaryAvatarKey },
    timeoutMs
  });
  writeStoredSession({ ...data, ...(data.user || {}), email: cleanEmail });
  const hydrated = await hydrateAccountSession({
    uid: data?.uid || data?.user?.uid,
    token: data?.token,
    timeoutMs
  });
  return { ...data, session: hydrated };
}

export async function registerAccount({ email, name, handle, password, timeoutMs = 25000 } = {}) {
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

export async function loginAccount({ email, handle, password, timeoutMs = 25000 } = {}) {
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

export async function logoutAccount({ token, timeoutMs = 10000 } = {}) {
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

export async function fetchMeBackend({ uid, token, timeoutMs = 25000 } = {}) {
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

export async function uploadAvatarFile(file, { uid, token, timeoutMs = 60000 } = {}) {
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
    const avatarKey = data.key || data.objectKey || stored?.avatarKey || "";
    const avatarUrl = rawUrl ? appendCacheBuster(rawUrl, version) : "";

    writeStoredSession({
      uid: cleanUid,
      token: effectiveToken,
      avatarKey,
      avatar: rawUrl || avatarUrl,
      avatarUrl: rawUrl || avatarUrl,
      avatarUpdatedAt: version
    });

    return {
      ...data,
      key: avatarKey,
      avatarUrl,
      rawAvatarUrl: rawUrl
    };
  } catch (err) {
    throw normalizeNetworkError(err, "Upload timed out — tap Save to retry.");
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
  } catch (err) {
    throw normalizeNetworkError(err, "Video upload timed out — please retry.");
  } finally {
    timeout.clear();
  }
}

export async function fetchVideosBackend({ uid, token, timeoutMs = 25000 } = {}) {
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

export async function updateProfileBackend(patch, { uid, token, timeoutMs = 25000 } = {}) {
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

  const returnedUser = data.user && typeof data.user === "object" ? data.user : {};
  const returnedProfile = data.profile && typeof data.profile === "object" ? data.profile : {};
  const avatarUrl =
    extractAvatarUrl(returnedUser) ||
    extractAvatarUrl(returnedProfile) ||
    extractAvatarUrl(patch) ||
    stored?.avatarUrl ||
    "";
  const avatarKey =
    returnedUser.avatarKey ||
    returnedProfile.avatarKey ||
    patch?.avatarKey ||
    stored?.avatarKey ||
    "";

  writeStoredSession({
    ...returnedProfile,
    ...returnedUser,
    uid: cleanUid,
    token: effectiveToken,
    avatarKey,
    avatar: avatarUrl,
    avatarUrl,
    avatarUpdatedAt: data.updatedAt || Date.now()
  });

  return data;
}
