import {
  fetchRemoteProfile,
  getCurrentUser,
  getInitials,
  isLoggedIn,
  isOwnerUser,
  logoutUser,
  openOwnerUsersModal,
  requireUserAccess
} from "./auth.js";
import { getGatewayUrl, isNativeApp, safeReadJson, safeWriteJson } from "./platform.js";

const GATEWAY_URL = getGatewayUrl(3000);
const SETTINGS_KEY = "vezlivo_user_settings";
const RESEND_TIMER_STORAGE_KEY = "vezlivo_otp_resend_timers";
const INITIAL_RESEND_SECONDS = 59 * 60 + 59; // 59:59
const SESSION_USER_KEYS = [
  "vezlivo_current_user",
  "vezlivo_user",
  "vezlivo_session_user",
  "currentUser"
];

const DEFAULT_SETTINGS = {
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

const CONTENT_PROTECTION_SECTIONS = [
  {
    heading: "Policy purpose",
    lines: [
      "Vezlivo is designed to provide a safe, respectful and responsible environment for sharing videos, photographs, livestreams, comments and other content.",
      "Every user must follow this standard. Violations may result in content removal, account restrictions or permanent account termination."
    ]
  },
  {
    heading: "1. Prohibited Sexual Content",
    lines: [
      "Users must not upload, share or distribute:",
      "• Pornographic or sexually explicit videos.",
      "• Explicit nudity or sexual performances.",
      "• Content created to sexually exploit or solicit other people.",
      "• Sexual services or paid sexual content.",
      "• Sexually exploitative or inappropriate material involving minors."
    ]
  },
  {
    heading: "2. Child Protection",
    lines: [
      "• Exploiting, grooming or targeting children is strictly prohibited.",
      "• Users must not request or distribute sexual images of minors.",
      "• Adults must not use Vezlivo to manipulate or exploit children.",
      "• Attempts to endanger or abuse minors will result in urgent action and appropriate reporting."
    ]
  },
  {
    heading: "3. Violence and Graphic Content",
    lines: [
      "• No graphic videos showing severe injuries or disturbing violence.",
      "• No content celebrating murder, abuse or cruelty.",
      "• No threats to physically harm another person.",
      "• No content encouraging real-world violent attacks."
    ]
  },
  {
    heading: "4. Dangerous Activities",
    lines: [
      "• No dangerous challenges encouraging people to risk their lives.",
      "• No tutorials encouraging harmful or illegal activities.",
      "• No promotion of reckless behaviour that could seriously injure someone.",
      "• No encouragement of dangerous substance use."
    ]
  },
  {
    heading: "5. Harassment and Bullying",
    lines: [
      "• No cyberbullying or targeted humiliation.",
      "• No threats, intimidation or stalking.",
      "• No publishing private information to threaten or embarrass someone.",
      "• No campaigns encouraging people to attack another user."
    ]
  },
  {
    heading: "6. Hate and Discrimination",
    lines: [
      "• No attacks against people based on their race, ethnicity, religion, disability or other protected characteristics.",
      "• No promotion of violent extremist movements.",
      "• No content encouraging discrimination or violence against a group of people."
    ]
  },
  {
    heading: "7. Illegal Activities",
    lines: [
      "• No promotion or facilitation of illegal activities.",
      "• No trafficking or exploitation.",
      "• No fraudulent schemes or criminal services.",
      "• No content encouraging criminal activity."
    ]
  },
  {
    heading: "8. Privacy and Personal Information",
    lines: [
      "• No sharing another person's private information without permission.",
      "• No publishing private conversations, addresses or confidential records to threaten someone.",
      "• No impersonating another person to deceive users."
    ]
  },
  {
    heading: "9. Scams and Misleading Activities",
    lines: [
      "• No fraudulent investment promises.",
      "• No fake giveaways intended to steal information or money.",
      "• No phishing or attempts to steal accounts.",
      "• No deceptive links or impersonation of Vezlivo Technologies."
    ]
  },
  {
    heading: "10. Livestream Protection",
    lines: [
      "All livestreams must follow the Vezlivo Content Protection Standard.",
      "Users must not:",
      "• Broadcast prohibited sexual content.",
      "• Broadcast graphic violence.",
      "• Encourage dangerous activities.",
      "• Harass or threaten viewers.",
      "• Use livestreams to facilitate exploitation or illegal activities.",
      "Vezlivo may interrupt or terminate livestreams that violate this standard."
    ]
  },
  {
    heading: "11. Copyright and Intellectual Property",
    lines: [
      "• Do not upload content that infringes another person's copyright.",
      "• Do not impersonate another creator.",
      "• Do not distribute stolen or unauthorized content."
    ]
  },
  {
    heading: "12. Enforcement and Account Protection",
    lines: [
      "Vezlivo Technologies reserves the right to:",
      "• Remove prohibited content.",
      "• Restrict access to certain features.",
      "• Suspend accounts.",
      "• Permanently terminate accounts for serious or repeated violations.",
      "• Preserve relevant information and report matters to appropriate authorities when legally required.",
      "Users may appeal enforcement decisions through the designated Vezlivo support process."
    ]
  },
  {
    heading: "13. Reporting and User Protection",
    lines: [
      "Every user should be able to:",
      "• Report prohibited videos and photographs.",
      "• Report abusive accounts.",
      "• Block unwanted users.",
      "• Submit safety complaints.",
      "• Request assistance from Vezlivo's safety team.",
      "Reports will be reviewed and appropriate action taken."
    ]
  },
  {
    heading: "14. Acceptance of This Standard",
    lines: [
      "Every user must accept the Vezlivo Content Protection Standard before uploading content or using user-generated content features.",
      "Vezlivo Technologies may update this standard when necessary to improve platform safety and comply with applicable laws."
    ]
  },
  {
    heading: "OUR PRINCIPLE",
    lines: [
      "Vezlivo is a platform for creativity, communication, entertainment and responsible expression.",
      "Freedom to create does not mean freedom to exploit, threaten, abuse or endanger others."
    ]
  },
  {
    heading: "VEZLIVO TECHNOLOGIES",
    lines: [
      "Building responsibly. Protecting every user."
    ]
  }
];

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveAvatarUrl(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  if (raw.startsWith("/uploads/")) return `${GATEWAY_URL}${raw}`;
  return raw;
}

function getUserAvatarUrl(user, overrideAvatar = "") {
  if (overrideAvatar) {
    const resolvedOverride = resolveAvatarUrl(overrideAvatar);
    if (resolvedOverride) return resolvedOverride;
  }
  if (!user || typeof user !== "object") return "";
  const candidates = [
    user.photoURL,
    user.photoUrl,
    user.avatar,
    user.avatarUrl,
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

function renderUserAvatar(user, overrideAvatar = "") {
  const initials = escapeHtml(getInitials(user?.name || "U"));
  const avatarUrl = getUserAvatarUrl(user, overrideAvatar);
  if (!avatarUrl) {
    return `<div class="avatar-circle">${initials}</div>`;
  }
  return `
    <div class="avatar-circle" style="overflow:hidden;padding:0;">
      <img
        src="${escapeHtml(avatarUrl)}"
        alt="${escapeHtml(user?.name || "Profile picture")}"
        style="width:100%;height:100%;object-fit:cover;display:block;"
        onerror="this.style.display='none';this.parentElement.textContent='${initials}';"
      />
    </div>
  `;
}

function normalizePhoneInput(val) {
  return String(val || "").trim().replace(/[^\d+]/g, "");
}

function getTimerKey(mode, target) {
  const cleanMode = String(mode || "").trim().toLowerCase();
  const cleanTarget = String(target || "").trim().toLowerCase();
  return cleanMode && cleanTarget ? `${cleanMode}:${cleanTarget}` : "";
}

function startResendTimer(mode, target) {
  const key = getTimerKey(mode, target);
  if (!key) return;
  const timers = safeReadJson(RESEND_TIMER_STORAGE_KEY, {});
  const nextTimers = timers && typeof timers === "object" ? { ...timers } : {};
  nextTimers[key] = Date.now() + INITIAL_RESEND_SECONDS * 1000;
  safeWriteJson(RESEND_TIMER_STORAGE_KEY, nextTimers);
}

function clearResendTimer(mode, target) {
  const key = getTimerKey(mode, target);
  if (!key) return;
  const timers = safeReadJson(RESEND_TIMER_STORAGE_KEY, {});
  if (!timers || typeof timers !== "object" || !Object.prototype.hasOwnProperty.call(timers, key)) {
    return;
  }
  const nextTimers = { ...timers };
  delete nextTimers[key];
  safeWriteJson(RESEND_TIMER_STORAGE_KEY, nextTimers);
}

function getRemainingResendSeconds(mode, target) {
  const key = getTimerKey(mode, target);
  if (!key) return 0;
  const timers = safeReadJson(RESEND_TIMER_STORAGE_KEY, {});
  if (!timers || typeof timers !== "object") return 0;
  const expiresAt = Number(timers[key] || 0);
  if (!expiresAt) return 0;
  const diffSec = Math.ceil((expiresAt - Date.now()) / 1000);
  if (diffSec <= 0) {
    clearResendTimer(mode, target);
    return 0;
  }
  return Math.min(diffSec, INITIAL_RESEND_SECONDS);
}

function formatCountdown(totalSeconds) {
  const clamped = Math.max(0, Math.min(Number(totalSeconds) || 0, INITIAL_RESEND_SECONDS));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function persistLocalUserUpdates(updatedFields) {
  for (const key of SESSION_USER_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const merged = { ...parsed, ...updatedFields };
        if (updatedFields.avatar && !merged.avatar) merged.avatar = updatedFields.avatar;
        if (merged.avatar && !merged.photoURL) merged.photoURL = merged.avatar;
        localStorage.setItem(key, JSON.stringify(merged));
      }
    } catch (_) {}
  }
}

function applyRemoteSettings(remoteSettings) {
  if (!remoteSettings || typeof remoteSettings !== "object") return null;
  const current = safeReadJson(SETTINGS_KEY, {});
  const merged = {
    ...DEFAULT_SETTINGS,
    ...(current && typeof current === "object" ? current : {}),
    ...remoteSettings,
    blockedUsers: Array.isArray(remoteSettings.blockedUsers)
      ? remoteSettings.blockedUsers
      : Array.isArray(current?.blockedUsers)
      ? current.blockedUsers
      : []
  };
  safeWriteJson(SETTINGS_KEY, merged);
  return merged;
}

export function getUserSettings() {
  const saved = safeReadJson(SETTINGS_KEY, {});
  const user = getCurrentUser();
  const userSettings =
    user?.settings && typeof user.settings === "object" ? user.settings : {};
  const merged = {
    ...DEFAULT_SETTINGS,
    ...(saved && typeof saved === "object" ? saved : {}),
    ...userSettings
  };
  return {
    ...merged,
    blockedUsers: Array.isArray(merged.blockedUsers) ? merged.blockedUsers : []
  };
}

async function syncSettingsToGateway(nextSettings) {
  const user = getCurrentUser();
  if (!user || (!user.email && !user.phone)) return;
  try {
    await fetch(`${GATEWAY_URL}/identity/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email || "",
        phone: user.phone || "",
        handle: user.handle || "",
        name: user.name || "",
        settings: nextSettings
      })
    });
  } catch (_) {}
}

export function saveUserSettings(next) {
  const merged = { ...getUserSettings(), ...next };
  safeWriteJson(SETTINGS_KEY, merged);
  syncSettingsToGateway(merged);
  return merged;
}

const SECTIONS = [
  {
    title: "Account",
    items: [
      { id: "account_info", label: "Account info", value: (_, u) => (u ? u.handle || u.name : "Guest") }
    ]
  },
  {
    title: "Feed & Playback",
    items: [
      { id: "content_prefs", label: "Content preferences", value: (p) => p.defaultTab },
      { id: "playback_pref", label: "Playback & autoplay", value: (p) => (p.autoplayFeed ? "Auto" : "Manual") },
      { id: "data_saver", label: "Data saver", value: (p) => (p.dataSaver ? "On" : "Off") },
      { id: "free_up_space", label: "Clear cached data", value: () => "Clear" }
    ]
  },
  {
    title: "Privacy & Safety",
    items: [
      { id: "private_account", label: "Private account", value: (p) => (p.privateAccount ? "On" : "Off") },
      { id: "blocked_accounts", label: "Blocked accounts", value: (p) => String(p.blockedUsers.length) },
      { id: "comments_perm", label: "Comments", value: (p) => p.commentPermission },
      { id: "dm_perm", label: "Direct messages", value: (p) => p.dmPermission },
      { id: "notifications", label: "Notifications", value: (p) => (p.pushNotifications ? "On" : "Off") }
    ]
  },
  {
    title: "Rules & Support",
    items: [
      {
        id: "content_protection_standard",
        label: "Vezlivo Content Protection Standard",
        value: (p) => (p.acceptedContentStandard ? "Accepted" : "Read")
      },
      { id: "help_centre", label: "Help & app info", value: () => "Info" }
    ]
  }
];

function findTopic(topicId) {
  for (const sec of SECTIONS) {
    const item = sec.items.find((it) => it.id === topicId);
    if (item) return { section: sec, item };
  }
  return null;
}

export function mountSettings(container, options = {}) {
  if (!container) return;

  const { onAuthChange, onBack } = options;
  let activeTopicId = null;
  let statusMessage = "";
  let remoteAvatarOverride = "";

  let contactMode = null; // null | "email" | "phone"
  let contactDraftValue = "";
  let contactOtpCode = "";
  let contactOtpSent = false;
  let contactBusy = false;
  let countdownIntervalId = null;

  const stopCountdownInterval = () => {
    if (countdownIntervalId !== null) {
      window.clearInterval(countdownIntervalId);
      countdownIntervalId = null;
    }
  };

  const resetContactEditor = () => {
    stopCountdownInterval();
    contactMode = null;
    contactDraftValue = "";
    contactOtpCode = "";
    contactOtpSent = false;
    contactBusy = false;
  };

  const syncCountdownDom = () => {
    if (!container.isConnected || activeTopicId !== "account_info" || !contactMode) return;
    const target =
      contactMode === "phone"
        ? normalizePhoneInput(contactDraftValue)
        : String(contactDraftValue || "").trim().toLowerCase();
    const remaining = getRemainingResendSeconds(contactMode, target);
    const timerTextEl = container.querySelector("#vz-resend-countdown-text");
    if (timerTextEl) {
      timerTextEl.textContent =
        remaining > 0
          ? `Send code again available in ${formatCountdown(remaining)}`
          : "You can send the code again now if you did not receive it.";
    }
    if (remaining <= 0 && contactOtpSent) {
      stopCountdownInterval();
      render();
    }
  };

  const ensureCountdownInterval = (mode, target) => {
    stopCountdownInterval();
    if (getRemainingResendSeconds(mode, target) > 0) {
      countdownIntervalId = window.setInterval(syncCountdownDom, 1000);
    }
  };

  const toggleRow = (key, label, pref) => `
    <div class="vz-settings-control-row">
      <span class="vz-settings-row-title">${escapeHtml(label)}</span>
      <input type="checkbox" class="vz-settings-toggle" data-toggle-key="${escapeHtml(key)}" ${pref[key] ? "checked" : ""} />
    </div>
  `;

  const selectRow = (key, label, pref, choices) => `
    <div class="vz-settings-control-row">
      <span class="vz-settings-row-title">${escapeHtml(label)}</span>
      <select class="vz-settings-select" data-select-key="${escapeHtml(key)}">
        ${choices.map((c) => `<option value="${escapeHtml(c)}" ${pref[key] === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
      </select>
    </div>
  `;

  const renderStandardPolicy = (pref) => `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div style="font-size:15px;font-weight:800;color:#0f172a;">VEZLIVO CONTENT PROTECTION STANDARD</div>
      <div style="font-size:12px;font-weight:700;color:#475569;">Issued by Vezlivo Technologies</div>
      ${CONTENT_PROTECTION_SECTIONS.map(
        (block) => `
          <div style="display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px solid #f1f5f9;">
            <div style="font-size:13px;font-weight:800;color:#0f172a;">${escapeHtml(block.heading)}</div>
            ${block.lines
              .map((line) => `<div style="font-size:13px;line-height:1.45;color:#334155;">${escapeHtml(line)}</div>`)
              .join("")}
          </div>
        `
      ).join("")}
      <div style="padding-top:10px;border-top:1px solid #cbd5e1;">
        ${toggleRow("acceptedContentStandard", "I accept the Vezlivo Content Protection Standard", pref)}
      </div>
    </div>
  `;

  const renderAccountInfo = (user, runtimeLabel) => {
    if (!user) {
      return `
        <div class="vz-settings-control-row">
          <div>
            <div class="vz-settings-row-title">Not signed in</div>
            <div class="vz-settings-row-desc">${escapeHtml(runtimeLabel)}</div>
          </div>
          <button type="button" class="primary-btn" id="vz-detail-login-btn">Log in</button>
        </div>
      `;
    }

    const currentPhone = String(user.phone || "").trim();
    const hasPhone = Boolean(currentPhone);
    const activeMode = contactMode === "phone" && hasPhone ? null : contactMode;
    const canSubmitCode = Boolean(contactOtpSent && String(contactOtpCode || "").trim());

    const normalizedDraft =
      activeMode === "phone"
        ? normalizePhoneInput(contactDraftValue)
        : String(contactDraftValue || "").trim().toLowerCase();
    const remainingSec = activeMode ? getRemainingResendSeconds(activeMode, normalizedDraft) : 0;

    return `
      <div class="vz-settings-control-row">
        <div class="post-user">
          ${renderUserAvatar(user, remoteAvatarOverride)}
          <div>
            <div class="vz-settings-row-title">${escapeHtml(user.name)}</div>
            <div class="vz-settings-row-desc">${escapeHtml(user.handle || "—")}</div>
          </div>
        </div>
      </div>

      <div class="vz-settings-control-row">
        <span class="vz-settings-row-desc">Name</span>
        <strong>${escapeHtml(user.name)}</strong>
      </div>

      <div class="vz-settings-control-row">
        <span class="vz-settings-row-desc">Handle</span>
        <span>${escapeHtml(user.handle || "—")}</span>
      </div>

      <div class="vz-settings-control-row">
        <div>
          <div class="vz-settings-row-desc">Email</div>
          <strong>${escapeHtml(user.email || "—")}</strong>
        </div>
        <button
          type="button"
          class="vz-settings-back-btn"
          id="vz-edit-email-btn"
          ${contactBusy ? "disabled" : ""}
        >
          ${activeMode === "email" ? "Cancel" : "Change email"}
        </button>
      </div>

      <div class="vz-settings-control-row">
        <div>
          <div class="vz-settings-row-desc">Phone</div>
          <strong>${escapeHtml(hasPhone ? currentPhone : "Not added")}</strong>
        </div>
        ${
          hasPhone
            ? `<span>Saved</span>`
            : `
              <button
                type="button"
                class="vz-settings-back-btn"
                id="vz-add-phone-btn"
                ${contactBusy ? "disabled" : ""}
              >
                ${activeMode === "phone" ? "Cancel" : "Add phone"}
              </button>
            `
        }
      </div>

      ${
        activeMode
          ? `
            <div style="display:flex;flex-direction:column;gap:12px;padding:14px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc;">
              <div style="font-size:14px;font-weight:700;color:#0f172a;">
                ${activeMode === "email" ? "Change email address" : "Add phone number"}
              </div>

              <div>
                <label
                  for="vz-contact-input"
                  style="display:block;font-size:12px;font-weight:600;color:#475569;margin-bottom:6px;"
                >
                  ${activeMode === "email" ? "New email address" : "Phone number"}
                </label>
                <input
                  type="${activeMode === "email" ? "email" : "tel"}"
                  id="vz-contact-input"
                  value="${escapeHtml(contactDraftValue)}"
                  placeholder="${activeMode === "email" ? "Enter new email address" : "Enter phone number (e.g. +234...)"}"
                  ${contactBusy || contactOtpSent ? "disabled" : ""}
                  style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;background:${contactOtpSent ? "#f1f5f9" : "#ffffff"};"
                />
              </div>

              ${
                !contactOtpSent
                  ? `
                    <button
                      type="button"
                      class="primary-btn"
                      id="vz-send-contact-code-btn"
                      ${contactBusy ? "disabled" : ""}
                      style="width:100%;"
                    >
                      ${contactBusy ? "Sending code..." : "Next / Send code"}
                    </button>
                  `
                  : `
                    <div>
                      <label
                        for="vz-contact-otp-input"
                        style="display:block;font-size:12px;font-weight:600;color:#475569;margin-bottom:6px;"
                      >
                        6-digit verification code
                      </label>
                      <input
                        type="text"
                        inputmode="numeric"
                        id="vz-contact-otp-input"
                        value="${escapeHtml(contactOtpCode)}"
                        placeholder="Enter 6-digit code"
                        ${contactBusy ? "disabled" : ""}
                        style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;background:#ffffff;"
                      />
                    </div>

                    <button
                      type="button"
                      class="primary-btn"
                      id="vz-save-contact-btn"
                      ${contactBusy || !canSubmitCode ? "disabled" : ""}
                      style="width:100%;"
                    >
                      ${
                        contactBusy
                          ? "Verifying..."
                          : activeMode === "email"
                          ? "Verify & save email"
                          : "Verify & save phone"
                      }
                    </button>

                    <div
                      id="vz-resend-countdown-text"
                      style="font-size:12px;color:#64748b;text-align:center;"
                    >
                      ${
                        remainingSec > 0
                          ? `Send code again available in ${formatCountdown(remainingSec)}`
                          : "You can send the code again now if you did not receive it."
                      }
                    </div>

                    ${
                      remainingSec <= 0
                        ? `
                          <button
                            type="button"
                            class="vz-settings-back-btn"
                            id="vz-send-contact-code-btn"
                            ${contactBusy ? "disabled" : ""}
                            style="width:100%;"
                          >
                            ${contactBusy ? "Sending code..." : "Send code again"}
                          </button>
                        `
                        : ""
                    }
                  `
              }
            </div>
          `
          : ""
      }

      <div class="vz-settings-control-row">
        <span class="vz-settings-row-desc">Environment</span>
        <span>${escapeHtml(runtimeLabel)}</span>
      </div>
    `;
  };

  const renderDetail = (topicId, pref, user, runtimeLabel) => {
    const posts = safeReadJson("vezlivo_home_posts", []).length;
    const clips = safeReadJson("vezlivo_short_videos", []).length;
    const inbox = safeReadJson("vezlivo_inbox_messages", []).length;

    switch (topicId) {
      case "account_info":
        return renderAccountInfo(user, runtimeLabel);
      case "content_prefs":
        return `
          ${selectRow("defaultTab", "Default Home tab", pref, ["For You", "Following", "Community"])}
          ${toggleRow("autoplayFeed", "Autoplay feed videos", pref)}
        `;
      case "playback_pref":
        return `
          ${toggleRow("autoplayFeed", "Autoplay videos in feed", pref)}
          ${toggleRow("defaultMuted", "Start videos muted", pref)}
          ${toggleRow("allowReuse", "Allow sound/clip reuse", pref)}
        `;
      case "data_saver":
        return toggleRow("dataSaver", "Data saver (lighter preload)", pref);
      case "free_up_space":
        return `
          <div class="vz-settings-control-row"><span class="vz-settings-row-desc">Cached videos &amp; posts</span><span>${clips + posts}</span></div>
          <div class="vz-settings-control-row"><span class="vz-settings-row-desc">Cached inbox items</span><span>${inbox}</span></div>
          <button type="button" class="primary-btn" id="vz-clear-cache-btn" style="align-self:flex-start;">Clear Cached Feed &amp; Inbox</button>
        `;
      case "private_account":
        return `
          ${toggleRow("privateAccount", "Private account", pref)}
          ${selectRow("followingListVisibility", "Following list", pref, ["Only you", "Friends", "Everyone"])}
          ${selectRow("likedVideosVisibility", "Liked videos", pref, ["Only you", "Friends", "Everyone"])}
        `;
      case "blocked_accounts":
        return `
          <div style="display:flex;gap:8px;">
            <input type="text" id="vz-block-input" placeholder="Enter handle or name to block" style="flex:1;" />
            <button type="button" class="primary-btn" id="vz-block-add-btn">Block</button>
          </div>
          ${
            pref.blockedUsers.length
              ? pref.blockedUsers
                  .map(
                    (name) => `
                    <div class="vz-settings-control-row">
                      <span class="vz-settings-row-title">${escapeHtml(name)}</span>
                      <button type="button" class="vz-settings-back-btn" data-unblock-user="${escapeHtml(name)}">Unblock</button>
                    </div>
                  `
                  )
                  .join("")
              : `<div class="vz-settings-row-desc">No blocked accounts.</div>`
          }
        `;
      case "comments_perm":
        return `
          ${selectRow("commentPermission", "Who can comment", pref, ["Everyone", "Friends", "No one"])}
          ${selectRow("mentionPermission", "Who can @mention you", pref, ["Everyone", "Friends", "No one"])}
        `;
      case "dm_perm":
        return `
          ${selectRow("dmPermission", "Direct messages", pref, ["Everyone", "Friends", "No one"])}
          ${toggleRow("dmAlerts", "Direct message alerts", pref)}
        `;
      case "notifications":
        return `
          ${toggleRow("pushNotifications", "Push notifications", pref)}
          ${toggleRow("likeCommentAlerts", "Likes & comments", pref)}
          ${toggleRow("liveAlerts", "LIVE notifications", pref)}
        `;
      case "content_protection_standard":
        return renderStandardPolicy(pref);
      default:
        return `
          <div class="vz-settings-control-row"><span class="vz-settings-row-desc">App</span><span>Vezlivo</span></div>
          <div class="vz-settings-control-row"><span class="vz-settings-row-desc">Environment</span><span>${escapeHtml(runtimeLabel)}</span></div>
          <div class="vz-settings-control-row"><span class="vz-settings-row-desc">Data storage</span><span>Local device + gateway</span></div>
        `;
    }
  };

  const handleSendContactCode = async (user) => {
    const inputEl = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-contact-input"));
    const rawVal = String(inputEl?.value ?? contactDraftValue ?? "").trim();
    contactDraftValue = rawVal;

    if (contactMode === "email") {
      const nextEmail = rawVal.toLowerCase();
      if (!nextEmail || !nextEmail.includes("@")) {
        statusMessage = "Enter a valid email address first.";
        render();
        return;
      }
      if (nextEmail === String(user?.email || "").trim().toLowerCase()) {
        statusMessage = "Enter a different email address than your current one.";
        render();
        return;
      }
      contactBusy = true;
      render();
      try {
        const res = await fetch(`${GATEWAY_URL}/identity/send-code`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: nextEmail, purpose: "update_email" })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          statusMessage = data.error || "Could not send verification code.";
        } else {
          contactOtpSent = true;
          contactOtpCode = "";
          startResendTimer("email", nextEmail);
          statusMessage = `Verification code sent to ${nextEmail}. Enter the code below.`;
        }
      } catch (err) {
        statusMessage = err.message || "Network error sending code.";
      } finally {
        contactBusy = false;
        render();
      }
      return;
    }

    if (contactMode === "phone") {
      const nextPhone = normalizePhoneInput(rawVal);
      if (!nextPhone || nextPhone.replace(/\D/g, "").length < 7) {
        statusMessage = "Enter a valid phone number first.";
        render();
        return;
      }
      contactBusy = true;
      render();
      try {
        const res = await fetch(`${GATEWAY_URL}/identity/send-code`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: user?.email || "",
            phone: nextPhone,
            purpose: "add_phone"
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          statusMessage = data.error || "Could not send SMS code.";
        } else {
          contactOtpSent = true;
          contactOtpCode = "";
          startResendTimer("phone", nextPhone);
          statusMessage = `Verification code sent to ${nextPhone}. Enter the code below.`;
        }
      } catch (err) {
        statusMessage = err.message || "Network error sending code.";
      } finally {
        contactBusy = false;
        render();
      }
    }
  };

  const handleSaveContact = async (user) => {
    if (!user) return;
    const inputEl = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-contact-input"));
    const otpEl = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-contact-otp-input"));
    const rawVal = String(inputEl?.value ?? contactDraftValue ?? "").trim();
    const codeVal = String(otpEl?.value ?? contactOtpCode ?? "").trim();
    contactDraftValue = rawVal;
    contactOtpCode = codeVal;

    if (!contactOtpSent || !codeVal) {
      statusMessage = "Tap 'Next / Send code' first and enter the verification code before saving.";
      render();
      return;
    }

    const preservedAvatar = remoteAvatarOverride || user.avatar || user.photoURL || "";

    if (contactMode === "email") {
      const nextEmail = rawVal.toLowerCase();
      if (!nextEmail || !nextEmail.includes("@")) {
        statusMessage = "Please enter a valid email address.";
        render();
        return;
      }

      contactBusy = true;
      render();
      try {
        const vRes = await fetch(`${GATEWAY_URL}/identity/verify-code`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: nextEmail, code: codeVal })
        });
        const vData = await vRes.json().catch(() => ({}));
        if (!vRes.ok || vData.ok === false || !vData.verified) {
          statusMessage = vData.error || "Verification code is invalid or expired.";
          contactBusy = false;
          render();
          return;
        }

        const res = await fetch(`${GATEWAY_URL}/identity/sync`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            uid: user.uid,
            previousEmail: user.email || "",
            email: nextEmail,
            phone: user.phone || "",
            handle: user.handle || "",
            name: user.name || "",
            ...(preservedAvatar ? { avatar: preservedAvatar } : {}),
            verifiedCode: codeVal
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          statusMessage = data.error || "Could not update email.";
        } else {
          clearResendTimer("email", nextEmail);
          const mergedUser = {
            ...user,
            ...(data.user || {}),
            email: nextEmail,
            ...(preservedAvatar ? { avatar: data.user?.avatar || preservedAvatar } : {})
          };
          persistLocalUserUpdates(mergedUser);
          resetContactEditor();
          statusMessage = "Email verified and updated.";
          if (typeof onAuthChange === "function") onAuthChange(mergedUser);
        }
      } catch (err) {
        statusMessage = err.message || "Error updating email.";
      } finally {
        contactBusy = false;
        render();
      }
      return;
    }

    if (contactMode === "phone") {
      const nextPhone = normalizePhoneInput(rawVal);
      if (!nextPhone || nextPhone.replace(/\D/g, "").length < 7) {
        statusMessage = "Please enter a valid phone number.";
        render();
        return;
      }

      contactBusy = true;
      render();
      try {
        const vRes = await fetch(`${GATEWAY_URL}/identity/verify-code`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: user.email || "",
            phone: nextPhone,
            code: codeVal
          })
        });
        const vData = await vRes.json().catch(() => ({}));
        if (!vRes.ok || vData.ok === false || !vData.verified) {
          statusMessage = vData.error || "Verification code is invalid or expired.";
          contactBusy = false;
          render();
          return;
        }

        const res = await fetch(`${GATEWAY_URL}/identity/sync`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            uid: user.uid,
            email: user.email || "",
            phone: nextPhone,
            handle: user.handle || "",
            name: user.name || "",
            ...(preservedAvatar ? { avatar: preservedAvatar } : {}),
            verifiedCode: codeVal
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          statusMessage = data.error || "Could not save phone number.";
        } else {
          clearResendTimer("phone", nextPhone);
          const mergedUser = {
            ...user,
            ...(data.user || {}),
            phone: nextPhone,
            ...(preservedAvatar ? { avatar: data.user?.avatar || preservedAvatar } : {})
          };
          persistLocalUserUpdates(mergedUser);
          resetContactEditor();
          statusMessage = "Phone number verified and added.";
          if (typeof onAuthChange === "function") onAuthChange(mergedUser);
        }
      } catch (err) {
        statusMessage = err.message || "Error saving phone number.";
      } finally {
        contactBusy = false;
        render();
      }
    }
  };

  const render = () => {
    const user = getCurrentUser();
    const loggedIn = isLoggedIn(user);
    const isOwner = loggedIn && isOwnerUser(user);
    const runtimeLabel = isNativeApp() ? "Native Mobile" : "Web Preview";
    const pref = getUserSettings();

    if (activeTopicId) {
      const topic = findTopic(activeTopicId);
      container.innerHTML = `
        <section class="vz-settings-wrap">
          <div class="vz-settings-topbar">
            <button type="button" class="vz-settings-back-btn" id="vz-topic-back-btn">← Back</button>
            <h2 class="vz-settings-title">${escapeHtml(topic?.item.label || "Settings")}</h2>
            <span style="width:64px;"></span>
          </div>
          ${statusMessage ? `<div class="vz-settings-toast">${escapeHtml(statusMessage)}</div>` : ""}
          <div class="vz-settings-detail-card">
            ${renderDetail(activeTopicId, pref, user, runtimeLabel)}
          </div>
        </section>
      `;

      if (activeTopicId === "account_info" && contactMode && contactOtpSent) {
        const target =
          contactMode === "phone"
            ? normalizePhoneInput(contactDraftValue)
            : String(contactDraftValue || "").trim().toLowerCase();
        ensureCountdownInterval(contactMode, target);
      } else {
        stopCountdownInterval();
      }

      container.querySelector("#vz-topic-back-btn")?.addEventListener("click", () => {
        activeTopicId = null;
        statusMessage = "";
        resetContactEditor();
        render();
      });

      container.querySelector("#vz-edit-email-btn")?.addEventListener("click", () => {
        if (contactMode === "email") {
          resetContactEditor();
        } else {
          resetContactEditor();
          contactMode = "email";
        }
        statusMessage = "";
        render();
      });

      container.querySelector("#vz-add-phone-btn")?.addEventListener("click", () => {
        if (contactMode === "phone") {
          resetContactEditor();
        } else {
          resetContactEditor();
          contactMode = "phone";
        }
        statusMessage = "";
        render();
      });

      container.querySelector("#vz-contact-input")?.addEventListener("input", (e) => {
        contactDraftValue = /** @type {HTMLInputElement} */ (e.target).value;
      });

      container.querySelector("#vz-contact-otp-input")?.addEventListener("input", (e) => {
        contactOtpCode = /** @type {HTMLInputElement} */ (e.target).value;
        const saveBtn = /** @type {HTMLButtonElement | null} */ (container.querySelector("#vz-save-contact-btn"));
        if (saveBtn) {
          saveBtn.disabled = Boolean(contactBusy || !contactOtpSent || !contactOtpCode.trim());
        }
      });

      container.querySelector("#vz-send-contact-code-btn")?.addEventListener("click", () => {
        handleSendContactCode(user);
      });

      container.querySelector("#vz-save-contact-btn")?.addEventListener("click", () => {
        handleSaveContact(user);
      });

      container.querySelectorAll("[data-toggle-key]").forEach((el) => {
        el.addEventListener("change", (e) => {
          const input = /** @type {HTMLInputElement} */ (e.target);
          const key = input.getAttribute("data-toggle-key");
          if (!key) return;
          saveUserSettings({ [key]: input.checked });
          statusMessage = "Saved.";
          render();
        });
      });

      container.querySelectorAll("[data-select-key]").forEach((el) => {
        el.addEventListener("change", (e) => {
          const sel = /** @type {HTMLSelectElement} */ (e.target);
          const key = sel.getAttribute("data-select-key");
          if (!key) return;
          saveUserSettings({ [key]: sel.value });
          statusMessage = `Updated to ${sel.value}.`;
          render();
        });
      });

      container.querySelector("#vz-clear-cache-btn")?.addEventListener("click", () => {
        try {
          localStorage.removeItem("vezlivo_home_posts");
          localStorage.removeItem("vezlivo_short_videos");
          localStorage.removeItem("vezlivo_inbox_messages");
          statusMessage = "Cached feed and inbox cleared.";
        } catch {
          statusMessage = "Could not clear cache.";
        }
        render();
      });

      container.querySelector("#vz-go-activity-btn")?.addEventListener("click", () => {
        document.querySelector("#nav-activity-btn")?.dispatchEvent(new Event("click", { bubbles: true }));
      });

      container.querySelector("#vz-go-profile-btn")?.addEventListener("click", () => {
        document.querySelector("#nav-profile-btn")?.dispatchEvent(new Event("click", { bubbles: true }));
      });

      container.querySelector("#vz-detail-login-btn")?.addEventListener("click", async () => {
        const activeUser = await requireUserAccess();
        statusMessage = "";
        render();
        if (activeUser && typeof onAuthChange === "function") onAuthChange(activeUser);
      });

      container.querySelector("#vz-block-add-btn")?.addEventListener("click", () => {
        const input = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-block-input"));
        const val = String(input?.value || "").trim();
        if (!val) return;
        saveUserSettings({ blockedUsers: Array.from(new Set([...pref.blockedUsers, val])) });
        statusMessage = `Blocked ${val}.`;
        render();
      });

      container.querySelectorAll("[data-unblock-user]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const targetUser = btn.getAttribute("data-unblock-user");
          saveUserSettings({
            blockedUsers: pref.blockedUsers.filter((item) => item !== targetUser)
          });
          statusMessage = `Unblocked ${targetUser}.`;
          render();
        });
      });

      return;
    }

    stopCountdownInterval();

    container.innerHTML = `
      <section class="vz-settings-wrap">
        <div class="vz-settings-topbar">
          ${
            typeof onBack === "function"
              ? `<button type="button" class="vz-settings-back-btn" id="settings-back-btn">← Back</button>`
              : `<span style="width:64px;"></span>`
          }
          <h2 class="vz-settings-title">Settings</h2>
          <span style="width:64px;"></span>
        </div>

        ${statusMessage ? `<div class="vz-settings-toast">${escapeHtml(statusMessage)}</div>` : ""}

        <div class="vz-settings-account-box">
          ${
            loggedIn
              ? `
                <div class="post-user">
                  ${renderUserAvatar(user, remoteAvatarOverride)}
                  <div class="vz-settings-user-meta">
                    <div class="vz-settings-user-name">${escapeHtml(user.name)} <span class="verified-badge">✓</span></div>
                    <div class="vz-settings-user-sub">${escapeHtml(user.handle || "")}${user.handle && user.email ? " • " : ""}${escapeHtml(user.email || "")}</div>
                  </div>
                </div>
              `
              : `
                <div class="vz-settings-user-meta">
                  <div class="vz-settings-user-name">Not signed in</div>
                  <div class="vz-settings-user-sub">${escapeHtml(runtimeLabel)}</div>
                </div>
              `
          }
        </div>

        ${SECTIONS.map(
          (sec) => `
          <div class="vz-settings-section">
            <div class="vz-settings-section-label">${escapeHtml(sec.title)}</div>
            <div class="vz-settings-group">
              ${sec.items
                .map((it) => {
                  const val = typeof it.value === "function" ? it.value(pref, user) : "";
                  return `
                    <button type="button" class="vz-settings-row" data-open-topic="${escapeHtml(it.id)}">
                      <span class="vz-settings-row-title">${escapeHtml(it.label)}</span>
                      <div class="vz-settings-row-right">
                        ${val ? `<span class="vz-settings-value">${escapeHtml(val)}</span>` : ""}
                        <span class="vz-settings-chevron">›</span>
                      </div>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
        ).join("")}

        <div class="vz-settings-section">
          <div class="vz-settings-section-label">Session</div>
          <div class="vz-settings-group">
            ${
              isOwner
                ? `
                  <button type="button" class="vz-settings-row" id="settings-owner-users-btn">
                    <span class="vz-settings-row-title">Users &amp; Emails (Owner)</span>
                    <span class="vz-settings-chevron">›</span>
                  </button>
                `
                : ""
            }
            <button type="button" class="vz-settings-row" id="settings-switch-btn">
              <span class="vz-settings-row-title">Switch account</span>
              <span class="vz-settings-chevron">›</span>
            </button>
            ${
              loggedIn
                ? `
                  <button type="button" class="vz-settings-row" id="settings-logout-btn">
                    <span class="vz-settings-row-title vz-settings-danger">Log out</span>
                    <span class="vz-settings-chevron">›</span>
                  </button>
                `
                : `
                  <button type="button" class="vz-settings-row" id="settings-login-btn">
                    <span class="vz-settings-row-title" style="color:#2563eb;font-weight:700;">Log in</span>
                    <span class="vz-settings-chevron">›</span>
                  </button>
                `
            }
          </div>
        </div>
      </section>
    `;

    const backBtn = container.querySelector("#settings-back-btn");
    if (backBtn && typeof onBack === "function") {
      backBtn.addEventListener("click", () => onBack());
    }

    container.querySelectorAll("[data-open-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTopicId = btn.getAttribute("data-open-topic");
        statusMessage = "";
        resetContactEditor();
        render();
      });
    });

    const ownerBtn = container.querySelector("#settings-owner-users-btn");
    if (ownerBtn) {
      ownerBtn.addEventListener("click", async () => {
        await openOwnerUsersModal();
        render();
      });
    }

    container.querySelector("#settings-switch-btn")?.addEventListener("click", async () => {
      logoutUser();
      remoteAvatarOverride = "";
      if (typeof onAuthChange === "function") onAuthChange(null);
      const nextUser = await requireUserAccess();
      statusMessage = nextUser ? `Switched to ${nextUser.name}.` : "Signed out.";
      render();
      if (nextUser && typeof onAuthChange === "function") onAuthChange(nextUser);
    });

    const logoutBtn = container.querySelector("#settings-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", () => {
        logoutUser();
        remoteAvatarOverride = "";
        statusMessage = "";
        render();
        if (typeof onAuthChange === "function") {
          onAuthChange(null);
        }
      });
    }

    const loginBtn = container.querySelector("#settings-login-btn");
    if (loginBtn) {
      loginBtn.addEventListener("click", async () => {
        const activeUser = await requireUserAccess();
        statusMessage = "";
        render();
        if (activeUser && typeof onAuthChange === "function") {
          onAuthChange(activeUser);
        }
      });
    }
  };

  render();

  const onHydrated = (event) => {
    if (!container.isConnected) return;
    const hydratedUser = event?.detail?.user;
    if (hydratedUser?.settings && typeof hydratedUser.settings === "object") {
      applyRemoteSettings(hydratedUser.settings);
    }
    const resolved = resolveAvatarUrl(hydratedUser?.avatar || "");
    if (resolved) {
      remoteAvatarOverride = resolved;
    }
    render();
  };
  window.addEventListener("vezlivo:account-hydrated", onHydrated);

  const currentUser = getCurrentUser();
  if (currentUser && (currentUser.email || currentUser.handle)) {
    fetchRemoteProfile({ email: currentUser.email, handle: currentUser.handle }).then((remote) => {
      if (!remote || !container.isConnected) return;
      if (remote.settings && typeof remote.settings === "object") {
        applyRemoteSettings(remote.settings);
      }
      const resolved = resolveAvatarUrl(remote.avatar || "");
      if (resolved && resolved !== remoteAvatarOverride) {
        remoteAvatarOverride = resolved;
      }
      render();
    });
  }
}