import { isNativeApp, logoutAccount, readStoredSession } from "./platform.js";
import {
  VEZLIVO_SAFETY_STANDARDS,
  renderSafetyStandardsHTML
} from "./safety-standard.js";

const OWNER_EMAIL = "greatgoodluckp@gmail.com";

const DEFAULT_SETTINGS = {
  darkMode: true,
  language: "English",
  coinsBalance: 250,
  autoplayFeed: true,
  defaultMuted: true,
  dataSaver: false,
  defaultTab: "For You",
  pushNotifications: true,
  likeCommentAlerts: true,
  dmAlerts: true,
  liveAlerts: true,
  privateAccount: false,
  blockedUsers: [],
  commentPermission: "Everyone",
  mentionPermission: "Everyone",
  dmPermission: "Friends",
  allowReuse: true,
  followingListVisibility: "Only you",
  likedVideosVisibility: "Only you",
  acceptedContentStandard: false
};

let sessionUser = null;
let sessionSettings = { ...DEFAULT_SETTINGS };
let sessionCounts = { posts: 0, clips: 0, inbox: 0 };

export function setSettingsSessionState({ user, settings, counts } = {}) {
  if (user !== undefined) sessionUser = user;
  if (settings && typeof settings === "object") {
    sessionSettings = {
      ...DEFAULT_SETTINGS,
      ...sessionSettings,
      ...settings,
      blockedUsers: Array.isArray(settings.blockedUsers)
        ? [...settings.blockedUsers]
        : sessionSettings.blockedUsers
    };
  }
  if (counts && typeof counts === "object") {
    sessionCounts = { ...sessionCounts, ...counts };
  }
}

export function getUserSettings() {
  const userSettings =
    sessionUser?.settings && typeof sessionUser.settings === "object"
      ? sessionUser.settings
      : {};
  const merged = { ...DEFAULT_SETTINGS, ...sessionSettings, ...userSettings };
  return {
    ...merged,
    blockedUsers: Array.isArray(merged.blockedUsers) ? merged.blockedUsers : []
  };
}

export function saveUserSettings(next) {
  sessionSettings = { ...getUserSettings(), ...next };
  window.dispatchEvent(
    new CustomEvent("vezlivo:settings-changed", { detail: { settings: sessionSettings } })
  );
  return sessionSettings;
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getInitials(name) {
  const parts = String(name || "U").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function resolveAvatarUrl(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  return raw;
}

function getUserAvatarUrl(user) {
  if (!user || typeof user !== "object") return "";
  const candidates = [
    user.avatarUrl,
    user.avatar,
    user.photoURL,
    user.photoUrl,
    user.picture,
    user.photo,
    user.image
  ];
  for (const src of candidates) {
    const resolved = resolveAvatarUrl(src);
    if (resolved) return resolved;
  }
  return "";
}

function renderAvatarCircle(name, avatarUrl, size = 54) {
  const initials = escapeHtml(getInitials(name || "Member"));
  const cleanUrl = resolveAvatarUrl(avatarUrl);
  if (!cleanUrl) {
    return `<div style="width:${size}px;height:${size}px;border-radius:999px;background:#2b1d47;border:1.5px solid rgba(168,85,247,0.5);display:flex;align-items:center;justify-content:center;font-weight:700;color:#fff;flex-shrink:0;">${initials}</div>`;
  }
  return `
    <div style="width:${size}px;height:${size}px;border-radius:999px;overflow:hidden;border:1.5px solid rgba(168,85,247,0.5);background:#2b1d47;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
      <img
        src="${escapeHtml(cleanUrl)}"
        alt="${escapeHtml(name || "Profile")}"
        style="width:100%;height:100%;object-fit:cover;display:block;"
        onerror="this.style.display='none';this.parentElement.textContent='${initials}';"
      />
    </div>
  `;
}

function renderRow({ id, dataAction, icon, title, subtitle, value, danger = false, rightHtml = "" }) {
  return `
    <button
      type="button"
      ${id ? `id="${escapeHtml(id)}"` : ""}
      ${dataAction ? `data-settings-action="${escapeHtml(dataAction)}"` : ""}
      style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;background:rgba(255,255,255,0.03);border:none;border-bottom:1px solid rgba(255,255,255,0.06);color:${danger ? "#fb7185" : "#f5f3ff"};text-align:left;cursor:pointer;"
    >
      <div style="display:flex;align-items:center;gap:12px;min-width:0;">
        <span style="width:28px;height:28px;border-radius:8px;display:flex;align-items:center;justify-content:center;color:${danger ? "#fb7185" : "#a855f7"};font-size:16px;flex-shrink:0;">${icon}</span>
        <div style="min-width:0;">
          <div style="font-size:15px;font-weight:600;color:${danger ? "#fb7185" : "#ffffff"};">${escapeHtml(title)}</div>
          ${subtitle ? `<div style="font-size:12px;color:#9e95b8;margin-top:2px;">${escapeHtml(subtitle)}</div>` : ""}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
        ${rightHtml}
        ${value ? `<span style="font-size:13px;color:#b8b0cc;">${escapeHtml(value)}</span>` : ""}
        ${rightHtml ? "" : `<span style="color:#7c7296;font-size:18px;line-height:1;">›</span>`}
      </div>
    </button>
  `;
}

function renderSection(label, rowsHtml) {
  return `
    <div style="margin-top:16px;">
      <div style="font-size:13px;font-weight:700;color:#d4cde8;margin:0 0 8px 2px;">${escapeHtml(label)}</div>
      <div style="background:#0d0b14;border:1px solid rgba(255,255,255,0.08);border-radius:16px;overflow:hidden;">
        ${rowsHtml}
      </div>
    </div>
  `;
}

export function mountSettings(container, options = {}) {
  if (!container) return;

  const { onAuthChange, onBack } = options;
  const stored = readStoredSession?.() || null;
  if (options.user !== undefined) sessionUser = options.user;
  else if (!sessionUser && stored) sessionUser = stored;

  if (options.counts) sessionCounts = { ...sessionCounts, ...countsOr(options.counts) };

  let activeSubView = null; // null | "security" | "privacy" | "safety" | "blocked" | "notifications" | "history" | "help" | "about"
  let statusMessage = "";

  const renderSubView = (pref, user) => {
    const titleMap = {
      security: "Account Security",
      privacy: "Privacy Settings",
      safety: "Safety Standards",
      blocked: "Blocked Users",
      notifications: "Notifications",
      history: "Watch History",
      help: "Help Centre",
      about: "About Vezlivo"
    };

    let bodyHtml = "";
    if (activeSubView === "blocked") {
      bodyHtml = `
        <div style="display:flex;gap:8px;margin-bottom:12px;">
          <input id="vz-block-input" type="text" placeholder="@handle or username"
            style="flex:1;height:42px;border-radius:12px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.05);color:#fff;padding:0 12px;" />
          <button id="vz-block-add-btn" type="button"
            style="padding:0 16px;border-radius:12px;border:none;background:#7c3aed;color:#fff;font-weight:700;cursor:pointer;">Block</button>
        </div>
        ${
          pref.blockedUsers.length
            ? pref.blockedUsers
                .map(
                  (u) => `
                <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
                  <span>${escapeHtml(u)}</span>
                  <button type="button" data-unblock="${escapeHtml(u)}"
                    style="background:rgba(255,255,255,0.08);color:#fff;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;">Unblock</button>
                </div>
              `
                )
                .join("")
            : `<div style="color:#9e95b8;font-size:13px;">No blocked accounts.</div>`
        }
      `;
    } else if (activeSubView === "notifications") {
      bodyHtml = [
        ["pushNotifications", "Push notifications"],
        ["likeCommentAlerts", "Likes & comments"],
        ["dmAlerts", "Direct messages"],
        ["liveAlerts", "LIVE alerts"]
      ]
        .map(
          ([key, label]) => `
          <label style="display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
            <span>${label}</span>
            <input type="checkbox" data-pref-toggle="${key}" ${pref[key] ? "checked" : ""} />
          </label>
        `
        )
        .join("");
    } else if (activeSubView === "privacy") {
      bodyHtml = `
        <label style="display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
          <span>Private account</span>
          <input type="checkbox" data-pref-toggle="privateAccount" ${pref.privateAccount ? "checked" : ""} />
        </label>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 0;">
          <span>Direct messages</span>
          <select data-pref-select="dmPermission" style="background:#1b1529;color:#fff;border:1px solid rgba(255,255,255,0.18);border-radius:8px;padding:6px 10px;">
            ${["Everyone", "Friends", "No one"]
              .map((opt) => `<option value="${opt}" ${pref.dmPermission === opt ? "selected" : ""}>${opt}</option>`)
              .join("")}
          </select>
        </div>
      `;
    } else if (activeSubView === "safety") {
      bodyHtml = `
        <input
          id="vz-safety-search"
          type="search"
          placeholder="Search rules (strikes, appeals, spam...)"
          style="width:100%;height:40px;margin-bottom:12px;border-radius:10px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.05);color:#fff;padding:0 12px;"
        />
        <div id="vz-safety-doc" style="max-height:62dvh;overflow-y:auto;padding-right:4px;font-size:13px;line-height:1.55;color:#e6e0f5;">
          ${renderSafetyStandardsHTML(VEZLIVO_SAFETY_STANDARDS)}
        </div>
      `;
    } else if (activeSubView === "security") {
      bodyHtml = `
        <div style="font-size:13px;color:#cfc7e6;line-height:1.6;">
          <div><strong>Email:</strong> ${escapeHtml(user?.email || "Not signed in")}</div>
          <div><strong>Account ID:</strong> ${escapeHtml(user?.uid || "—")}</div>
          <div><strong>Environment:</strong> ${isNativeApp() ? "Native Mobile" : "Web"}</div>
        </div>
      `;
    } else if (activeSubView === "history") {
      bodyHtml = `
        <div style="font-size:13px;color:#cfc7e6;line-height:1.6;">
          <div>Cached posts &amp; clips: ${Number(sessionCounts.clips || 0) + Number(sessionCounts.posts || 0)}</div>
          <div>Cached inbox items: ${Number(sessionCounts.inbox || 0)}</div>
        </div>
      `;
    } else if (activeSubView === "help") {
      bodyHtml = `<div style="font-size:13px;color:#cfc7e6;line-height:1.6;">Need help with your account or uploads? Contact support at ${escapeHtml(OWNER_EMAIL)}.</div>`;
    } else {
      bodyHtml = `<div style="font-size:13px;color:#cfc7e6;line-height:1.6;">Vezlivo Technologies — Settings &amp; account controls.</div>`;
    }

    container.innerHTML = `
      <section style="min-height:100dvh;background:#050409;color:#fff;padding:16px;font-family:system-ui,-apple-system,sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
          <button id="vz-sub-back" type="button" style="background:none;border:none;color:#fff;font-size:22px;cursor:pointer;padding:4px 8px;">‹</button>
          <h2 style="margin:0;font-size:18px;font-weight:700;">${escapeHtml(titleMap[activeSubView] || "Settings")}</h2>
          <span style="width:32px;"></span>
        </div>
        ${statusMessage ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:12px;background:rgba(124,58,237,0.22);border:1px solid rgba(168,85,247,0.45);font-size:13px;">${escapeHtml(statusMessage)}</div>` : ""}
        <div style="background:#0d0b14;border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:16px;">
          ${bodyHtml}
        </div>
      </section>
    `;

    const safetySearch = container.querySelector("#vz-safety-search");
    const safetyDoc = container.querySelector("#vz-safety-doc");
    safetySearch?.addEventListener("input", () => {
      const q = safetySearch.value.trim().toLowerCase();
      safetyDoc?.querySelectorAll(".vs-section").forEach((sec) => {
        const match = !q || sec.textContent.toLowerCase().includes(q);
        sec.style.display = match ? "" : "none";
      });
    });

    container.querySelector("#vz-sub-back")?.addEventListener("click", () => {
      activeSubView = null;
      statusMessage = "";
      render();
    });

    container.querySelectorAll("[data-pref-toggle]").forEach((el) => {
      el.addEventListener("change", (e) => {
        const input = /** @type {HTMLInputElement} */ (e.target);
        const key = input.getAttribute("data-pref-toggle");
        if (!key) return;
        saveUserSettings({ [key]: input.checked });
        statusMessage = "Saved.";
        render();
      });
    });

    container.querySelectorAll("[data-pref-select]").forEach((el) => {
      el.addEventListener("change", (e) => {
        const sel = /** @type {HTMLSelectElement} */ (e.target);
        const key = sel.getAttribute("data-pref-select");
        if (!key) return;
        saveUserSettings({ [key]: sel.value });
        statusMessage = `Updated to ${sel.value}.`;
        render();
      });
    });

    container.querySelector("#vz-block-add-btn")?.addEventListener("click", () => {
      const input = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-block-input"));
      const val = String(input?.value || "").trim();
      if (!val) return;
      saveUserSettings({ blockedUsers: Array.from(new Set([...pref.blockedUsers, val])) });
      statusMessage = `Blocked ${val}.`;
      render();
    });

    container.querySelectorAll("[data-unblock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-unblock");
        saveUserSettings({ blockedUsers: pref.blockedUsers.filter((x) => x !== target) });
        statusMessage = `Unblocked ${target}.`;
        render();
      });
    });
  };

  const render = () => {
    const user = sessionUser || readStoredSession?.() || null;
    const pref = getUserSettings();

    if (activeSubView) {
      renderSubView(pref, user);
      return;
    }

    const displayName = user?.name || "Member";
    const rawHandle = String(user?.handle || user?.email?.split("@")[0] || "member").replace(/^@+/, "");
    const avatarUrl = getUserAvatarUrl(user);

    const switchAccounts = [
      {
        name: displayName,
        handle: `@${rawHandle}`,
        avatar: avatarUrl,
        active: true
      }
    ];

    container.innerHTML = `
      <section style="min-height:100dvh;background:#050409;color:#fff;padding:14px 14px 96px;font-family:system-ui,-apple-system,sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 2px 14px;">
          <button id="settings-back-btn" type="button" aria-label="Back"
            style="background:none;border:none;color:#fff;font-size:26px;line-height:1;cursor:pointer;padding:2px 6px;">‹</button>
          <h1 style="margin:0;font-size:20px;font-weight:700;letter-spacing:-0.01em;">Settings</h1>
          <span style="color:#d4cde8;font-size:20px;">⚙</span>
        </div>

        ${statusMessage ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:12px;background:rgba(124,58,237,0.22);border:1px solid rgba(168,85,247,0.45);font-size:13px;">${escapeHtml(statusMessage)}</div>` : ""}

        <button id="settings-profile-card" type="button"
          style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-radius:20px;border:1px solid rgba(168,85,247,0.38);background:linear-gradient(90deg,rgba(88,28,135,0.48) 0%,rgba(28,15,54,0.85) 60%,rgba(12,10,20,0.95) 100%);color:#fff;cursor:pointer;text-align:left;">
          <div style="display:flex;align-items:center;gap:14px;min-width:0;">
            ${renderAvatarCircle(displayName, avatarUrl, 58)}
            <div style="min-width:0;">
              <div style="font-size:19px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(displayName)}</div>
              <div style="font-size:14px;color:#cfc7e6;margin-top:2px;">@${escapeHtml(rawHandle)}</div>
            </div>
          </div>
          <span style="color:#d4cde8;font-size:22px;">›</span>
        </button>

        <div style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;border-radius:18px;background:#0f0c18;border:1px solid rgba(255,255,255,0.08);">
          <div style="display:flex;align-items:center;gap:12px;min-width:0;">
            <span style="font-size:22px;color:#a855f7;">👛</span>
            <div>
              <div style="font-size:15px;font-weight:700;">Coins &amp; Gifts</div>
              <div style="font-size:13px;color:#b8b0cc;">My Balance: <strong style="color:#facc15;">${Number(pref.coinsBalance || 0)} Coins</strong></div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button id="settings-buy-coins-btn" type="button"
              style="border:none;border-radius:999px;background:#7c3aed;color:#fff;font-weight:700;font-size:13px;padding:9px 16px;cursor:pointer;">Buy Coins</button>
            <span style="color:#7c7296;font-size:20px;">›</span>
          </div>
        </div>

        ${renderSection(
          "Account",
          renderRow({ dataAction: "edit_profile", icon: "👤", title: "Edit Profile", subtitle: "Change your profile info" }) +
            renderRow({ dataAction: "security", icon: "🛡", title: "Account Security", subtitle: "Password, email & verification" })
        )}

        ${renderSection(
          "Privacy & Safety",
          renderRow({ dataAction: "safety", icon: "📜", title: "Safety Standards", subtitle: "Rules, strikes, mutes & appeals" }) +
            renderRow({ dataAction: "privacy", icon: "🔒", title: "Privacy Settings", subtitle: "Control who can see your content" }) +
            renderRow({ dataAction: "blocked", icon: "🚫", title: "Blocked Users", subtitle: "Manage blocked accounts", value: pref.blockedUsers.length ? String(pref.blockedUsers.length) : "" }) +
            renderRow({ dataAction: "privacy", icon: "💬", title: "Comments & Messages", subtitle: "Who can comment and message you" })
        )}

        ${renderSection(
          "Notifications",
          renderRow({ dataAction: "notifications", icon: "🔔", title: "Notifications", subtitle: "Likes, comments, and more" })
        )}

        ${renderSection(
          "Content & Activity",
          renderRow({ dataAction: "your_videos", icon: "▶", title: "Your Videos", subtitle: "Liked videos, saved videos & drafts" }) +
            renderRow({ dataAction: "history", icon: "🕒", title: "Watch History", subtitle: "Your viewing history" })
        )}

        ${renderSection(
          "Appearance",
          renderRow({
            icon: "🌙",
            title: "Dark Mode",
            rightHtml: `
              <input id="settings-dark-toggle" type="checkbox" ${pref.darkMode ? "checked" : ""}
                style="width:44px;height:24px;accent-color:#7c3aed;cursor:pointer;" />
            `
          }) +
            renderRow({ dataAction: "language", icon: "🌐", title: "Language", value: pref.language || "English" })
        )}

        ${renderSection(
          "Support",
          renderRow({ dataAction: "help", icon: "❓", title: "Help Centre", subtitle: "Get help or report a problem" }) +
            renderRow({ dataAction: "about", icon: "ℹ", title: "About", subtitle: "App info and terms" })
        )}

        <div style="margin-top:16px;">
          <div style="font-size:13px;font-weight:700;color:#d4cde8;margin:0 0 8px 2px;">Switch Account</div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:18px;background:#0d0b14;border:1px solid rgba(255,255,255,0.08);overflow-x:auto;">
            <div style="display:flex;align-items:center;gap:14px;">
              ${switchAccounts
                .map(
                  (acc) => `
                  <div style="display:flex;align-items:center;gap:8px;white-space:nowrap;">
                    ${renderAvatarCircle(acc.name, acc.avatar, 42)}
                    <div>
                      <div style="font-size:13px;font-weight:700;">${escapeHtml(acc.name)}</div>
                      <div style="font-size:11px;color:#9e95b8;">${escapeHtml(acc.handle)}</div>
                    </div>
                    <span style="width:20px;height:20px;border-radius:999px;background:#7c3aed;color:#fff;font-size:12px;display:inline-flex;align-items:center;justify-content:center;">✓</span>
                  </div>
                `
                )
                .join("")}
            </div>
            <button id="settings-add-account-btn" type="button"
              style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:4px 10px;border:none;border-left:1px solid rgba(255,255,255,0.12);background:transparent;color:#c084fc;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;">
              <span style="font-size:20px;line-height:1;">+</span>
              <span>Add Account</span>
            </button>
          </div>
        </div>

        <button id="settings-logout-btn" type="button"
          style="width:100%;margin-top:16px;height:54px;border-radius:16px;border:1px solid rgba(251,113,133,0.22);background:rgba(24,14,24,0.92);color:#fb7185;font-size:16px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:10px;cursor:pointer;">
          <span>↪</span>
          <span>Log Out</span>
        </button>
      </section>
    `;

    container.querySelector("#settings-back-btn")?.addEventListener("click", () => {
      if (typeof onBack === "function") onBack();
    });

    container.querySelector("#settings-profile-card")?.addEventListener("click", () => {
      if (typeof onBack === "function") onBack();
    });

    container.querySelector("#settings-buy-coins-btn")?.addEventListener("click", () => {
      statusMessage = "Coins store is coming soon.";
      render();
    });

    container.querySelector("#settings-dark-toggle")?.addEventListener("change", (e) => {
      const checked = /** @type {HTMLInputElement} */ (e.target).checked;
      saveUserSettings({ darkMode: checked });
      statusMessage = checked ? "Dark Mode enabled." : "Dark Mode off.";
      render();
    });

    container.querySelector("#settings-add-account-btn")?.addEventListener("click", () => {
      window.vezlivoAuth?.open?.("register");
    });

    container.querySelectorAll("[data-settings-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const action = btn.getAttribute("data-settings-action");
        if (action === "edit_profile" || action === "your_videos") {
          if (typeof onBack === "function") onBack();
          return;
        }
        if (action === "language") {
          const nextLang = pref.language === "English" ? "Français" : "English";
          saveUserSettings({ language: nextLang });
          statusMessage = `Language set to ${nextLang}.`;
          render();
          return;
        }
        activeSubView = action;
        statusMessage = "";
        render();
      });
    });

    container.querySelector("#settings-logout-btn")?.addEventListener("click", async () => {
      await logoutAccount();
      sessionUser = null;
      window.vezlivoSession = null;
      window.dispatchEvent(new CustomEvent("vezlivo:account-logged-out", {}));
      if (typeof onAuthChange === "function") onAuthChange(null);
      window.vezlivoAuth?.open?.("login");
    });
  };

  render();

  const onHydrated = (event) => {
    if (!container.isConnected) return;
    const detail = event?.detail || {};
    if (detail.user) sessionUser = detail.user;
    if (detail.user?.settings && typeof detail.user.settings === "object") {
      sessionSettings = { ...DEFAULT_SETTINGS, ...sessionSettings, ...detail.user.settings };
    }
    render();
  };
  window.addEventListener("vezlivo:account-hydrated", onHydrated);
}

function countsOr(counts) {
  return {
    posts: Number(counts?.posts || 0),
    clips: Number(counts?.clips || 0),
    inbox: Number(counts?.inbox || 0)
  };
}

export default mountSettings;
