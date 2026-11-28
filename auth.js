import { getGatewayUrl, safeReadJson, safeWriteJson } from "./platform.js";

const ACCOUNT_KEY = "vezlivo_user_account";
const PROFILE_KEY = "vezlivo_profile";
const CREDENTIALS_KEY = "vezlivo_local_credentials";
const GOOGLE_ACCOUNTS_KEY = "vezlivo_google_accounts";
const GATEWAY_URL = getGatewayUrl(3000);
const ADULT_AGE = 18;

export const OWNER_EMAIL = "greatgoodluckp@gmail.com";

function normalizeIdentifier(raw) {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (val.includes("@")) return val.toLowerCase();
  const digits = val.replace(/[^\d+]/g, "");
  return digits || val.toLowerCase();
}

function isValidEmail(val) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val || "").trim());
}

function isValidPhone(val) {
  const digitsOnly = String(val || "").replace(/\D/g, "");
  return digitsOnly.length >= 7 && digitsOnly.length <= 15;
}

function isValidEmailOrPhone(val) {
  return isValidEmail(val) || isValidPhone(val);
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

function getLocalCredentials() {
  const parsed = safeReadJson(CREDENTIALS_KEY, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

function findSavedAccountByIdentifier(rawId) {
  const normKey = normalizeIdentifier(rawId);
  if (!normKey) return null;

  const creds = getLocalCredentials();
  if (creds[normKey]) return creds[normKey];

  for (const entry of Object.values(creds)) {
    const entryEmail = String(entry?.email || "").trim().toLowerCase();
    const entryPhone = normalizeIdentifier(entry?.phone || "");
    if ((entryEmail && entryEmail === normKey) || (entryPhone && entryPhone === normKey)) {
      return entry;
    }
  }
  return null;
}

function saveLocalCredential(identifier, password, meta = {}) {
  if (!identifier) return;
  const creds = getLocalCredentials();
  const key = normalizeIdentifier(identifier);
  creds[key] = {
    password: password !== undefined && password !== "" ? String(password) : creds[key]?.password || "",
    name: meta.name || creds[key]?.name || "",
    email: meta.email || creds[key]?.email || (isValidEmail(key) ? key : ""),
    phone: meta.phone || creds[key]?.phone || (isValidPhone(key) ? key : ""),
    age: meta.age ?? creds[key]?.age ?? 18,
    updatedAt: new Date().toISOString()
  };
  safeWriteJson(CREDENTIALS_KEY, creds);
}

function getSavedGoogleAccounts() {
  const list = safeReadJson(GOOGLE_ACCOUNTS_KEY, []);
  const creds = getLocalCredentials();
  const credEmails = Object.values(creds)
    .map((c) => String(c?.email || "").trim().toLowerCase())
    .filter((e) => isValidEmail(e));

  const merged = [OWNER_EMAIL, ...(Array.isArray(list) ? list : []), ...credEmails]
    .map((e) => String(e || "").trim().toLowerCase())
    .filter((e) => isValidEmail(e));

  return [...new Set(merged)];
}

function rememberGoogleAccount(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!isValidEmail(clean)) return;
  const updated = [...new Set([clean, ...getSavedGoogleAccounts()])];
  safeWriteJson(GOOGLE_ACCOUNTS_KEY, updated.slice(0, 15));
}

export function getCurrentUser() {
  return safeReadJson(ACCOUNT_KEY, null);
}

export function isLoggedIn(user = getCurrentUser()) {
  const hasContact =
    (typeof user?.email === "string" && user.email.includes("@")) ||
    (typeof user?.phone === "string" && isValidPhone(user.phone));

  return Boolean(
    user &&
      typeof user.name === "string" &&
      user.name.trim().length >= 2 &&
      hasContact &&
      Number.isFinite(Number(user.age)) &&
      Number(user.age) > 0 &&
      Number(user.age) <= 120
  );
}

export function isOwnerUser(user = getCurrentUser()) {
  if (!user || !user.email) return false;
  return String(user.email).trim().toLowerCase() === OWNER_EMAIL.trim().toLowerCase();
}

export function logoutUser() {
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

export function saveUserAccount({
  name,
  email = "",
  phone = "",
  age = 18,
  month = "",
  day = "",
  year = "",
  bio = "",
  avatar = "",
  provider = "email"
}) {
  const existingAccount = getCurrentUser() || {};
  const existingProfile = safeReadJson(PROFILE_KEY, {}) || {};

  const trimmedName = String(name || existingAccount.name || "Member").trim();
  const cleanEmail = String(email || existingAccount.email || "").trim().toLowerCase();
  const cleanPhone = String(phone || existingAccount.phone || "").trim();
  const numericAge = Number(age || existingAccount.age) || 18;
  const primaryId = cleanEmail || normalizeIdentifier(cleanPhone) || buildHandle(trimmedName);

  const nextAvatar =
    typeof avatar === "string" && avatar.trim().length > 0
      ? avatar.trim()
      : existingAccount.avatar || existingProfile.avatar || "";

  const account = {
    uid: `id_${primaryId}`,
    name: trimmedName,
    email: cleanEmail,
    phone: cleanPhone,
    provider,
    handle: buildHandle(trimmedName),
    initials: getInitials(trimmedName),
    age: numericAge,
    month,
    day,
    year,
    bio:
      typeof bio === "string" && bio.trim().length > 0
        ? bio.trim()
        : existingAccount.bio || "Member of Vezlivo • Create • Share • Connect",
    avatar: nextAvatar,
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

  return account;
}

export async function fetchRemoteProfile({ email = "", handle = "" } = {}) {
  const current = getCurrentUser();
  const qEmail = String(email || current?.email || "").trim().toLowerCase();
  const qHandle = String(handle || current?.handle || "").trim();
  if (!qEmail && !qHandle) return null;

  const params = new URLSearchParams();
  if (qEmail) params.set("email", qEmail);
  if (qHandle) params.set("handle", qHandle);

  try {
    const res = await fetch(`${GATEWAY_URL}/identity/profile?${params.toString()}`);
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    if (!data?.ok || !data?.user) return null;

    const remote = data.user;
    const merged = saveUserAccount({
      name: remote.name || current?.name || "Member",
      email: remote.email || current?.email || "",
      phone: remote.phone || current?.phone || "",
      age: Number(remote.age || current?.age) || 18,
      bio: remote.bio ?? current?.bio ?? "",
      avatar: remote.avatar || current?.avatar || "",
      provider: remote.provider || current?.provider || "email"
    });
    return merged;
  } catch {
    return null;
  }
}

async function syncAccountToBackend(account, password = "") {
  try {
    const payload = {
      ...account,
      ...(password ? { password } : {})
    };
    const res = await fetch(`${GATEWAY_URL}/identity/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 || data?.banned) {
      return { banned: true, error: data?.error || "Account is banned." };
    }
    return { banned: false, user: data?.user || account, synced: res.ok };
  } catch {
    return { banned: false, user: account, synced: false };
  }
}

export async function fetchAllUsersForOwner() {
  const current = getCurrentUser();
  if (!isOwnerUser(current)) return [];
  try {
    const res = await fetch(
      `${GATEWAY_URL}/identity/users?ownerEmail=${encodeURIComponent(current.email)}`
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
    const res = await fetch(`${GATEWAY_URL}/identity/ban`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ownerEmail: current.email,
        email: String(targetEmail || "").trim().toLowerCase(),
        banned: Boolean(banned)
      })
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, ...data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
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
  backdrop.className = "auth-modal-backdrop";
  backdrop.innerHTML = `
    <div class="auth-modal-card" style="position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; border-radius: 0; overflow-y: auto; z-index: 9999;" role="dialog" aria-modal="true" aria-label="Users & Moderation">
      <div class="auth-modal-header">
        <h3>Owner — Users & Emails</h3>
        <button type="button" id="owner-close-btn" class="auth-close-btn" aria-label="Close">✕</button>
      </div>
      <div id="owner-users-list" class="auth-form">
        <div class="post-meta">Loading users...</div>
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
      listEl.innerHTML = `<div class="post-meta">No users recorded on gateway yet.</div>`;
      return;
    }

    listEl.innerHTML = users
      .map((u) => {
        const isBanned = Boolean(u.banned);
        const isSelf =
          String(u.email || "").toLowerCase() === String(current.email || "").toLowerCase();
        return `
          <div class="post-card">
            <div class="post-author">${u.name || "Member"} <span>(${u.handle || "@member"})</span></div>
            <div class="post-meta">Email: <strong>${u.email || "No email"}</strong></div>
            ${u.phone ? `<div class="post-meta">Phone: <strong>${u.phone}</strong></div>` : ""}
            <div class="post-meta">Status: <strong>${isBanned ? "BANNED" : "Active"}</strong></div>
            ${
              isSelf
                ? `<div class="post-meta">Owner account</div>`
                : `<div class="auth-actions">
                     <button type="button" class="${
                       isBanned ? "primary-btn" : "secondary-btn"
                     } owner-ban-btn" data-email="${u.email}" data-banned="${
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
    backdrop.className = "auth-modal-backdrop";
    backdrop.innerHTML = `
      <div class="auth-modal-card" style="position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; border-radius: 0; overflow-y: auto; z-index: 9999;" role="dialog" aria-modal="true">
        <div class="auth-modal-header">
          <h3>${title}</h3>
          <button type="button" id="auth-close-btn" class="auth-close-btn" aria-label="Close">✕</button>
        </div>
        <p class="auth-modal-desc">${message}</p>
        <div class="auth-actions">
          <button type="button" id="auth-ok-btn" class="primary-btn">OK</button>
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
  return String(val || "")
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
    const state = {
      mode: "login",
      showPassword: false,
      identifier: existingUser?.email || existingUser?.phone || "",
      password: "",
      name: existingUser?.name || "",
      contact: existingUser?.email || existingUser?.phone || "",
      googleEmail: "",
      googleProfileName: "",
      googleProfileAge: "18",
      errorMsg: "",
      resetSent: false
    };

    const backdrop = document.createElement("div");
    backdrop.id = "vezlivo-auth-modal";
    backdrop.className = "auth-modal-backdrop";

    const closeModal = (val) => {
      backdrop.remove();
      resolve(val);
    };

    const captureCurrentInputs = () => {
      const loginId = backdrop.querySelector("#login-id-input");
      const loginPass = backdrop.querySelector("#login-pass-input");
      const signupName = backdrop.querySelector("#signup-name-input");
      const signupContact = backdrop.querySelector("#signup-contact-input");
      const signupPass = backdrop.querySelector("#signup-pass-input");
      const forgotId = backdrop.querySelector("#forgot-id-input");
      const forgotPass = backdrop.querySelector("#forgot-new-pass-input");
      const googleEmailInput = backdrop.querySelector("#google-email-input");
      const googleNameInput = backdrop.querySelector("#google-profile-name-input");
      const googleAgeInput = backdrop.querySelector("#google-profile-age-input");

      if (loginId) state.identifier = loginId.value;
      if (loginPass) state.password = loginPass.value;
      if (signupName) state.name = signupName.value;
      if (signupContact) {
        state.contact = signupContact.value;
        state.identifier = signupContact.value;
      }
      if (signupPass) state.password = signupPass.value;
      if (forgotId) state.identifier = forgotId.value;
      if (forgotPass) state.password = forgotPass.value;
      if (googleEmailInput) state.googleEmail = googleEmailInput.value;
      if (googleNameInput) state.googleProfileName = googleNameInput.value;
      if (googleAgeInput) state.googleProfileAge = googleAgeInput.value;
    };

    const finalizeUser = async (
      { name, email = "", phone = "", age = 18, password = "", avatar = "", bio = "", provider = "email" },
      showErrorFn
    ) => {
      const cleanEmail = isValidEmail(email) ? String(email).trim().toLowerCase() : "";
      const cleanPhone = isValidPhone(phone) ? String(phone).trim() : "";
      const cleanName = String(name || "").trim() || suggestNameFromEmail(cleanEmail);
      const numericAge = Number(age) > 0 ? Number(age) : 18;

      const saved = saveUserAccount({
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        age: numericAge,
        avatar,
        bio,
        provider
      });

      saveLocalCredential(cleanEmail || cleanPhone, password, {
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        age: numericAge
      });

      if (provider === "google" && cleanEmail) {
        rememberGoogleAccount(cleanEmail);
      }

      const syncResult = await syncAccountToBackend(saved, password);
      if (syncResult.banned) {
        logoutUser();
        showErrorFn("This account has been banned.");
        return;
      }

      const finalAccount = saveUserAccount({
        ...saved,
        ...(syncResult.user || {}),
        avatar: syncResult.user?.avatar || saved.avatar || ""
      });

      closeModal(finalAccount);
    };

    const renderModal = () => {
      const titleText =
        state.mode === "login"
          ? "Log in to Vezlivo"
          : state.mode === "signup"
          ? "Create your account"
          : state.mode === "forgot"
          ? "Reset password"
          : state.mode === "google_profile"
          ? "Complete your Google profile"
          : "Choose a Google account";

      let bodyHtml = "";

      if (state.mode === "login") {
        bodyHtml = `
          <div class="auth-tabs" style="display: flex; gap: 8px; margin-bottom: 14px;">
            <button type="button" id="tab-login-btn" class="primary-btn" style="flex: 1;">Log in</button>
            <button type="button" id="tab-signup-btn" class="secondary-btn" style="flex: 1;">Sign up</button>
          </div>

          <label class="auth-label" for="login-id-input">Email or phone number</label>
          <input
            id="login-id-input"
            type="text"
            class="auth-input"
            placeholder="name@example.com or +234..."
            value="${escapeAttr(state.identifier)}"
            autocomplete="username"
          />

          <label class="auth-label" for="login-pass-input" style="margin-top: 10px;">Password</label>
          <div style="display: flex; gap: 6px; align-items: center;">
            <input
              id="login-pass-input"
              type="${state.showPassword ? "text" : "password"}"
              class="auth-input"
              placeholder="Enter password"
              value="${escapeAttr(state.password)}"
              autocomplete="current-password"
              style="flex: 1;"
            />
            <button type="button" id="toggle-pass-btn" class="secondary-btn">
              ${state.showPassword ? "Hide" : "Show"}
            </button>
          </div>

          <div style="display: flex; justify-content: flex-end; margin-top: 8px;">
            <button
              type="button"
              id="forgot-pass-link"
              class="link-btn"
              style="background: none; border: none; padding: 0; cursor: pointer; text-decoration: underline;"
            >
              Forgot password?
            </button>
          </div>

          <div id="auth-error-msg" class="auth-error ${state.errorMsg ? "" : "hidden"}" style="margin-top: 10px;">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="auth-actions" style="display: flex; flex-direction: column; gap: 10px; margin-top: 14px;">
            <button type="button" id="login-submit-btn" class="primary-btn">Log in</button>
            <button type="button" id="google-auth-btn" class="secondary-btn">Continue with Google</button>
          </div>
        `;
      } else if (state.mode === "signup") {
        const contactVal = state.contact || state.identifier;
        bodyHtml = `
          <div class="auth-tabs" style="display: flex; gap: 8px; margin-bottom: 14px;">
            <button type="button" id="tab-login-btn" class="secondary-btn" style="flex: 1;">Log in</button>
            <button type="button" id="tab-signup-btn" class="primary-btn" style="flex: 1;">Sign up</button>
          </div>

          <label class="auth-label" for="signup-name-input">Full name</label>
          <input
            id="signup-name-input"
            type="text"
            class="auth-input"
            placeholder="Your name"
            value="${escapeAttr(state.name)}"
          />

          <label class="auth-label" for="signup-contact-input" style="margin-top: 10px;">Email or phone number</label>
          <input
            id="signup-contact-input"
            type="text"
            class="auth-input"
            placeholder="name@example.com or +234..."
            value="${escapeAttr(contactVal)}"
          />

          <label class="auth-label" for="signup-pass-input" style="margin-top: 10px;">Password</label>
          <div style="display: flex; gap: 6px; align-items: center;">
            <input
              id="signup-pass-input"
              type="${state.showPassword ? "text" : "password"}"
              class="auth-input"
              placeholder="Create password (min 4 chars)"
              value="${escapeAttr(state.password)}"
              style="flex: 1;"
            />
            <button type="button" id="toggle-pass-btn" class="secondary-btn">
              ${state.showPassword ? "Hide" : "Show"}
            </button>
          </div>

          <div id="auth-error-msg" class="auth-error ${state.errorMsg ? "" : "hidden"}" style="margin-top: 10px;">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="auth-actions" style="display: flex; flex-direction: column; gap: 10px; margin-top: 14px;">
            <button type="button" id="signup-submit-btn" class="primary-btn">Create account</button>
            <button type="button" id="google-auth-btn" class="secondary-btn">Continue with Google</button>
          </div>
        `;
      } else if (state.mode === "forgot") {
        bodyHtml = `
          <p class="auth-modal-desc">
            Enter your registered email or phone number and set a new password.
          </p>

          <label class="auth-label" for="forgot-id-input">Email or phone number</label>
          <input
            id="forgot-id-input"
            type="text"
            class="auth-input"
            placeholder="name@example.com or +234..."
            value="${escapeAttr(state.identifier)}"
          />

          <label class="auth-label" for="forgot-new-pass-input" style="margin-top: 10px;">New password</label>
          <div style="display: flex; gap: 6px; align-items: center;">
            <input
              id="forgot-new-pass-input"
              type="${state.showPassword ? "text" : "password"}"
              class="auth-input"
              placeholder="New password (min 4 chars)"
              value="${escapeAttr(state.password)}"
              style="flex: 1;"
            />
            <button type="button" id="toggle-pass-btn" class="secondary-btn">
              ${state.showPassword ? "Hide" : "Show"}
            </button>
          </div>

          <div id="auth-error-msg" class="auth-error ${state.errorMsg ? "" : "hidden"}" style="margin-top: 10px;">
            ${escapeAttr(state.errorMsg)}
          </div>
          <div id="auth-info-msg" class="post-meta ${state.resetSent ? "" : "hidden"}" style="margin-top: 10px;">
            Password updated. You can log in now.
          </div>

          <div class="auth-actions" style="display: flex; gap: 8px; margin-top: 14px;">
            <button type="button" id="forgot-back-btn" class="secondary-btn">Back to Log in</button>
            <button type="button" id="forgot-reset-btn" class="primary-btn">Update password</button>
          </div>
        `;
      } else if (state.mode === "google_profile") {
        bodyHtml = `
          <p class="auth-modal-desc">
            Signing in as <strong>${escapeAttr(state.googleEmail)}</strong>. Enter your name and age to finish setting up your account.
          </p>

          <label class="auth-label" for="google-profile-name-input">Full name</label>
          <input
            id="google-profile-name-input"
            type="text"
            class="auth-input"
            placeholder="Enter your full name"
            value="${escapeAttr(state.googleProfileName)}"
          />

          <label class="auth-label" for="google-profile-age-input" style="margin-top: 10px;">Age</label>
          <input
            id="google-profile-age-input"
            type="number"
            min="13"
            max="120"
            class="auth-input"
            placeholder="Your age (e.g. 22)"
            value="${escapeAttr(state.googleProfileAge)}"
          />

          <div id="auth-error-msg" class="auth-error ${state.errorMsg ? "" : "hidden"}" style="margin-top: 10px;">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="auth-actions" style="display: flex; gap: 8px; margin-top: 14px;">
            <button type="button" id="google-profile-back-btn" class="secondary-btn">Back</button>
            <button type="button" id="google-profile-finish-btn" class="primary-btn">Finish sign in</button>
          </div>
        `;
      } else {
        const googleList = getSavedGoogleAccounts();
        bodyHtml = `
          <p class="auth-modal-desc">
            Select a Google email below or add another Google email to continue.
          </p>

          <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px;">
            ${googleList
              .map(
                (addr) => `
                  <button
                    type="button"
                    class="secondary-btn google-pick-btn"
                    data-google-email="${escapeAttr(addr)}"
                    style="display: flex; justify-content: space-between; align-items: center; text-align: left;"
                  >
                    <span>${escapeAttr(addr)}</span>
                    <span>Continue</span>
                  </button>
                `
              )
              .join("")}
          </div>

          <label class="auth-label" for="google-email-input">Add another Google email</label>
          <div style="display: flex; gap: 6px;">
            <input
              id="google-email-input"
              type="email"
              class="auth-input"
              placeholder="youremail@gmail.com"
              value="${escapeAttr(state.googleEmail)}"
              style="flex: 1;"
            />
            <button type="button" id="google-add-btn" class="secondary-btn">Add</button>
          </div>

          <div id="auth-error-msg" class="auth-error ${state.errorMsg ? "" : "hidden"}" style="margin-top: 10px;">
            ${escapeAttr(state.errorMsg)}
          </div>

          <div class="auth-actions" style="display: flex; gap: 8px; margin-top: 14px;">
            <button type="button" id="google-back-btn" class="secondary-btn">Back</button>
            <button type="button" id="google-continue-btn" class="primary-btn">Continue</button>
          </div>
        `;
      }

      backdrop.innerHTML = `
        <div
          class="auth-modal-card"
          style="position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; border-radius: 0; overflow-y: auto; z-index: 9999;"
          role="dialog"
          aria-modal="true"
          aria-label="${escapeAttr(titleText)}"
        >
          <div class="auth-modal-header">
            <h3>${escapeAttr(titleText)}</h3>
            <button type="button" id="auth-close-btn" class="auth-close-btn" aria-label="Close">✕</button>
          </div>
          <div class="auth-form">
            ${bodyHtml}
          </div>
        </div>
      `;

      const errorEl = backdrop.querySelector("#auth-error-msg");
      const showError = (msg) => {
        state.errorMsg = msg;
        if (!errorEl) return;
        errorEl.textContent = msg;
        errorEl.classList.remove("hidden");
      };

      const loginIdInput = backdrop.querySelector("#login-id-input");
      const loginPassInput = backdrop.querySelector("#login-pass-input");
      if (loginIdInput) {
        loginIdInput.addEventListener("input", () => {
          state.identifier = loginIdInput.value;
        });
        loginIdInput.addEventListener("change", () => {
          state.identifier = loginIdInput.value;
        });
      }
      if (loginPassInput) {
        loginPassInput.addEventListener("input", () => {
          state.password = loginPassInput.value;
        });
      }

      backdrop.querySelector("#auth-close-btn").addEventListener("click", () => closeModal(null));

      const tabLogin = backdrop.querySelector("#tab-login-btn");
      if (tabLogin) {
        tabLogin.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "login";
          state.errorMsg = "";
          state.resetSent = false;
          renderModal();
        });
      }

      const tabSignup = backdrop.querySelector("#tab-signup-btn");
      if (tabSignup) {
        tabSignup.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "signup";
          if (!state.contact && state.identifier) {
            state.contact = state.identifier;
          }
          state.errorMsg = "";
          state.resetSent = false;
          renderModal();
        });
      }

      const googleBtn = backdrop.querySelector("#google-auth-btn");
      if (googleBtn) {
        googleBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "google";
          state.errorMsg = "";
          renderModal();
        });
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
        const forgotBtn = backdrop.querySelector("#forgot-pass-link");
        const submitBtn = backdrop.querySelector("#login-submit-btn");

        forgotBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.password = "";
          state.errorMsg = "";
          state.resetSent = false;
          state.mode = "forgot";
          renderModal();
        });

        const handleLogin = async () => {
          captureCurrentInputs();
          const rawId = state.identifier.trim();
          const pass = state.password;
          state.errorMsg = "";

          if (!isValidEmailOrPhone(rawId)) {
            showError("Enter a valid email address or phone number.");
            loginIdInput?.focus();
            return;
          }

          if (!pass || pass.length < 4) {
            showError("Enter your password (at least 4 characters).");
            loginPassInput?.focus();
            return;
          }

          const matchedCred = findSavedAccountByIdentifier(rawId);
          if (matchedCred && matchedCred.password && matchedCred.password !== pass) {
            showError("Incorrect password. Tap 'Forgot password?' to reset it.");
            loginPassInput?.focus();
            return;
          }

          const emailVal = isValidEmail(rawId) ? rawId.toLowerCase() : matchedCred?.email || "";
          const phoneVal = isValidPhone(rawId) ? rawId : matchedCred?.phone || "";

          // Check backend login if email exists on gateway
          let remoteUser = null;
          if (emailVal) {
            try {
              const loginRes = await fetch(`${GATEWAY_URL}/identity/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: emailVal, password: pass })
              });
              const loginData = await loginRes.json().catch(() => ({}));
              if (loginRes.status === 403 || loginData?.banned) {
                showError("This account has been banned.");
                return;
              }
              if (loginRes.status === 401) {
                showError(loginData?.error || "Incorrect email or password.");
                loginPassInput?.focus();
                return;
              }
              if (loginRes.ok && loginData?.user) {
                remoteUser = loginData.user;
              }
            } catch {
              // If gateway is offline, enforce local credential match if present
              if (matchedCred && matchedCred.password && matchedCred.password !== pass) {
                showError("Incorrect password.");
                return;
              }
            }
          }

          const derivedName =
            remoteUser?.name ||
            matchedCred?.name ||
            (emailVal ? suggestNameFromEmail(emailVal) : `User ${phoneVal.slice(-4)}`);

          await finalizeUser(
            {
              name: derivedName,
              email: remoteUser?.email || emailVal,
              phone: remoteUser?.phone || phoneVal,
              age: Number(remoteUser?.age || matchedCred?.age) || 18,
              bio: remoteUser?.bio || "",
              avatar: remoteUser?.avatar || "",
              password: pass,
              provider: "password"
            },
            showError
          );
        };

        submitBtn.addEventListener("click", handleLogin);
        loginPassInput?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleLogin();
          }
        });
      } else if (state.mode === "signup") {
        const nameInput = backdrop.querySelector("#signup-name-input");
        const contactInput = backdrop.querySelector("#signup-contact-input");
        const passInput = backdrop.querySelector("#signup-pass-input");
        const submitBtn = backdrop.querySelector("#signup-submit-btn");

        const handleSignup = async () => {
          captureCurrentInputs();
          const cleanName = state.name.trim();
          const cleanContact = (state.contact || state.identifier).trim();
          const pass = state.password;
          state.errorMsg = "";

          if (cleanName.length < 2) {
            showError("Enter your name (at least 2 characters).");
            nameInput?.focus();
            return;
          }

          if (!isValidEmailOrPhone(cleanContact)) {
            showError("Enter a valid email address or phone number.");
            contactInput?.focus();
            return;
          }

          if (!pass || pass.length < 4) {
            showError("Create a password with at least 4 characters.");
            passInput?.focus();
            return;
          }

          const emailVal = isValidEmail(cleanContact) ? cleanContact.toLowerCase() : "";
          const phoneVal = isValidPhone(cleanContact) ? cleanContact : "";

          await finalizeUser(
            {
              name: cleanName,
              email: emailVal,
              phone: phoneVal,
              age: 18,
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
        const idInput = backdrop.querySelector("#forgot-id-input");
        const newPassInput = backdrop.querySelector("#forgot-new-pass-input");
        const backBtn = backdrop.querySelector("#forgot-back-btn");
        const resetBtn = backdrop.querySelector("#forgot-reset-btn");

        backBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "login";
          state.password = "";
          state.errorMsg = "";
          state.resetSent = false;
          renderModal();
        });

        resetBtn.addEventListener("click", async () => {
          captureCurrentInputs();
          const rawId = state.identifier.trim();
          const nextPass = state.password;
          state.errorMsg = "";

          if (!isValidEmailOrPhone(rawId)) {
            showError("Enter the email or phone number tied to your account.");
            idInput?.focus();
            return;
          }

          if (!nextPass || nextPass.length < 4) {
            showError("New password must be at least 4 characters.");
            newPassInput?.focus();
            return;
          }

          const emailVal = isValidEmail(rawId) ? rawId.toLowerCase() : "";
          const phoneVal = isValidPhone(rawId) ? rawId : "";

          saveLocalCredential(rawId, nextPass, {
            email: emailVal,
            phone: phoneVal
          });

          if (emailVal) {
            await syncAccountToBackend(
              {
                uid: `id_${emailVal}`,
                name: suggestNameFromEmail(emailVal),
                email: emailVal,
                phone: phoneVal,
                handle: buildHandle(suggestNameFromEmail(emailVal)),
                age: 18
              },
              nextPass
            );
          }

          state.resetSent = true;
          state.password = "";
          renderModal();
        });
      } else if (state.mode === "google_profile") {
        const nameInput = backdrop.querySelector("#google-profile-name-input");
        const ageInput = backdrop.querySelector("#google-profile-age-input");
        const backBtn = backdrop.querySelector("#google-profile-back-btn");
        const finishBtn = backdrop.querySelector("#google-profile-finish-btn");

        backBtn.addEventListener("click", () => {
          captureCurrentInputs();
          state.mode = "google";
          state.errorMsg = "";
          renderModal();
        });

        const handleFinishGoogleProfile = async () => {
          captureCurrentInputs();
          const cleanName = state.googleProfileName.trim();
          const numericAge = Number(state.googleProfileAge);

          if (cleanName.length < 2) {
            showError("Enter your full name (at least 2 characters).");
            nameInput?.focus();
            return;
          }

          if (!Number.isFinite(numericAge) || numericAge < 13 || numericAge > 120) {
            showError("Enter a valid age (between 13 and 120).");
            ageInput?.focus();
            return;
          }

          await finalizeUser(
            {
              name: cleanName,
              email: state.googleEmail,
              age: numericAge,
              provider: "google"
            },
            showError
          );
        };

        finishBtn.addEventListener("click", handleFinishGoogleProfile);
        ageInput?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleFinishGoogleProfile();
          }
        });
      } else if (state.mode === "google") {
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
          const clean = state.googleEmail.trim().toLowerCase();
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

        const signInWithGoogleEmail = async (pickedEmail) => {
          const gEmail = String(pickedEmail || "").trim().toLowerCase();
          if (!isValidEmail(gEmail)) {
            showError("Select an email above or enter a valid Google email.");
            gEmailInput?.focus();
            return;
          }

          rememberGoogleAccount(gEmail);
          const matchedCred = findSavedAccountByIdentifier(gEmail);

          if (matchedCred && matchedCred.name && matchedCred.name.trim().length >= 2) {
            await finalizeUser(
              {
                name: matchedCred.name.trim(),
                email: gEmail,
                phone: matchedCred.phone || "",
                age: Number(matchedCred.age) || 18,
                provider: "google"
              },
              showError
            );
            return;
          }

          state.googleEmail = gEmail;
          state.googleProfileName = suggestNameFromEmail(gEmail);
          state.googleProfileAge = "18";
          state.errorMsg = "";
          state.mode = "google_profile";
          renderModal();
        };

        backdrop.querySelectorAll(".google-pick-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const addr = btn.getAttribute("data-google-email");
            signInWithGoogleEmail(addr);
          });
        });

        contBtn.addEventListener("click", () => {
          captureCurrentInputs();
          signInWithGoogleEmail(state.googleEmail);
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

  const remote = await fetchRemoteProfile({ email: user.email, handle: user.handle });
  if (remote) user = remote;

  const check = await syncAccountToBackend(user);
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

  return user;
}