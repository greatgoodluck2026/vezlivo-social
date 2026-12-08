import { fetchWithTimeout, getGatewayUrl, safeReadJson, safeWriteJson } from "./platform.js";

const ACCOUNT_KEY = "vezlivo_user_account";
const PROFILE_KEY = "vezlivo_profile";
const CREDENTIALS_KEY = "vezlivo_local_credentials";
const GOOGLE_ACCOUNTS_KEY = "vezlivo_google_accounts";
const MIN_AGE = 13;
const ADULT_AGE = 18;
const BIRTH_YEAR_START = 1930;
const BIRTH_YEAR_END = 2026;

const MONTHS = [
  { value: 1, label: "January" },
  { value: 2, label: "February" },
  { value: 3, label: "March" },
  { value: 4, label: "April" },
  { value: 5, label: "May" },
  { value: 6, label: "June" },
  { value: 7, label: "July" },
  { value: 8, label: "August" },
  { value: 9, label: "September" },
  { value: 10, label: "October" },
  { value: 11, label: "November" },
  { value: 12, label: "December" }
];

// Replace with your Google Cloud OAuth 2.0 Web Client ID
export const GOOGLE_CLIENT_ID = "492223797547-su5unujpdqi9e3ji7nge3522hdmrflq4.apps.googleusercontent.com";
export const OWNER_EMAIL = "greatgoodluckp@gmail.com";

let inFlightBundlePromise = null;
let lastBundleFetchedAt = 0;
let lastHydratedSignature = "";

function resolveGatewayUrl() {
  return getGatewayUrl(3000);
}

function normalizeEmail(raw) {
  return String(raw || "").trim().toLowerCase();
}

function isValidEmail(val) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val || "").trim());
}

function suggestNameFromEmail(email) {
  const localPart = String(email || "").split("@")[0] || "Member";
  return (
    localPart
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
      .trim() || "Member"
  );
}

function daysInMonth(month, year) {
  const m = Number(month);
  const y = Number(year);
  if (!Number.isFinite(m) || m < 1 || m > 12) return 31;
  const safeYear = Number.isFinite(y) && y > 0 ? y : 2000;
  return new Date(safeYear, m, 0).getDate();
}

function calculateExactAge(month, day, year, referenceDate = new Date()) {
  const m = Number(month);
  const d = Number(day);
  const y = Number(year);
  if (!Number.isFinite(y) || y <= 0 || !Number.isFinite(m) || m < 1 || m > 12) {
    return null;
  }
  const maxDay = daysInMonth(m, y);
  const safeDay = Number.isFinite(d) && d >= 1 ? Math.min(d, maxDay) : 1;

  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth() + 1;
  const refDay = referenceDate.getDate();

  let age = refYear - y;
  if (refMonth < m || (refMonth === m && refDay < safeDay)) {
    age -= 1;
  }
  return age;
}

function formatLiveAgeSummary(monthVal, dayVal, yearVal) {
  const m = Number(monthVal);
  const y = Number(yearVal);
  const maxDay = daysInMonth(m, y);
  const d = Math.min(Math.max(Number(dayVal) || 1, 1), maxDay);
  const age = calculateExactAge(m, d, y);

  if (age === null) {
    return {
      text: `Minimum age: ${MIN_AGE} years`,
      tone: "neutral"
    };
  }
  if (age < 0) {
    return {
      text: "Future birth date",
      tone: "warn"
    };
  }
  if (age < MIN_AGE) {
    return {
      text: `${age} ${age === 1 ? "year" : "years"} old • Under ${MIN_AGE}+ limit`,
      tone: "warn"
    };
  }
  return {
    text: `${age} ${age === 1 ? "year" : "years"} old`,
    tone: "ok"
  };
}

function getLocalCredentials() {
  const parsed = safeReadJson(CREDENTIALS_KEY, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

function findSavedAccountByEmail(rawEmail) {
  const clean = normalizeEmail(rawEmail);
  if (!clean) return null;

  const creds = getLocalCredentials();
  if (creds[clean]) return creds[clean];

  for (const entry of Object.values(creds)) {
    if (normalizeEmail(entry?.email) === clean) {
      return entry;
    }
  }
  return null;
}

function saveLocalCredential(email, password, meta = {}) {
  const clean = normalizeEmail(email);
  if (!isValidEmail(clean)) return;
  const creds = getLocalCredentials();
  creds[clean] = {
    password: password !== undefined && password !== "" ? String(password) : creds[clean]?.password || "",
    name: meta.name || creds[clean]?.name || "",
    email: clean,
    age: meta.age ?? creds[clean]?.age ?? 18,
    birthYear: meta.birthYear ?? creds[clean]?.birthYear ?? "",
    month: meta.month ?? creds[clean]?.month ?? "",
    day: meta.day ?? creds[clean]?.day ?? "",
    avatar: meta.avatar ?? creds[clean]?.avatar ?? "",
    updatedAt: new Date().toISOString()
  };
  safeWriteJson(CREDENTIALS_KEY, creds);
}

function migrateEmailStorage(oldEmail, newEmail, overrides = {}) {
  const prevClean = normalizeEmail(oldEmail);
  const nextClean = normalizeEmail(newEmail);
  if (!isValidEmail(nextClean)) return;

  const creds = getLocalCredentials();
  const prevCred = prevClean ? creds[prevClean] || findSavedAccountByEmail(prevClean) : null;
  const currentAccount = getCurrentUser() || {};
  const currentProfile = safeReadJson(PROFILE_KEY, {}) || {};

  const mergedMeta = {
    password: overrides.password ?? prevCred?.password ?? "",
    name: overrides.name ?? prevCred?.name ?? currentAccount.name ?? currentProfile.name ?? "",
    email: nextClean,
    age: overrides.age ?? prevCred?.age ?? currentAccount.age ?? 18,
    birthYear: overrides.birthYear ?? prevCred?.birthYear ?? currentAccount.birthYear ?? "",
    month: overrides.month ?? prevCred?.month ?? currentAccount.month ?? "",
    day: overrides.day ?? prevCred?.day ?? currentAccount.day ?? "",
    avatar:
      overrides.avatar ??
      prevCred?.avatar ??
      currentAccount.avatar ??
      currentProfile.avatar ??
      "",
    updatedAt: new Date().toISOString()
  };

  creds[nextClean] = mergedMeta;
  if (prevClean && prevClean !== nextClean && creds[prevClean]) {
    delete creds[prevClean];
  }
  safeWriteJson(CREDENTIALS_KEY, creds);

  const googleList = getSavedGoogleAccounts();
  const updatedGoogle = googleList
    .map((addr) => (addr === prevClean ? nextClean : addr))
    .filter((addr, idx, arr) => isValidEmail(addr) && arr.indexOf(addr) === idx);
  if (!updatedGoogle.includes(nextClean) && nextClean.endsWith("@gmail.com")) {
    updatedGoogle.unshift(nextClean);
  }
  safeWriteJson(GOOGLE_ACCOUNTS_KEY, updatedGoogle.slice(0, 15));
}

function getSavedGoogleAccounts() {
  const list = safeReadJson(GOOGLE_ACCOUNTS_KEY, []);
  const creds = getLocalCredentials();
  const credEmails = Object.values(creds)
    .map((c) => normalizeEmail(c?.email))
    .filter((e) => isValidEmail(e));

  const merged = [OWNER_EMAIL, ...(Array.isArray(list) ? list : []), ...credEmails]
    .map((e) => normalizeEmail(e))
    .filter((e) => isValidEmail(e));

  return [...new Set(merged)];
}

function rememberGoogleAccount(email) {
  const clean = normalizeEmail(email);
  if (!isValidEmail(clean)) return;
  const updated = [...new Set([clean, ...getSavedGoogleAccounts()])];
  safeWriteJson(GOOGLE_ACCOUNTS_KEY, updated.slice(0, 15));
}

function hasRealGoogleClientId() {
  return (
    Boolean(GOOGLE_CLIENT_ID) &&
    !GOOGLE_CLIENT_ID.startsWith("YOUR_GOOGLE_CLIENT_ID") &&
    GOOGLE_CLIENT_ID.endsWith(".apps.googleusercontent.com")
  );
}

async function loadGoogleGsiScript() {
  if (window.google?.accounts?.oauth2) return true;
  if (document.getElementById("google-gsi-script")) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return Boolean(window.google?.accounts?.oauth2);
  }
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.id = "google-gsi-script";
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.oauth2));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

function shouldFallbackToPicker(message = "") {
  const text = String(message || "").toLowerCase();
  return (
    text.includes("popup") ||
    text.includes("closed") ||
    text.includes("blocked") ||
    text.includes("idpiframe") ||
    text.includes("origin_mismatch") ||
    text.includes("not allowed") ||
    !text.trim()
  );
}

function requestGoogleAccountSelection() {
  return new Promise(async (resolve) => {
    if (!hasRealGoogleClientId()) {
      resolve({ ok: false, fallbackToPicker: true });
      return;
    }

    const loaded = await loadGoogleGsiScript();
    if (!loaded || !window.google?.accounts?.oauth2) {
      resolve({ ok: false, fallbackToPicker: true });
      return;
    }

    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    try {
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: "openid email profile",
        prompt: "select_account",
        callback: async (tokenResponse) => {
          if (!tokenResponse || tokenResponse.error || !tokenResponse.access_token) {
            const errText = tokenResponse?.error_description || tokenResponse?.error || "";
            if (shouldFallbackToPicker(errText)) {
              finish({ ok: false, fallbackToPicker: true });
              return;
            }
            finish({
              ok: false,
              error: errText || "Google account selection was cancelled."
            });
            return;
          }

          try {
            const infoRes = await fetchWithTimeout(
              "https://www.googleapis.com/oauth2/v3/userinfo",
              { headers: { Authorization: `Bearer ${tokenResponse.access_token}` } },
              4000
            );
            const profile = await infoRes.json().catch(() => ({}));
            const email = normalizeEmail(profile?.email);
            if (!isValidEmail(email)) {
              finish({ ok: false, fallbackToPicker: true });
              return;
            }

            finish({
              ok: true,
              email,
              name: String(profile?.name || "").trim() || suggestNameFromEmail(email),
              avatar: String(profile?.picture || "").trim()
            });
          } catch {
            finish({ ok: false, fallbackToPicker: true });
          }
        },
        error_callback: (err) => {
          const msg = String(err?.message || err?.type || "");
          if (shouldFallbackToPicker(msg)) {
            finish({ ok: false, fallbackToPicker: true });
            return;
          }
          finish({ ok: false, error: msg || "Google sign-in closed." });
        }
      });

      tokenClient.requestAccessToken({ prompt: "select_account" });
    } catch {
      finish({ ok: false, fallbackToPicker: true });
    }
  });
}

async function sendEmailCode({ email = "", purpose = "reset" }) {
  const cleanEmail = normalizeEmail(email);
  if (!isValidEmail(cleanEmail)) {
    return { ok: false, error: "Enter a valid email address first." };
  }

  try {
    const res = await fetchWithTimeout(
      `${resolveGatewayUrl()}/identity/send-code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, purpose })
      },
      4500
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        banned: Boolean(data?.banned),
        limitReached: Boolean(data?.limitReached),
        error: data?.error || "Could not send verification code."
      };
    }
    return {
      ok: true,
      remainingCodesToday: data?.remainingCodesToday
    };
  } catch (err) {
    return { ok: false, error: err?.message || "Unable to reach verification service." };
  }
}

async function verifyEmailCode({ email = "", code = "" }) {
  const cleanEmail = normalizeEmail(email);
  const cleanCode = String(code || "").trim();

  if (!isValidEmail(cleanEmail)) {
    return { ok: false, error: "Enter a valid email address." };
  }
  if (!cleanCode) {
    return { ok: false, error: "Enter the verification code sent to your email." };
  }

  try {
    const res = await fetchWithTimeout(
      `${resolveGatewayUrl()}/identity/verify-code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, code: cleanCode })
      },
      4500
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false || data?.verified !== true) {
      return { ok: false, error: data?.error || "Invalid or expired verification code." };
    }
    return { ok: true, verified: true };
  } catch (err) {
    return { ok: false, error: err?.message || "Unable to verify code." };
  }
}

export function getCurrentUser() {
  return safeReadJson(ACCOUNT_KEY, null);
}

export function isLoggedIn(user = getCurrentUser()) {
  return Boolean(
    user &&
      typeof user.name === "string" &&
      user.name.trim().length >= 2 &&
      typeof user.email === "string" &&
      isValidEmail(user.email) &&
      Number.isFinite(Number(user.age)) &&
      Number(user.age) >= MIN_AGE &&
      Number(user.age) <= 120
  );
}

export function isOwnerUser(user = getCurrentUser()) {
  if (!user || !user.email) return false;
  return normalizeEmail(user.email) === normalizeEmail(OWNER_EMAIL);
}

export function logoutUser() {
  lastHydratedSignature = "";
  lastBundleFetchedAt = 0;
  try {
    localStorage.removeItem(ACCOUNT_KEY);
    localStorage.removeItem(PROFILE_KEY);
  } catch (_) {}
}

export function getInitials(name) {
  const clean = String(name || "").trim();
  if (!clean) return "U";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function buildHandle(name) {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 16);
  return `@${slug || "member"}`;
}

function emitAccountHydrated(bundle) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  const posts = Array.isArray(bundle?.posts) ? bundle.posts : [];
  const clips = Array.isArray(bundle?.clips) ? bundle.clips : [];
  const messages = Array.isArray(bundle?.messages) ? bundle.messages : [];
  const u = bundle?.user || null;

  const signature = JSON.stringify({
    uid: u?.uid || "",
    name: u?.name || "",
    bio: u?.bio || "",
    avatar: u?.avatar || "",
    postCount: posts.length,
    clipCount: clips.length,
    msgCount: messages.length
  });

  if (signature === lastHydratedSignature) {
    return;
  }
  lastHydratedSignature = signature;

  try {
    window.dispatchEvent(
      new CustomEvent("vezlivo:account-hydrated", {
        detail: {
          user: u,
          posts,
          clips,
          messages
        }
      })
    );
  } catch (_) {}
}

export function saveUserAccount({
  name,
  email = "",
  previousEmail = "",
  phone = "",
  age = 18,
  birthYear = "",
  month = "",
  day = "",
  year = "",
  bio = "",
  avatar = "",
  clearAvatar = false,
  provider = "email",
  likedIds = undefined,
  favoritedIds = undefined,
  settings = undefined
}) {
  const existingAccount = getCurrentUser() || {};
  const existingProfile = safeReadJson(PROFILE_KEY, {}) || {};

  const cleanEmail = normalizeEmail(email);
  const prevCleanEmail = normalizeEmail(previousEmail);
  const sameUser =
    (cleanEmail && normalizeEmail(existingAccount.email) === cleanEmail) ||
    (prevCleanEmail && normalizeEmail(existingAccount.email) === prevCleanEmail) ||
    (!cleanEmail && existingAccount.name);

  if (prevCleanEmail && cleanEmail && prevCleanEmail !== cleanEmail) {
    migrateEmailStorage(prevCleanEmail, cleanEmail, {
      name: name ?? existingAccount.name ?? existingProfile.name,
      age,
      birthYear,
      month,
      day,
      avatar: clearAvatar ? "" : avatar || existingAccount.avatar || existingProfile.avatar || ""
    });
  }

  const trimmedName = String(
    name || (sameUser ? existingAccount.name || existingProfile.name : "") || "Member"
  ).trim();
  const numericAge = Number(age || (sameUser ? existingAccount.age : 0)) || 18;
  const primaryId = cleanEmail || buildHandle(trimmedName);

  const nextAvatar = clearAvatar
    ? ""
    : typeof avatar === "string" && avatar.trim().length > 0
    ? avatar.trim()
    : sameUser
    ? existingAccount.avatar || existingProfile.avatar || ""
    : "";

  const resolvedPhone =
    typeof phone === "string" && phone.trim()
      ? phone.trim()
      : sameUser
      ? existingAccount.phone || ""
      : "";

  const resolvedYear =
    year || birthYear || (sameUser ? existingAccount.year || existingAccount.birthYear || "" : "");

  const resolvedLikedIds = Array.isArray(likedIds)
    ? likedIds
    : sameUser && Array.isArray(existingAccount.likedIds)
    ? existingAccount.likedIds
    : [];

  const resolvedFavoritedIds = Array.isArray(favoritedIds)
    ? favoritedIds
    : sameUser && Array.isArray(existingAccount.favoritedIds)
    ? existingAccount.favoritedIds
    : [];

  const resolvedSettings =
    settings && typeof settings === "object"
      ? { ...(sameUser && existingAccount.settings ? existingAccount.settings : {}), ...settings }
      : sameUser && existingAccount.settings && typeof existingAccount.settings === "object"
      ? existingAccount.settings
      : {};

  const account = {
    uid: sameUser && existingAccount.uid ? existingAccount.uid : `id_${primaryId}`,
    name: trimmedName,
    email: cleanEmail,
    phone: resolvedPhone,
    provider: sameUser && existingAccount.provider ? existingAccount.provider : provider,
    handle: buildHandle(trimmedName),
    initials: getInitials(trimmedName),
    age: numericAge,
    birthYear: resolvedYear,
    month: month || (sameUser ? existingAccount.month || "" : ""),
    day: day || (sameUser ? existingAccount.day || "" : ""),
    year: resolvedYear,
    bio:
      typeof bio === "string" && bio.trim().length > 0
        ? bio.trim()
        : sameUser && (existingAccount.bio || existingProfile.bio)
        ? existingAccount.bio || existingProfile.bio
        : "Member of Vezlivo • Create • Share • Connect",
    avatar: nextAvatar,
    likedIds: resolvedLikedIds,
    favoritedIds: resolvedFavoritedIds,
    settings: resolvedSettings,
    banned: false,
    updatedAt: new Date().toISOString()
  };

  safeWriteJson(ACCOUNT_KEY, account);
  safeWriteJson(PROFILE_KEY, {
    name: account.name,
    email: account.email,
    phone: account.phone,
    handle: account.handle,
    bio: account.bio,
    avatar: account.avatar
  });

  if (cleanEmail) {
    saveLocalCredential(cleanEmail, undefined, {
      name: account.name,
      email: cleanEmail,
      age: account.age,
      birthYear: account.birthYear,
      month: account.month,
      day: account.day,
      avatar: account.avatar
    });
  }

  return account;
}

export async function fetchRemoteAccountBundle({
  uid = "",
  email = "",
  phone = "",
  handle = "",
  force = false
} = {}) {
  const current = getCurrentUser();
  const qUid = String(uid || current?.uid || "").trim();
  const qEmail = normalizeEmail(email || current?.email);
  const qPhone = String(phone || current?.phone || "").trim();
  const qHandle = String(handle || current?.handle || "").trim();
  if (!qUid && !qEmail && !qPhone && !qHandle) return null;

  const now = Date.now();
  if (!force && inFlightBundlePromise) {
    return inFlightBundlePromise;
  }
  if (!force && now - lastBundleFetchedAt < 4000 && current) {
    return {
      user: current,
      posts: [],
      clips: [],
      messages: []
    };
  }

  const params = new URLSearchParams();
  if (qUid) params.set("uid", qUid);
  if (qEmail) params.set("email", qEmail);
  if (qPhone) params.set("phone", qPhone);
  if (qHandle) params.set("handle", qHandle);

  inFlightBundlePromise = (async () => {
    try {
      const res = await fetchWithTimeout(
        `${resolveGatewayUrl()}/identity/me?${params.toString()}`,
        { cache: "no-store" },
        3500
      );
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      if (!data?.ok || !data?.user) return null;

      lastBundleFetchedAt = Date.now();
      const remote = data.user;
      const localAvatar = String(
        current?.avatar || safeReadJson(PROFILE_KEY, {})?.avatar || ""
      ).trim();
      const remoteAvatar = String(remote.avatar || "").trim();
      const chosenAvatar = remoteAvatar || localAvatar;

      const savedUser = saveUserAccount({
        name: remote.name || current?.name || "Member",
        email: remote.email || current?.email || "",
        phone: remote.phone || current?.phone || "",
        age: Number(remote.age || current?.age) || 18,
        month: remote.month ?? current?.month ?? "",
        day: remote.day ?? current?.day ?? "",
        year: remote.year ?? remote.birthYear ?? current?.year ?? current?.birthYear ?? "",
        bio: remote.bio ?? current?.bio ?? "",
        avatar: chosenAvatar,
        clearAvatar: !chosenAvatar,
        provider: remote.provider || current?.provider || "email",
        likedIds: Array.isArray(remote.likedIds) ? remote.likedIds : current?.likedIds,
        favoritedIds: Array.isArray(remote.favoritedIds) ? remote.favoritedIds : current?.favoritedIds,
        settings: remote.settings && typeof remote.settings === "object" ? remote.settings : current?.settings
      });

      const bundle = {
        user: savedUser,
        posts: Array.isArray(data.posts) ? data.posts : [],
        clips: Array.isArray(data.clips) ? data.clips : [],
        messages: Array.isArray(data.messages) ? data.messages : []
      };
      emitAccountHydrated(bundle);
      return bundle;
    } catch {
      return null;
    } finally {
      inFlightBundlePromise = null;
    }
  })();

  return inFlightBundlePromise;
}

export async function fetchRemoteProfile({ email = "", handle = "" } = {}) {
  const bundle = await fetchRemoteAccountBundle({ email, handle });
  if (bundle?.user) return bundle.user;

  const current = getCurrentUser();
  const qEmail = normalizeEmail(email || current?.email);
  const qHandle = String(handle || current?.handle || "").trim();
  if (!qEmail && !qHandle) return null;

  const params = new URLSearchParams();
  if (qEmail) params.set("email", qEmail);
  if (qHandle) params.set("handle", qHandle);

  try {
    const res = await fetchWithTimeout(
      `${resolveGatewayUrl()}/identity/profile?${params.toString()}`,
      { cache: "no-store" },
      3500
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    if (!data?.ok || !data?.user) return null;

    const remote = data.user;
    const localAvatar = String(
      current?.avatar || safeReadJson(PROFILE_KEY, {})?.avatar || ""
    ).trim();
    const remoteAvatar = String(remote.avatar || "").trim();
    const chosenAvatar = remoteAvatar || localAvatar;

    return saveUserAccount({
      name: remote.name || current?.name || "Member",
      email: remote.email || current?.email || "",
      phone: remote.phone || current?.phone || "",
      age: Number(remote.age || current?.age) || 18,
      month: remote.month ?? current?.month ?? "",
      day: remote.day ?? current?.day ?? "",
      year: remote.year ?? remote.birthYear ?? current?.year ?? current?.birthYear ?? "",
      bio: remote.bio ?? current?.bio ?? "",
      avatar: chosenAvatar,
      clearAvatar: !chosenAvatar,
      provider: remote.provider || current?.provider || "email",
      likedIds: Array.isArray(remote.likedIds) ? remote.likedIds : current?.likedIds,
      favoritedIds: Array.isArray(remote.favoritedIds) ? remote.favoritedIds : current?.favoritedIds,
      settings: remote.settings && typeof remote.settings === "object" ? remote.settings : current?.settings
    });
  } catch {
    return null;
  }
}

async function syncAccountToBackend(account, password = "", { emitHydrate = false } = {}) {
  try {
    const savedCred = findSavedAccountByEmail(account?.email);
    const effectivePassword = password || savedCred?.password || "";
    const payload = {
      ...account,
      ...(effectivePassword ? { password: effectivePassword } : {})
    };
    const res = await fetchWithTimeout(
      `${resolveGatewayUrl()}/identity/sync`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      },
      4000
    );
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 || data?.banned) {
      return { banned: true, error: data?.error || "Account is banned." };
    }
    if (res.status === 401) {
      return {
        banned: false,
        unauthorized: true,
        error: data?.error || "Incorrect password for existing account."
      };
    }
    if (emitHydrate && res.ok && data?.user) {
      emitAccountHydrated(data);
    }
    return { banned: false, user: data?.user || account, bundle: data, synced: res.ok };
  } catch {
    return { banned: false, user: account, synced: false };
  }
}

export async function fetchAllUsersForOwner() {
  const current = getCurrentUser();
  if (!isOwnerUser(current)) return [];
  try {
    const res = await fetchWithTimeout(
      `${resolveGatewayUrl()}/identity/users?ownerEmail=${encodeURIComponent(current.email)}`,
      {},
      4000
    );
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.users) ? data.users : [];
  } catch {
    return [];
  }
}

export async function setUserBanStatus(targetEmail, banned) {
  const current = getCurrentUser();
  if (!isOwnerUser(current)) return { ok: false, error: "Not authorized" };
  try {
    const res = await fetchWithTimeout(
      `${resolveGatewayUrl()}/identity/ban`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerEmail: current.email,
          email: normalizeEmail(targetEmail),
          banned: Boolean(banned)
        })
      },
      4000
    );
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, ...data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function renderBirthdayPickerHtml({
  monthPrefix,
  selectedMonth,
  selectedDay,
  selectedYear,
  labelText = "Birthday (Month / Day / Year)"
}) {
  const mVal = Number(selectedMonth) || 1;
  const yVal = Number(selectedYear) || 2008;
  const maxDays = daysInMonth(mVal, yVal);
  const dVal = Math.min(Number(selectedDay) || 1, maxDays);

  const years = [];
  for (let yr = BIRTH_YEAR_END; yr >= BIRTH_YEAR_START; yr -= 1) {
    years.push(yr);
  }
  if (!years.includes(yVal) && Number.isFinite(yVal) && yVal > 0) {
    years.unshift(yVal);
  }

  const days = [];
  for (let dayNum = 1; dayNum <= maxDays; dayNum += 1) {
    days.push(dayNum);
  }

  const ageInfo = formatLiveAgeSummary(mVal, dVal, yVal);

  return `
    <div class="vz-auth-field">
      <div class="vz-auth-bday-header">
        <label class="vz-auth-label" style="margin: 0;">${escapeAttr(labelText)}</label>
        <span
          id="${escapeAttr(monthPrefix)}-age-readout"
          class="vz-auth-age-pill vz-auth-age-pill--${ageInfo.tone}"
        >
          ${escapeAttr(ageInfo.text)}
        </span>
      </div>
      <div class="vz-auth-bday-grid">
        <select
          id="${escapeAttr(monthPrefix)}-month-select"
          aria-label="Birth month"
          class="vz-auth-input vz-auth-select"
        >
          ${MONTHS.map(
            (m) =>
              `<option value="${m.value}" ${m.value === mVal ? "selected" : ""}>${escapeAttr(
                m.label
              )}</option>`
          ).join("")}
        </select>

        <select
          id="${escapeAttr(monthPrefix)}-day-select"
          aria-label="Birth day"
          class="vz-auth-input vz-auth-select"
        >
          ${days
            .map(
              (dayNum) =>
                `<option value="${dayNum}" ${dayNum === dVal ? "selected" : ""}>${dayNum}</option>`
            )
            .join("")}
        </select>

        <select
          id="${escapeAttr(monthPrefix)}-year-select"
          aria-label="Birth year"
          class="vz-auth-input vz-auth-select"
        >
          ${years
            .map(
              (yr) =>
                `<option value="${yr}" ${yr === yVal ? "selected" : ""}>${yr}</option>`
            )
            .join("")}
        </select>
      </div>
      <div class="vz-auth-hint">
        Minimum age required is ${MIN_AGE} years. Your age updates automatically when you change your birthday.
      </div>
    </div>
  `;
}

function validateBirthdaySelection(monthVal, dayVal, yearVal) {
  const m = Number(monthVal);
  const y = Number(yearVal);
  const maxDay = daysInMonth(m, y);
  const d = Math.min(Math.max(Number(dayVal) || 1, 1), maxDay);

  if (!Number.isFinite(y) || y < BIRTH_YEAR_START || y > BIRTH_YEAR_END) {
    return {
      ok: false,
      error: `Select a valid birth year between ${BIRTH_YEAR_START} and ${BIRTH_YEAR_END}.`
    };
  }

  const computedAge = calculateExactAge(m, d, y);
  if (computedAge === null || computedAge < MIN_AGE) {
    return {
      ok: false,
      error: `You must be at least ${MIN_AGE} years old to create an account.`
    };
  }

  return {
    ok: true,
    age: computedAge,
    month: String(m),
    day: String(d),
    year: String(y)
  };
}

function readImageFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read selected image."));
    reader.readAsDataURL(file);
  });
}

export async function openOwnerUsersModal() {
  const current = getCurrentUser();
  if (!isOwnerUser(current)) {
    await showNoticeModal(
      "Owner Access Only",
      "Only the platform owner can view user emails and manage bans."
    );
    return;
  }

  const old = document.getElementById("vezlivo-owner-modal");
  if (old) old.remove();

  const backdrop = document.createElement("div");
  backdrop.id = "vezlivo-owner-modal";
  backdrop.className = "vz-auth-backdrop";
  backdrop.innerHTML = `
    <div class="vz-auth-sheet" role="dialog" aria-modal="true" aria-label="Users & Moderation">
      <div class="vz-auth-topbar">
        <h3 class="vz-auth-heading">Owner — Users &amp; Emails</h3>
        <button type="button" id="owner-close-btn" class="vz-auth-close" aria-label="Close">✕</button>
      </div>
      <div id="owner-users-list" class="vz-auth-body">
        <div class="vz-auth-hint">Loading users...</div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const closeBtn = backdrop.querySelector("#owner-close-btn");
  const listEl = backdrop.querySelector("#owner-users-list");

  const close = () => backdrop.remove();
  closeBtn.addEventListener("click", close);

  const renderList = async () => {
    const users = await fetchAllUsersForOwner();
    if (!users.length) {
      listEl.innerHTML = `<div class="vz-auth-hint">No users recorded on gateway yet.</div>`;
      return;
    }

    listEl.innerHTML = users
      .map((u) => {
        const isBanned = Boolean(u.banned);
        const isSelf = normalizeEmail(u.email) === normalizeEmail(current.email);
        return `
          <div class="vz-auth-user-card">
            <div style="font-weight:700;color:#0f172a;">${escapeAttr(u.name || "Member")} <span style="color:#64748b;font-weight:500;">(${escapeAttr(u.handle || "@member")})</span></div>
            <div class="vz-auth-hint">Email: <strong>${escapeAttr(u.email || "No email")}</strong></div>
            <div class="vz-auth-hint">Status: <strong>${isBanned ? "BANNED" : "Active"}</strong></div>
            ${
              isSelf
                ? `<div class="vz-auth-hint">Owner account</div>`
                : `<div class="vz-auth-row-actions">
                     <button type="button" class="${
                       isBanned ? "vz-auth-btn-primary" : "vz-auth-btn-secondary"
                     } owner-ban-btn" data-email="${escapeAttr(u.email)}" data-banned="${
                       isBanned ? "false" : "true"
                     }">
                       ${isBanned ? "Unban User" : "Ban User"}
                     </button>
                   </div>`
            }
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".owner-ban-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const targetEmail = btn.getAttribute("data-email");
        const nextBanned = btn.getAttribute("data-banned") === "true";
        btn.disabled = true;
        await setUserBanStatus(targetEmail, nextBanned);
        await renderList();
      });
    });
  };

  await renderList();
}

function showNoticeModal(title, message) {
  return new Promise((resolve) => {
    const old = document.getElementById("vezlivo-auth-modal");
    if (old) old.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "vezlivo-auth-modal";
    backdrop.className = "vz-auth-backdrop";
    backdrop.innerHTML = `
      <div class="vz-auth-sheet" role="dialog" aria-modal="true">
        <div class="vz-auth-topbar">
          <h3 class="vz-auth-heading">${escapeAttr(title)}</h3>
          <button type="button" id="auth-close-btn" class="vz-auth-close" aria-label="Close">✕</button>
        </div>
        <div class="vz-auth-body">
          <p class="vz-auth-subtitle">${escapeAttr(message)}</p>
          <button type="button" id="auth-ok-btn" class="vz-auth-btn-primary">OK</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    const done = () => {
      backdrop.remove();
      resolve(false);
    };

    backdrop.querySelector("#auth-close-btn").addEventListener("click", done);
    backdrop.querySelector("#auth-ok-btn").addEventListener("click", done);
  });
}

function escapeAttr(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function runSocialAuthModal() {
  return new Promise((resolve) => {
    const old = document.getElementById("vezlivo-auth-modal");
    if (old) old.remove();

    const existingUser = getCurrentUser();
    const existingProfile = safeReadJson(PROFILE_KEY, {}) || {};
    const state = {
      mode: "login",
      showPassword: false,
      email: normalizeEmail(existingUser?.email),
      password: "",
      name: existingUser?.name || "",
      signupMonth: "1",
      signupDay: "1",
      signupYear: "2008",
      verificationCode: "",
      codeSent: false,
      codeVerified: false,
      infoMsg: "",
      googleEmail: "",
      googleOriginalName: "",
      googleSetupName: "",
      googleSetupMonth: "1",
      googleSetupDay: "1",
      googleSetupYear: "2008",
      googleSetupAvatar: "",
      errorMsg: "",
      resetSent: false
    };

    const backdrop = document.createElement("div");
    backdrop.id = "vezlivo-auth-modal";
    backdrop.className = "vz-auth-backdrop";

    const closeModal = (val) => {
      backdrop.remove();
      resolve(val);
    };

    const captureCurrentInputs = () => {
      const loginEmail = backdrop.querySelector("#login-email-input");
      const loginPass = backdrop.querySelector("#login-pass-input");
      const signupName = backdrop.querySelector("#signup-name-input");
      const signupEmail = backdrop.querySelector("#signup-email-input");
      const signupPass = backdrop.querySelector("#signup-pass-input");
      const signupMonth = backdrop.querySelector("#signup-bday-month-select");
      const signupDay = backdrop.querySelector("#signup-bday-day-select");
      const signupYear = backdrop.querySelector("#signup-bday-year-select");
      const codeInput = backdrop.querySelector("#verification-code-input");
      const forgotEmail = backdrop.querySelector("#forgot-email-input");
      const forgotPass = backdrop.querySelector("#forgot-new-pass-input");
      const googleEmailInput = backdrop.querySelector("#google-email-input");
      const googleSetupNameInput = backdrop.querySelector("#google-setup-name-input");
      const googleSetupMonth = backdrop.querySelector("#google-bday-month-select");
      const googleSetupDay = backdrop.querySelector("#google-bday-day-select");
      const googleSetupYear = backdrop.querySelector("#google-bday-year-select");

      if (loginEmail) state.email = normalizeEmail(loginEmail.value);
      if (loginPass) state.password = loginPass.value;
      if (signupName) state.name = signupName.value;
      if (signupEmail) state.email = normalizeEmail(signupEmail.value);
      if (signupPass) state.password = signupPass.value;
      if (signupMonth) state.signupMonth = signupMonth.value;
      if (signupDay) state.signupDay = signupDay.value;
      if (signupYear) state.signupYear = signupYear.value;
      if (codeInput) state.verificationCode = codeInput.value;
      if (forgotEmail) state.email = normalizeEmail(forgotEmail.value);
      if (forgotPass) state.password = forgotPass.value;
      if (googleEmailInput) state.googleEmail = normalizeEmail(googleEmailInput.value);
      if (googleSetupNameInput) state.googleSetupName = googleSetupNameInput.value;
      if (googleSetupMonth) state.googleSetupMonth = googleSetupMonth.value;
      if (googleSetupDay) state.googleSetupDay = googleSetupDay.value;
      if (googleSetupYear) state.googleSetupYear = googleSetupYear.value;
    };

    const wireBirthdayChangeListeners = (prefix, getMonth, getDay, getYear, setMonth, setDay, setYear) => {
      const mSel = backdrop.querySelector(`#${prefix}-month-select`);
      const dSel = backdrop.querySelector(`#${prefix}-day-select`);
      const ySel = backdrop.querySelector(`#${prefix}-year-select`);
      const readoutEl = backdrop.querySelector(`#${prefix}-age-readout`);

      const refreshAgeReadout = () => {
        const info = formatLiveAgeSummary(getMonth(), getDay(), getYear());
        if (readoutEl) {
          readoutEl.textContent = info.text;
          readoutEl.className = `vz-auth-age-pill vz-auth-age-pill--${info.tone}`;
        }
      };

      const refreshDays = () => {
        captureCurrentInputs();
        const mNum = Number(getMonth()) || 1;
        const yNum = Number(getYear()) || 2008;
        const maxD = daysInMonth(mNum, yNum);
        const curD = Math.min(Number(getDay()) || 1, maxD);
        setDay(String(curD));
        if (dSel) {
          dSel.innerHTML = Array.from({ length: maxD }, (_, idx) => {
            const num = idx + 1;
            return `<option value="${num}" ${num === curD ? "selected" : ""}>${num}</option>`;
          }).join("");
        }
        refreshAgeReadout();
      };

      mSel?.addEventListener("change", () => {
        setMonth(mSel.value);
        refreshDays();
      });
      ySel?.addEventListener("change", () => {
        setYear(ySel.value);
        refreshDays();
      });
      dSel?.addEventListener("change", () => {
        setDay(dSel.value);
        refreshAgeReadout();
      });

      refreshAgeReadout();
    };

    const finalizeUser = async (
      {
        name,
        email = "",
        age = 18,
        birthYear = "",
        month = "",
        day = "",
        year = "",
        password = "",
        avatar = "",
        bio = "",
        provider = "email",
        likedIds = undefined,
        favoritedIds = undefined,
        settings = undefined,
        bundle = null
      },
      showErrorFn
    ) => {
      const cleanEmail = normalizeEmail(email);
      if (!isValidEmail(cleanEmail)) {
        showErrorFn("Enter a valid email address.");
        return;
      }

      const matchedCred = findSavedAccountByEmail(cleanEmail);
      const fallbackAvatar =
        String(existingUser?.avatar || existingProfile?.avatar || matchedCred?.avatar || "").trim();
      const requestedAvatar = String(avatar || "").trim() || fallbackAvatar;

      const cleanName =
        String(name || "").trim() ||
        String(matchedCred?.name || existingUser?.name || "").trim() ||
        suggestNameFromEmail(cleanEmail);
      const numericAge = Number(age) > 0 ? Number(age) : Number(matchedCred?.age) || 18;
      const resolvedYear = year || birthYear || matchedCred?.birthYear || "";

      const candidate = {
        uid: `id_${cleanEmail}`,
        name: cleanName,
        email: cleanEmail,
        provider,
        handle: buildHandle(cleanName),
        initials: getInitials(cleanName),
        age: numericAge,
        birthYear: resolvedYear,
        month: month || matchedCred?.month || "",
        day: day || matchedCred?.day || "",
        year: resolvedYear,
        bio:
          typeof bio === "string" && bio.trim().length > 0
            ? bio.trim()
            : existingUser?.bio ||
              existingProfile?.bio ||
              "Member of Vezlivo • Create • Share • Connect",
        avatar: requestedAvatar,
        likedIds,
        favoritedIds,
        settings
      };

      const syncResult = await syncAccountToBackend(candidate, password, { emitHydrate: false });
      if (syncResult.banned) {
        logoutUser();
        showErrorFn("This account has been banned.");
        return;
      }
      if (syncResult.unauthorized) {
        showErrorFn(syncResult.error || "Incorrect password for existing account.");
        return;
      }

      const syncedUser = syncResult.user || {};
      const syncedAvatar = String(syncedUser.avatar || "").trim();
      const finalAvatar = syncedAvatar || requestedAvatar;

      const saved = saveUserAccount({
        ...candidate,
        ...syncedUser,
        name: String(syncedUser.name || candidate.name).trim() || candidate.name,
        age: Number(syncedUser.age || candidate.age) || numericAge,
        avatar: finalAvatar,
        clearAvatar: !finalAvatar,
        likedIds: Array.isArray(syncedUser.likedIds) ? syncedUser.likedIds : candidate.likedIds,
        favoritedIds: Array.isArray(syncedUser.favoritedIds)
          ? syncedUser.favoritedIds
          : candidate.favoritedIds,
        settings:
          syncedUser.settings && typeof syncedUser.settings === "object"
            ? syncedUser.settings
            : candidate.settings
      });

      saveLocalCredential(cleanEmail, password, {
        name: saved.name,
        email: cleanEmail,
        age: saved.age,
        birthYear: saved.birthYear,
        month: saved.month,
        day: saved.day,
        avatar: finalAvatar
      });

      if (bundle) {
        emitAccountHydrated({ ...bundle, user: saved });
      }

      if (provider === "google") {
        rememberGoogleAccount(cleanEmail);
      }

      closeModal(saved);
    };

    const openGoogleQuickSetup = ({ email, name = "", avatar = "" }) => {
      const cleanEmail = normalizeEmail(email);
      const matchedCred = findSavedAccountByEmail(cleanEmail);
      const existingAvatar = String(
        avatar ||
          matchedCred?.avatar ||
          existingUser?.avatar ||
          existingProfile?.avatar ||
          ""
      ).trim();
      const emailOrGoogleName =
        String(matchedCred?.name || name || "").trim() || suggestNameFromEmail(cleanEmail);

      state.googleEmail = cleanEmail;
      state.googleOriginalName = emailOrGoogleName;
      state.googleSetupName = emailOrGoogleName;
      state.googleSetupMonth = String(matchedCred?.month || existingUser?.month || "1");
      state.googleSetupDay = String(matchedCred?.day || existingUser?.day || "1");
      state.googleSetupYear = String(
        matchedCred?.birthYear || existingUser?.birthYear || existingUser?.year || "2008"
      );
      state.googleSetupAvatar = existingAvatar;
      state.errorMsg = "";
      state.mode = "google_setup";
      renderModal();
    };

    const handleContinueWithGoogle = async (showErrorFn) => {
      captureCurrentInputs();
      const googleRes = await requestGoogleAccountSelection();

      if (googleRes.ok) {
        rememberGoogleAccount(googleRes.email);
        openGoogleQuickSetup({
          email: googleRes.email,
          name: googleRes.name,
          avatar: googleRes.avatar || ""
        });
        return;
      }

      if (googleRes.fallbackToPicker) {
        state.errorMsg = "";
        state.mode = "google_picker";
        renderModal();
        return;
      }

      if (googleRes.error) {
        showErrorFn(googleRes.error);
      }
    };

    const renderModal = () => {
      const titleText =
        state.mode === "login"
          ? "Log in to Vezlivo"
          : state.mode === "signup"
          ? "Create your account"
          : state.mode === "forgot"
          ? "Reset password"
          : state.mode === "google_setup"
          ? "Set up your profile"
          : "Choose a Google account";

      const subtitleText =
        state.mode === "login"
          ? "Welcome back. Sign in to continue creating and sharing."
          : state.mode === "signup"
          ? "Join Vezlivo with your name, email, and birthday."
          : state.mode === "forgot"
          ? "Verify your email code to set a new password."
          : state.mode === "google_setup"
          ? `Signed in with ${state.googleEmail}. Customize your name, birthday, and photo.`
          : "Select a saved Google account or enter an email to continue.";

      let bodyHtml = "";

      if (state.mode === "login") {
        bodyHtml = `
          <div class="vz-auth-tabs">
            <button type="button" id="tab-login-btn" class="vz-auth-tab active">Log in</button>
            <button type="button" id="tab-signup-btn" class="vz-auth-tab">Sign up</button>
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="login-email-input">Email</label>
            <input
              id="login-email-input"
              type="email"
              class="vz-auth-input"
              placeholder="name@example.com"
              value="${escapeAttr(state.email)}"
              autocomplete="email"
            />
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="login-pass-input">Password</label>
            <div class="vz-auth-input-group">
              <input
                id="login-pass-input"
                type="${state.showPassword ? "text" : "password"}"
                class="vz-auth-input"
                placeholder="Enter password"
                value="${escapeAttr(state.password)}"
                autocomplete="current-password"
              />
              <button type="button" id="toggle-pass-btn" class="vz-auth-mini-btn">
                ${state.showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <div class="vz-auth-right-link">
            <button type="button" id="forgot-pass-link" class="vz-auth-link">
              Forgot password?
            </button>
          </div>

          <div id="auth-error-msg" class="vz-auth-error ${state.errorMsg ? "" : "hidden"}">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="vz-auth-stack">
            <button type="button" id="login-submit-btn" class="vz-auth-btn-primary">Log in</button>
            <div class="vz-auth-divider"><span>or</span></div>
            <button type="button" id="google-auth-btn" class="vz-auth-btn-google">Continue with Google</button>
          </div>
        `;
      } else if (state.mode === "signup") {
        bodyHtml = `
          <div class="vz-auth-tabs">
            <button type="button" id="tab-login-btn" class="vz-auth-tab">Log in</button>
            <button type="button" id="tab-signup-btn" class="vz-auth-tab active">Sign up</button>
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="signup-name-input">Full name or nickname</label>
            <input
              id="signup-name-input"
              type="text"
              class="vz-auth-input"
              placeholder="Your name or nickname"
              value="${escapeAttr(state.name)}"
            />
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="signup-email-input">Email</label>
            <input
              id="signup-email-input"
              type="email"
              class="vz-auth-input"
              placeholder="name@example.com"
              value="${escapeAttr(state.email)}"
              autocomplete="email"
            />
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="signup-pass-input">Password</label>
            <div class="vz-auth-input-group">
              <input
                id="signup-pass-input"
                type="${state.showPassword ? "text" : "password"}"
                class="vz-auth-input"
                placeholder="Create password (min 4 chars)"
                value="${escapeAttr(state.password)}"
              />
              <button type="button" id="toggle-pass-btn" class="vz-auth-mini-btn">
                ${state.showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          ${renderBirthdayPickerHtml({
            monthPrefix: "signup-bday",
            selectedMonth: state.signupMonth,
            selectedDay: state.signupDay,
            selectedYear: state.signupYear
          })}

          <div id="auth-error-msg" class="vz-auth-error ${state.errorMsg ? "" : "hidden"}">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="vz-auth-stack">
            <button type="button" id="signup-submit-btn" class="vz-auth-btn-primary">Create account</button>
            <div class="vz-auth-divider"><span>or</span></div>
            <button type="button" id="google-auth-btn" class="vz-auth-btn-google">Continue with Google</button>
          </div>
        `;
      } else if (state.mode === "forgot") {
        bodyHtml = `
          <div class="vz-auth-field">
            <label class="vz-auth-label" for="forgot-email-input">Email</label>
            <div class="vz-auth-input-group">
              <input
                id="forgot-email-input"
                type="email"
                class="vz-auth-input"
                placeholder="name@example.com"
                value="${escapeAttr(state.email)}"
              />
              <button type="button" id="send-code-btn" class="vz-auth-mini-btn">
                ${state.codeSent ? "Resend" : "Send code"}
              </button>
            </div>
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="verification-code-input">Verification code</label>
            <div class="vz-auth-input-group">
              <input
                id="verification-code-input"
                type="text"
                class="vz-auth-input"
                placeholder="6-digit code"
                value="${escapeAttr(state.verificationCode)}"
              />
              <button type="button" id="verify-code-btn" class="vz-auth-mini-btn">
                ${state.codeVerified ? "Verified" : "Verify"}
              </button>
            </div>
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="forgot-new-pass-input">New password</label>
            <div class="vz-auth-input-group">
              <input
                id="forgot-new-pass-input"
                type="${state.showPassword ? "text" : "password"}"
                class="vz-auth-input"
                placeholder="New password (min 4 chars)"
                value="${escapeAttr(state.password)}"
              />
              <button type="button" id="toggle-pass-btn" class="vz-auth-mini-btn">
                ${state.showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <div id="auth-error-msg" class="vz-auth-error ${state.errorMsg ? "" : "hidden"}">
            ${escapeAttr(state.errorMsg)}
          </div>
          <div id="auth-info-msg" class="vz-auth-info ${state.resetSent || state.infoMsg ? "" : "hidden"}">
            ${escapeAttr(state.resetSent ? "Password updated. You can log in now." : state.infoMsg)}
          </div>

          <div class="vz-auth-row-actions">
            <button type="button" id="forgot-back-btn" class="vz-auth-btn-secondary">Back</button>
            <button type="button" id="forgot-reset-btn" class="vz-auth-btn-primary">Update password</button>
          </div>
        `;
      } else if (state.mode === "google_setup") {
        const previewInitials = escapeAttr(
          getInitials(state.googleSetupName || state.googleOriginalName || state.googleEmail)
        );
        bodyHtml = `
          <div class="vz-auth-avatar-box">
            <div id="google-setup-avatar-preview" class="vz-auth-avatar-circle">
              ${
                state.googleSetupAvatar
                  ? `<img src="${escapeAttr(state.googleSetupAvatar)}" alt="Profile preview" onerror="this.remove();" />`
                  : previewInitials
              }
            </div>
            <div class="vz-auth-avatar-actions">
              <label for="google-setup-photo-input" class="vz-auth-mini-btn" style="text-align:center;cursor:pointer;">
                Choose profile picture
              </label>
              <input id="google-setup-photo-input" type="file" accept="image/*" class="hidden" />
              <button type="button" id="google-use-email-name-btn" class="vz-auth-ghost-chip">
                Use "${escapeAttr(state.googleOriginalName)}"
              </button>
            </div>
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="google-setup-name-input">
              Name or Vezlivo nickname
            </label>
            <input
              id="google-setup-name-input"
              type="text"
              class="vz-auth-input"
              placeholder="Your name or nickname"
              value="${escapeAttr(state.googleSetupName)}"
            />
          </div>

          ${renderBirthdayPickerHtml({
            monthPrefix: "google-bday",
            selectedMonth: state.googleSetupMonth,
            selectedDay: state.googleSetupDay,
            selectedYear: state.googleSetupYear
          })}

          <div id="auth-error-msg" class="vz-auth-error ${state.errorMsg ? "" : "hidden"}">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="vz-auth-row-actions">
            <button type="button" id="google-setup-back-btn" class="vz-auth-btn-secondary">Back</button>
            <button type="button" id="google-setup-continue-btn" class="vz-auth-btn-primary">Continue</button>
          </div>
        `;
      } else {
        const googleList = getSavedGoogleAccounts();
        bodyHtml = `
          <div class="vz-auth-account-list">
            ${googleList
              .map(
                (addr) => `
                  <button
                    type="button"
                    class="vz-auth-account-item google-pick-btn"
                    data-google-email="${escapeAttr(addr)}"
                  >
                    <span>${escapeAttr(addr)}</span>
                    <strong>Select ›</strong>
                  </button>
                `
              )
              .join("")}
          </div>

          <div class="vz-auth-field">
            <label class="vz-auth-label" for="google-email-input">Or enter a Google email</label>
            <div class="vz-auth-input-group">
              <input
                id="google-email-input"
                type="email"
                class="vz-auth-input"
                placeholder="youremail@gmail.com"
                value="${escapeAttr(state.googleEmail)}"
              />
              <button type="button" id="google-add-btn" class="vz-auth-mini-btn">Add</button>
            </div>
          </div>

          <div id="auth-error-msg" class="vz-auth-error ${state.errorMsg ? "" : "hidden"}">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="vz-auth-row-actions">
            <button type="button" id="google-back-btn" class="vz-auth-btn-secondary">Back</button>
            <button type="button" id="google-continue-btn" class="vz-auth-btn-primary">Continue</button>
          </div>
        `;
      }

      backdrop.innerHTML = `
        <div
          class="vz-auth-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="${escapeAttr(titleText)}"
        >
          <div class="vz-auth-topbar">
            <div>
              <h3 class="vz-auth-heading">${escapeAttr(titleText)}</h3>
              <p class="vz-auth-subtitle">${escapeAttr(subtitleText)}</p>
            </div>
            <button type="button" id="auth-close-btn" class="vz-auth-close" aria-label="Close">✕</button>
          </div>
          <div class="vz-auth-body">
            ${bodyHtml}
          </div>
        </div>
      `;

      const errorEl = backdrop.querySelector("#auth-error-msg");
      const infoEl = backdrop.querySelector("#auth-info-msg");
      const showError = (msg) => {
        state.errorMsg = msg;
        state.infoMsg = "";
        if (infoEl) {
          infoEl.textContent = "";
          infoEl.classList.add("hidden");
        }
        if (!errorEl) return;
        errorEl.textContent = msg;
        errorEl.classList.remove("hidden");
      };
      const showInfo = (msg) => {
        state.errorMsg = "";
        state.infoMsg = msg;
        if (errorEl) {
          errorEl.textContent = "";
          errorEl.classList.add("hidden");
        }
        if (!infoEl) return;
        infoEl.textContent = msg;
        infoEl.classList.remove("hidden");
      };

      backdrop.querySelector("#auth-close-btn").addEventListener("click", () => closeModal(null));

      const tabLogin = backdrop.querySelector("#tab-login-btn");
      if (tabLogin) {
        tabLogin.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "login";
          state.errorMsg = "";
          state.infoMsg = "";
          state.resetSent = false;
          renderModal();
        });
      }

      const tabSignup = backdrop.querySelector("#tab-signup-btn");
      if (tabSignup) {
        tabSignup.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "signup";
          state.errorMsg = "";
          state.infoMsg = "";
          state.resetSent = false;
          renderModal();
        });
      }

      const googleBtn = backdrop.querySelector("#google-auth-btn");
      if (googleBtn) {
        googleBtn.addEventListener("click", () => handleContinueWithGoogle(showError));
      }

      const togglePassBtn = backdrop.querySelector("#toggle-pass-btn");
      if (togglePassBtn) {
        togglePassBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.showPassword = !state.showPassword;
          renderModal();
        });
      }

      if (state.mode === "login") {
        const emailInput = backdrop.querySelector("#login-email-input");
        const passInput = backdrop.querySelector("#login-pass-input");
        const forgotBtn = backdrop.querySelector("#forgot-pass-link");
        const submitBtn = backdrop.querySelector("#login-submit-btn");

        forgotBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.password = "";
          state.verificationCode = "";
          state.codeSent = false;
          state.codeVerified = false;
          state.errorMsg = "";
          state.infoMsg = "";
          state.resetSent = false;
          state.mode = "forgot";
          renderModal();
        });

        const handleLogin = async () => {
          captureCurrentInputs();
          const cleanEmail = normalizeEmail(state.email);
          const pass = state.password;
          state.errorMsg = "";

          if (!isValidEmail(cleanEmail)) {
            showError("Enter a valid email address.");
            emailInput?.focus();
            return;
          }

          if (!pass || pass.length < 4) {
            showError("Enter your password (at least 4 characters).");
            passInput?.focus();
            return;
          }

          const matchedCred = findSavedAccountByEmail(cleanEmail);
          let remoteUser = null;
          let remoteBundle = null;
          let gatewayChecked = false;

          try {
            const loginRes = await fetchWithTimeout(
              `${resolveGatewayUrl()}/identity/login`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  identifier: cleanEmail,
                  email: cleanEmail,
                  password: pass
                })
              },
              4500
            );
            const loginData = await loginRes.json().catch(() => ({}));
            if (loginRes.status === 403 || loginData?.banned) {
              showError("This account has been banned.");
              return;
            }
            if (loginRes.status === 401) {
              showError(loginData?.error || "Incorrect email or password.");
              passInput?.focus();
              return;
            }
            if (loginRes.ok && loginData?.user) {
              remoteUser = loginData.user;
              remoteBundle = loginData;
              gatewayChecked = true;
            }
          } catch {
            if (matchedCred && matchedCred.password && matchedCred.password !== pass) {
              showError("Incorrect password. Tap 'Forgot password?' to reset it.");
              passInput?.focus();
              return;
            }
          }

          if (!remoteUser && !matchedCred && gatewayChecked) {
            showError("No account found with that email. Please sign up first.");
            return;
          }

          await finalizeUser(
            {
              name: remoteUser?.name || matchedCred?.name || suggestNameFromEmail(cleanEmail),
              email: remoteUser?.email || cleanEmail,
              age: Number(remoteUser?.age || matchedCred?.age) || 18,
              birthYear: remoteUser?.birthYear || matchedCred?.birthYear || "",
              month: remoteUser?.month || matchedCred?.month || "",
              day: remoteUser?.day || matchedCred?.day || "",
              bio: remoteUser?.bio || "",
              avatar: remoteUser?.avatar || matchedCred?.avatar || "",
              likedIds: Array.isArray(remoteUser?.likedIds) ? remoteUser.likedIds : undefined,
              favoritedIds: Array.isArray(remoteUser?.favoritedIds)
                ? remoteUser.favoritedIds
                : undefined,
              settings:
                remoteUser?.settings && typeof remoteUser.settings === "object"
                  ? remoteUser.settings
                  : undefined,
              bundle: remoteBundle,
              password: pass,
              provider: "password"
            },
            showError
          );
        };

        submitBtn.addEventListener("click", handleLogin);
        passInput?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleLogin();
          }
        });
      } else if (state.mode === "signup") {
        const nameInput = backdrop.querySelector("#signup-name-input");
        const emailInput = backdrop.querySelector("#signup-email-input");
        const passInput = backdrop.querySelector("#signup-pass-input");
        const submitBtn = backdrop.querySelector("#signup-submit-btn");

        wireBirthdayChangeListeners(
          "signup-bday",
          () => state.signupMonth,
          () => state.signupDay,
          () => state.signupYear,
          (v) => (state.signupMonth = v),
          (v) => (state.signupDay = v),
          (v) => (state.signupYear = v)
        );

        const handleSignup = async () => {
          captureCurrentInputs();
          const cleanName = state.name.trim();
          const cleanEmail = normalizeEmail(state.email);
          const pass = state.password;
          state.errorMsg = "";

          if (cleanName.length < 2) {
            showError("Enter your name or nickname (at least 2 characters).");
            nameInput?.focus();
            return;
          }

          if (!isValidEmail(cleanEmail)) {
            showError("Enter a valid email address.");
            emailInput?.focus();
            return;
          }

          if (!pass || pass.length < 4) {
            showError("Create a password with at least 4 characters.");
            passInput?.focus();
            return;
          }

          const bdayCheck = validateBirthdaySelection(
            state.signupMonth,
            state.signupDay,
            state.signupYear
          );
          if (!bdayCheck.ok) {
            showError(bdayCheck.error);
            return;
          }

          await finalizeUser(
            {
              name: cleanName,
              email: cleanEmail,
              age: bdayCheck.age,
              month: bdayCheck.month,
              day: bdayCheck.day,
              year: bdayCheck.year,
              birthYear: bdayCheck.year,
              password: pass,
              provider: "signup"
            },
            showError
          );
        };

        submitBtn.addEventListener("click", handleSignup);
        passInput?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleSignup();
          }
        });
      } else if (state.mode === "forgot") {
        const emailInput = backdrop.querySelector("#forgot-email-input");
        const newPassInput = backdrop.querySelector("#forgot-new-pass-input");
        const sendCodeBtn = backdrop.querySelector("#send-code-btn");
        const verifyCodeBtn = backdrop.querySelector("#verify-code-btn");
        const backBtn = backdrop.querySelector("#forgot-back-btn");
        const resetBtn = backdrop.querySelector("#forgot-reset-btn");

        sendCodeBtn?.addEventListener("click", async () => {
          captureCurrentInputs();
          const cleanEmail = normalizeEmail(state.email);
          if (!isValidEmail(cleanEmail)) {
            showError("Enter a valid email address before sending code.");
            emailInput?.focus();
            return;
          }

          sendCodeBtn.disabled = true;
          const res = await sendEmailCode({ email: cleanEmail, purpose: "reset" });
          sendCodeBtn.disabled = false;

          if (!res.ok) {
            showError(res.error);
            return;
          }

          state.codeSent = true;
          state.codeVerified = false;
          const remText =
            typeof res.remainingCodesToday === "number"
              ? ` (${res.remainingCodesToday} left today)`
              : "";
          showInfo(`Verification code sent to ${cleanEmail}${remText}.`);
          renderModal();
        });

        verifyCodeBtn?.addEventListener("click", async () => {
          captureCurrentInputs();
          const cleanEmail = normalizeEmail(state.email);
          if (!isValidEmail(cleanEmail)) {
            showError("Enter a valid email address.");
            emailInput?.focus();
            return;
          }

          verifyCodeBtn.disabled = true;
          const res = await verifyEmailCode({
            email: cleanEmail,
            code: state.verificationCode
          });
          verifyCodeBtn.disabled = false;

          if (!res.ok) {
            state.codeVerified = false;
            showError(res.error);
            return;
          }

          state.codeVerified = true;
          showInfo("Email verification code confirmed.");
          renderModal();
        });

        backBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "login";
          state.password = "";
          state.errorMsg = "";
          state.infoMsg = "";
          state.resetSent = false;
          renderModal();
        });

        resetBtn.addEventListener("click", async () => {
          captureCurrentInputs();
          const cleanEmail = normalizeEmail(state.email);
          const nextPass = state.password;
          state.errorMsg = "";

          if (!isValidEmail(cleanEmail)) {
            showError("Enter the email address tied to your account.");
            emailInput?.focus();
            return;
          }

          if (!state.codeVerified) {
            const verifyRes = await verifyEmailCode({
              email: cleanEmail,
              code: state.verificationCode
            });
            if (!verifyRes.ok) {
              showError(verifyRes.error);
              return;
            }
            state.codeVerified = true;
          }

          if (!nextPass || nextPass.length < 4) {
            showError("New password must be at least 4 characters.");
            newPassInput?.focus();
            return;
          }

          saveLocalCredential(cleanEmail, nextPass, { email: cleanEmail });

          await syncAccountToBackend(
            {
              uid: `id_${cleanEmail}`,
              name: suggestNameFromEmail(cleanEmail),
              email: cleanEmail,
              handle: buildHandle(suggestNameFromEmail(cleanEmail)),
              age: 18
            },
            nextPass,
            { emitHydrate: false }
          );

          state.resetSent = true;
          state.password = "";
          renderModal();
        });
      } else if (state.mode === "google_setup") {
        const nameInput = backdrop.querySelector("#google-setup-name-input");
        const photoInput = backdrop.querySelector("#google-setup-photo-input");
        const previewEl = backdrop.querySelector("#google-setup-avatar-preview");
        const useEmailNameBtn = backdrop.querySelector("#google-use-email-name-btn");
        const backBtn = backdrop.querySelector("#google-setup-back-btn");
        const continueBtn = backdrop.querySelector("#google-setup-continue-btn");

        wireBirthdayChangeListeners(
          "google-bday",
          () => state.googleSetupMonth,
          () => state.googleSetupDay,
          () => state.googleSetupYear,
          (v) => (state.googleSetupMonth = v),
          (v) => (state.googleSetupDay = v),
          (v) => (state.googleSetupYear = v)
        );

        photoInput?.addEventListener("change", async () => {
          const file = photoInput.files?.[0];
          if (!file) return;
          try {
            const dataUrl = await readImageFileAsDataUrl(file);
            state.googleSetupAvatar = dataUrl;
            if (previewEl) {
              previewEl.innerHTML = `<img src="${escapeAttr(dataUrl)}" alt="Profile preview" />`;
            }
          } catch (err) {
            showError(err?.message || "Could not load selected image.");
          }
        });

        useEmailNameBtn?.addEventListener("click", () => {
          captureCurrentInputs();
          state.googleSetupName = state.googleOriginalName || suggestNameFromEmail(state.googleEmail);
          renderModal();
        });

        backBtn?.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = hasRealGoogleClientId() ? "login" : "google_picker";
          state.errorMsg = "";
          renderModal();
        });

        const handleSetupSubmit = async () => {
          captureCurrentInputs();
          const chosenName =
            String(state.googleSetupName || "").trim() ||
            state.googleOriginalName ||
            suggestNameFromEmail(state.googleEmail);

          if (chosenName.length < 2) {
            showError("Enter a name or nickname (at least 2 characters).");
            nameInput?.focus();
            return;
          }

          const bdayCheck = validateBirthdaySelection(
            state.googleSetupMonth,
            state.googleSetupDay,
            state.googleSetupYear
          );
          if (!bdayCheck.ok) {
            showError(bdayCheck.error);
            return;
          }

          await finalizeUser(
            {
              name: chosenName,
              email: state.googleEmail,
              age: bdayCheck.age,
              month: bdayCheck.month,
              day: bdayCheck.day,
              year: bdayCheck.year,
              birthYear: bdayCheck.year,
              avatar: state.googleSetupAvatar || "",
              provider: "google"
            },
            showError
          );
        };

        continueBtn?.addEventListener("click", handleSetupSubmit);
        nameInput?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleSetupSubmit();
          }
        });
      } else if (state.mode === "google_picker") {
        const gEmailInput = backdrop.querySelector("#google-email-input");
        const gAddBtn = backdrop.querySelector("#google-add-btn");
        const backBtn = backdrop.querySelector("#google-back-btn");
        const contBtn = backdrop.querySelector("#google-continue-btn");

        backBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "login";
          state.errorMsg = "";
          renderModal();
        });

        gAddBtn.addEventListener("click", () => {
          captureCurrentInputs();
          const clean = normalizeEmail(state.googleEmail);
          if (!isValidEmail(clean)) {
            showError("Enter a valid Google email address.");
            gEmailInput?.focus();
            return;
          }
          rememberGoogleAccount(clean);
          state.googleEmail = clean;
          state.errorMsg = "";
          renderModal();
        });

        backdrop.querySelectorAll(".google-pick-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const addr = btn.getAttribute("data-google-email");
            openGoogleQuickSetup({ email: addr });
          });
        });

        contBtn.addEventListener("click", () => {
          captureCurrentInputs();
          const clean = normalizeEmail(state.googleEmail);
          if (!isValidEmail(clean)) {
            showError("Select an email above or enter a valid Google email.");
            gEmailInput?.focus();
            return;
          }
          openGoogleQuickSetup({ email: clean });
        });
      }
    };

    document.body.appendChild(backdrop);
    renderModal();
  });
}

export async function requireUserAccess({ requireAdult = false } = {}) {
  let user = getCurrentUser();

  if (!isLoggedIn(user)) {
    user = await runSocialAuthModal();
  }

  if (!user) return null;

  const check = await syncAccountToBackend(user, "", { emitHydrate: false });
  if (check.banned) {
    logoutUser();
    await showNoticeModal("Account Banned", "Your account has been banned by the owner.");
    return null;
  }

  if (requireAdult && Number(user.age) < ADULT_AGE) {
    await showNoticeModal(
      "18+ Required",
      `You must be ${ADULT_AGE}+ for this feature.`
    );
    return null;
  }

  return check.user || user;
}
