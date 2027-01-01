import { isNativeApp, logoutAccount, readStoredSession, getBackendUrl, getStoredAuthToken } from "./platform.js";
import {
  VEZLIVO_SAFETY_STANDARDS,
  renderSafetyStandardsHTML
} from "./safety-standard.js";

const OWNER_EMAIL = "greatgoodluckp@gmail.com";
const MAX_STRIKES = 5;
const RESTRICTED_VIDEOS_STORAGE_PREFIX = "vz_restricted_videos_v1:";
const DEFAULT_RESTRICTION_REASON =
  "This video is restricted because it violates our safety standards.";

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
let sessionModeration = null;
let sessionRestrictedVideos = [];
let sessionAppealedVideoIds = new Set();
let hasAuthoritativeBackendRestrictedList = false;

function isOwnerUser(user) {
  const email = String(
    user?.email ||
      readStoredSession?.()?.email ||
      window.vezlivoSession?.email ||
      ""
  )
    .trim()
    .toLowerCase();
  return Boolean(email && email === OWNER_EMAIL.toLowerCase());
}

function getActiveUidForStorage() {
  const stored = readStoredSession?.() || null;
  return String(
    sessionUser?.uid ||
      stored?.uid ||
      window.vezlivoSession?.uid ||
      "anonymous"
  ).trim();
}

function readPersistedRestrictedVideos(uid = "") {
  if (typeof localStorage === "undefined") return [];
  const key = `${RESTRICTED_VIDEOS_STORAGE_PREFIX}${uid || getActiveUidForStorage()}`;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => v && v.id) : [];
  } catch (_) {
    return [];
  }
}

function writePersistedRestrictedVideos(videos = [], uid = "") {
  if (typeof localStorage === "undefined") return;
  const key = `${RESTRICTED_VIDEOS_STORAGE_PREFIX}${uid || getActiveUidForStorage()}`;
  try {
    if (!videos.length) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, JSON.stringify(videos));
  } catch (_) {}
}

function getRestrictedVideoReason(video) {
  if (!video || typeof video !== "object") return "";
  return String(
    video.restrictedReason || video.moderationReason || video.reason || ""
  ).trim();
}

function normalizeRestrictedVideosList(videos = []) {
  const map = new Map();
  for (const v of Array.isArray(videos) ? videos : []) {
    if (!v || typeof v !== "object") continue;
    const id = String(v.id ?? v.videoId ?? v.video_id ?? "").trim();
    if (!id) continue;
    const status = String(v.status || v.moderationStatus || "").toLowerCase();
    const isRestricted =
      v.restricted === undefined
        ? true
        : Boolean(v.restricted) || status === "restricted" || status === "removed_by_mod";
    if (!isRestricted) {
      map.delete(id);
      continue;
    }
    const existing = map.get(id);
    const reason =
      getRestrictedVideoReason(v) ||
      (existing ? getRestrictedVideoReason(existing) : "") ||
      DEFAULT_RESTRICTION_REASON;
    const restrictedAt =
      v.restrictedAt ||
      v.restricted_at ||
      v.moderatedAt ||
      v.moderated_at ||
      existing?.restrictedAt ||
      "";
    map.set(id, {
      id,
      caption: v.caption || v.title || existing?.caption || "",
      title: v.title || v.caption || existing?.title || `Video ${id}`,
      reason,
      moderationReason: reason,
      restrictedReason: reason,
      status: "restricted",
      moderationStatus: "restricted",
      restrictedAt,
      restricted: true
    });
  }
  return Array.from(map.values());
}

export function setSettingsRestrictedVideos(videos = [], { authoritative = false } = {}) {
  const incoming = normalizeRestrictedVideosList(videos);
  const uid = getActiveUidForStorage();

  if (authoritative) {
    hasAuthoritativeBackendRestrictedList = true;
    sessionRestrictedVideos = incoming;
    writePersistedRestrictedVideos(incoming, uid);
    return;
  }

  const persisted = hasAuthoritativeBackendRestrictedList
    ? []
    : readPersistedRestrictedVideos(uid);

  const merged = normalizeRestrictedVideosList([...incoming, ...persisted]);
  sessionRestrictedVideos = merged;
  writePersistedRestrictedVideos(merged, uid);
}

export function clearRestrictedVideoById(videoId) {
  const cleanId = String(videoId || "").trim();
  if (!cleanId) return;
  sessionRestrictedVideos = sessionRestrictedVideos.filter((v) => String(v.id) !== cleanId);
  writePersistedRestrictedVideos(sessionRestrictedVideos, getActiveUidForStorage());
}

export function setSettingsSessionState({ user, settings, counts, moderation, restrictedVideos } = {}) {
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
  if (moderation && typeof moderation === "object") {
    sessionModeration = moderation;
    const modVideos = moderation.restrictedVideos ?? moderation.restricted_videos;
    if (Array.isArray(modVideos)) {
      setSettingsRestrictedVideos(modVideos, { authoritative: true });
    }
  }
  if (Array.isArray(restrictedVideos)) {
    setSettingsRestrictedVideos(restrictedVideos, { authoritative: true });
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

function sanitizeModerationCopy(text, fallback = "Safety Violation") {
  const raw = String(text ?? "").trim();
  if (!raw) return fallback;

  const cleaned = raw
    .replace(
      /\b(banned|restricted|suspended|warned|muted|removed|actioned|blocked)\s+by\s+(an?\s+)?(admin|administrator|owner|moderator|staff|mod)\b/gi,
      "$1"
    )
    .replace(
      /\b(admin|administrator|owner|moderator|staff|mod)\s+(banned|restricted|suspended|warned|muted|removed|did this)\b/gi,
      "Account restricted"
    )
    .replace(
      /\b(manual\s+)?(admin|owner|moderator|staff)\s+(moderation\s+)?(ban|restriction|action)\b/gi,
      "Account restriction"
    )
    .replace(/\s{2,}/g, " ")
    .trim();

  return cleaned || fallback;
}

function inferImageMimeFromKey(key = "", fallback = "image/jpeg") {
  const lower = String(key || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return fallback;
}

function getInitials(name) {
  const parts = String(name || "U").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "P";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}`.toUpperCase();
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
    return `<div style="width:${size}px;height:${size}px;border-radius:999px;background:#dbeafe;border:1px solid #bfdbfe;display:flex;align-items:center;justify-content:center;font-weight:700;color:#1d4ed8;flex-shrink:0;">${initials}</div>`;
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

function formatDateShort(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function daysSince(ts) {
  if (!ts) return 0;
  const d = new Date(ts).getTime();
  if (Number.isNaN(d)) return 0;
  return Math.max(0, Math.floor((Date.now() - d) / 86400000));
}

function resolveUserUid(user) {
  const stored = readStoredSession?.() || null;
  return String(
    user?.uid ||
      stored?.uid ||
      window.vezlivoSession?.uid ||
      ""
  ).trim();
}

function getAppealForStrike(record, appeals = []) {
  const recId = String(record?.id ?? record?.recordId ?? record?.record_id ?? "").trim();
  const recTargetType = String(record?.targetType ?? record?.target_type ?? "").trim().toLowerCase();
  const recTargetId = String(record?.targetId ?? record?.target_id ?? "").trim();

  if (!Array.isArray(appeals) || !appeals.length) return null;

  if (recId) {
    const byRecord = appeals.find((a) => {
      const aRecId = String(a?.recordId ?? a?.record_id ?? "").trim();
      return aRecId && aRecId === recId;
    });
    if (byRecord) return byRecord;
  }

  if (recTargetId) {
    return (
      appeals.find((a) => {
        const aTargetType = String(a?.targetType ?? a?.target_type ?? "").trim().toLowerCase();
        const aTargetId = String(a?.targetId ?? a?.target_id ?? "").trim();
        const aRecId = String(a?.recordId ?? a?.record_id ?? "").trim();
        return (
          !aRecId &&
          aTargetId === recTargetId &&
          (!recTargetType || !aTargetType || aTargetType === recTargetType)
        );
      }) || null
    );
  }

  return null;
}

function normalizeModerationRecord(raw, user) {
  const previewRaw = window.__vzPreviewStrikes;
  const previewStrikes =
    typeof previewRaw === "number" && Number.isFinite(previewRaw)
      ? Math.max(0, Math.min(MAX_STRIKES, Math.floor(previewRaw)))
      : null;

  const strikes =
    previewStrikes !== null
      ? previewStrikes
      : Math.max(0, Number(raw?.strikes ?? user?.strikes ?? 0));
  const maxStrikes = Math.max(1, Number(raw?.maxStrikes ?? raw?.max_strikes ?? MAX_STRIKES));
  const remainingBeforeBan = Math.max(0, maxStrikes - strikes);
  const mutedUntil = raw?.mutedUntil || raw?.muted_until || null;
  const mutedUntilMs = mutedUntil ? new Date(mutedUntil).getTime() : 0;
  const isMuted =
    typeof raw?.isMuted === "boolean"
      ? raw.isMuted
      : Boolean(mutedUntilMs && mutedUntilMs > Date.now());
  const banned = Boolean(raw?.banned || strikes >= maxStrikes);
  const records = Array.isArray(raw?.records) ? raw.records : [];
  const lastIssueAt =
    raw?.lastIssueAt ||
    raw?.last_issue_at ||
    records[0]?.createdAt ||
    records[0]?.created_at ||
    null;

  const appeals = Array.isArray(raw?.appeals) ? raw.appeals : [];
  sessionAppealedVideoIds = new Set();
  for (const ap of appeals) {
    const tType = String(ap?.targetType ?? ap?.target_type ?? "").toLowerCase();
    const tId = String(ap?.targetId ?? ap?.target_id ?? "").trim();
    const st = String(ap?.status || "pending").toLowerCase();
    if (tType === "video" && tId && (st === "pending" || st === "approved")) {
      sessionAppealedVideoIds.add(tId);
    }
  }

  return {
    strikes,
    maxStrikes,
    remainingBeforeBan,
    mutedUntil,
    isMuted,
    banned,
    banReason: raw?.banReason || raw?.ban_reason || "",
    daysSinceIssue: lastIssueAt ? daysSince(lastIssueAt) : 0,
    records,
    appeals
  };
}

function getSeverityPalette(strikes, banned) {
  if (banned || strikes >= 5) {
    return {
      bg: "#fef2f2",
      border: "#fecaca",
      iconBg: "#fee2e2",
      iconColor: "#dc2626",
      titleColor: "#b91c1c",
      bodyColor: "#7f1d1d",
      barColor: "#dc2626",
      badgeText: "Banned"
    };
  }
  if (strikes >= 3) {
    return {
      bg: "#fff7ed",
      border: "#fed7aa",
      iconBg: "#ffedd5",
      iconColor: "#ea580c",
      titleColor: "#c2410c",
      bodyColor: "#7c2d12",
      barColor: "#f97316",
      badgeText: "Suspended"
    };
  }
  if (strikes >= 1) {
    return {
      bg: "#fefce8",
      border: "#fde047",
      iconBg: "#fef9c3",
      iconColor: "#ca8a04",
      titleColor: "#a16207",
      bodyColor: "#713f12",
      barColor: "#eab308",
      badgeText: "Warning"
    };
  }
  return {
    bg: "#f0fdf4",
    border: "#bbf7d0",
    iconBg: "#dcfce7",
    iconColor: "#16a34a",
    titleColor: "#15803d",
    bodyColor: "#166534",
    barColor: "#16a34a",
    badgeText: "Good"
  };
}

function renderStrikeLadder(currentStrikes) {
  const levels = [
    { n: 1, label: "Warning", color: "#16a34a", soft: "#dcfce7" },
    { n: 2, label: "Warning", color: "#eab308", soft: "#fef9c3" },
    { n: 3, label: "Suspension", color: "#f97316", soft: "#ffedd5" },
    { n: 4, label: "Suspension", color: "#ea580c", soft: "#ffedd5" },
    { n: 5, label: "Account Banned", color: "#dc2626", soft: "#fee2e2" }
  ];

  const clamped = Math.max(0, Math.min(MAX_STRIKES, Number(currentStrikes) || 0));
  const fillPct = clamped <= 1 ? 0 : ((clamped - 1) / (MAX_STRIKES - 1)) * 100;

  return `
    <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:14px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <strong style="font-size:14px;color:#0f172a;">Strike Levels</strong>
        <a href="#reporting-moderation" data-jump-section="reporting-moderation" style="font-size:12px;color:#2563eb;text-decoration:none;font-weight:600;">Learn more</a>
      </div>
      <div style="position:relative;display:grid;grid-template-columns:repeat(5,1fr);gap:6px;text-align:center;">
        <div style="position:absolute;top:16px;left:10%;right:10%;height:4px;border-radius:999px;background:#e2e8f0;z-index:0;"></div>
        <div style="position:absolute;top:16px;left:10%;width:calc(${fillPct}% * 0.8);height:4px;border-radius:999px;background:linear-gradient(90deg,#16a34a 0%,#eab308 35%,#f97316 70%,#dc2626 100%);z-index:1;transition:width 240ms ease;"></div>
        ${levels
          .map((lv) => {
            const reached = clamped >= lv.n;
            const isCurrent = clamped === lv.n;
            return `
              <div style="position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;gap:6px;">
                <div style="width:32px;height:32px;border-radius:999px;background:${reached ? lv.color : lv.soft};border:2px solid ${lv.color};color:${reached ? "#ffffff" : lv.color};font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:${isCurrent ? `0 0 0 4px ${lv.soft}` : "none"};">${lv.n}</div>
                <div style="font-size:11px;font-weight:${reached ? "800" : "600"};color:${reached ? "#0f172a" : "#64748b"};line-height:1.2;">${lv.label}</div>
              </div>
            `;
          })
          .join("")}
      </div>
      <div style="margin-top:14px;padding-top:10px;border-top:1px solid #f1f5f9;font-size:12px;color:#64748b;">
        Video restrictions do not count as strikes. After ${MAX_STRIKES} account strikes, your account faces permanent suspension unless an appeal succeeds.
      </div>
    </div>
  `;
}

function renderSafetyStandardsCenter(mod, user, appealState) {
  const isClean = mod.strikes === 0 && !mod.isMuted && !mod.banned;
  const pct = Math.min(100, Math.round((mod.strikes / mod.maxStrikes) * 100));
  const palette = getSeverityPalette(mod.strikes, mod.banned);

  const restrictedVideos = normalizeRestrictedVideosList(
    hasAuthoritativeBackendRestrictedList || sessionRestrictedVideos.length
      ? sessionRestrictedVideos
      : readPersistedRestrictedVideos(resolveUserUid(user))
  );

  const standingCard = isClean
    ? `
      <div style="background:${palette.bg};border:1px solid ${palette.border};border-radius:16px;padding:16px;">
        <div style="display:flex;gap:12px;align-items:flex-start;">
          <div style="width:44px;height:44px;border-radius:999px;background:${palette.iconBg};color:${palette.iconColor};display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">🛡</div>
          <div>
            <div style="font-size:16px;font-weight:800;color:${palette.titleColor};">Your account is in good standing</div>
            <div style="font-size:13px;color:${palette.bodyColor};margin-top:3px;">You have no strikes on your account. Video restrictions are handled separately and do not add strikes.</div>
          </div>
        </div>
        <div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#ffffff;border:1px solid ${palette.border};font-size:12px;color:${palette.bodyColor};">
          ✓ Keep it up! Continue to follow the rules.
        </div>
      </div>
    `
    : `
      <div style="background:${palette.bg};border:1px solid ${palette.border};border-radius:16px;padding:16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
          <div style="display:flex;gap:12px;align-items:flex-start;">
            <div style="width:44px;height:44px;border-radius:999px;background:${palette.iconBg};color:${palette.iconColor};display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">!</div>
            <div>
              <div style="font-size:16px;font-weight:800;color:${palette.titleColor};">${mod.banned ? "Account Suspended / Banned" : mod.strikes >= 3 ? "Account Suspended" : "Account Warning"}</div>
              <div style="font-size:13px;color:${palette.bodyColor};margin-top:3px;">
                You have ${mod.strikes} of ${mod.maxStrikes} strikes on your account.
                ${mod.isMuted && mod.mutedUntil ? `Muted until ${escapeHtml(formatDateShort(mod.mutedUntil))}.` : ""}
              </div>
            </div>
          </div>
          <button type="button" data-open-appeal-box="1" style="border:none;background:${palette.iconBg};color:${palette.titleColor};font-weight:700;font-size:12px;padding:6px 10px;border-radius:8px;cursor:pointer;flex-shrink:0;">Appeal</button>
        </div>
        <div style="margin-top:12px;display:flex;justify-content:space-between;font-size:12px;font-weight:700;color:#475569;">
          <span>${mod.strikes} of ${mod.maxStrikes} strikes</span>
          <span>${mod.remainingBeforeBan} strikes remaining before ban</span>
        </div>
        <div style="margin-top:6px;height:8px;border-radius:999px;background:#e2e8f0;overflow:hidden;">
          <div style="width:${pct}%;height:100%;background:${palette.barColor};"></div>
        </div>
      </div>
    `;

  const recordRows = mod.records.length
    ? mod.records
        .map((rec, idx) => {
          const status = String(rec.status || "active").toLowerCase();
          const badgeBg = status === "expired" ? "#f1f5f9" : "#fef2f2";
          const badgeColor = status === "expired" ? "#475569" : "#dc2626";
          const cleanReason = sanitizeModerationCopy(rec.reason, "Safety Violation");
          const commentText = rec.commentText || rec.comment_text || "";
          const createdAt = rec.createdAt || rec.created_at;
          const expiresAt = rec.expiresAt || rec.expires_at;
          const rawRecId = String(rec.id ?? rec.recordId ?? rec.record_id ?? "").trim();
          const recTargetType = String(rec.targetType ?? rec.target_type ?? "account");
          const recTargetId = String(rec.targetId ?? rec.target_id ?? "").trim();

          const matchedAppeal = getAppealForStrike(rec, mod.appeals);
          const appealStatus = String(matchedAppeal?.status || "").toLowerCase();

          let appealActionHtml = "";
          if (appealStatus === "pending") {
            appealActionHtml = `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;background:#fef3c7;color:#92400e;border:1px solid #fde68a;">In Progress</span>`;
          } else if (appealStatus === "approved") {
            appealActionHtml = `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;background:#dcfce7;color:#166534;border:1px solid #86efac;">Approved</span>`;
          } else if (appealStatus === "rejected") {
            appealActionHtml = `<span style="padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;">Rejected</span>`;
          } else if (status !== "expired") {
            appealActionHtml = `
              <button
                type="button"
                data-appeal-strike="${escapeHtml(rawRecId)}"
                data-target-type="${escapeHtml(recTargetType)}"
                data-target-id="${escapeHtml(recTargetId)}"
                data-strike-reason="${escapeHtml(cleanReason)}"
                style="padding:4px 12px;border-radius:999px;border:1px solid #cbd5e1;background:#ffffff;color:#0f172a;font-size:11px;font-weight:700;cursor:pointer;"
              >
                Appeal
              </button>
            `;
          }

          return `
            <div style="padding:12px 0;border-bottom:1px solid #f1f5f9;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong style="font-size:14px;color:#0f172a;">${escapeHtml(cleanReason)}</strong>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                  <span style="font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;background:${badgeBg};color:${badgeColor};">${escapeHtml(rec.status || "Active")}</span>
                </div>
              </div>
              ${commentText ? `<div style="margin-top:6px;padding:8px 10px;border-radius:8px;background:#f8fafc;color:#334155;font-size:12px;">Reported comment: "${escapeHtml(commentText)}"</div>` : ""}
              <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;color:#64748b;">
                <div>
                  <span>${escapeHtml(formatDateShort(createdAt))}</span>
                  <span style="margin-left:8px;">${expiresAt ? `Clears ${escapeHtml(formatDateShort(expiresAt))}` : "Permanent record unless appealed"}</span>
                </div>
                ${appealActionHtml}
              </div>
            </div>
          `;
        })
        .join("")
    : `<div style="font-size:13px;color:#64748b;padding:8px 0;">No strike records on file.</div>`;

  const restrictedCardsHtml = restrictedVideos.length
    ? `
      <div style="background:#ffffff;border:1px solid #fecaca;border-radius:16px;padding:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong style="font-size:14px;color:#991b1b;">Restricted Videos</strong>
          <span style="font-size:12px;color:#b91c1c;font-weight:700;">${restrictedVideos.length}</span>
        </div>
        <div style="font-size:11px;color:#64748b;margin-bottom:6px;">Video restriction warning — does not count as an account strike.</div>
        ${restrictedVideos
          .map((vid) => {
            const id = String(vid.id || "");
            const title = vid.caption || vid.title || `Video ${id}`;
            const reason = sanitizeModerationCopy(
              getRestrictedVideoReason(vid) || DEFAULT_RESTRICTION_REASON,
              DEFAULT_RESTRICTION_REASON
            );
            const dateLabel = vid.restrictedAt ? ` • ${formatDateShort(vid.restrictedAt)}` : "";
            const pending = sessionAppealedVideoIds.has(id);
            return `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1px solid #fee2e2;">
                <div style="min-width:0;">
                  <div style="font-size:13px;font-weight:700;color:#0f172a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Video ${escapeHtml(id)}</div>
                  <div style="font-size:11px;color:#991b1b;font-weight:600;margin-top:2px;">Reason: ${escapeHtml(reason)}</div>
                  <div style="font-size:11px;color:#64748b;">ID: ${escapeHtml(id)}${dateLabel}${title && title !== `Video ${id}` ? ` • ${escapeHtml(title)}` : ""}</div>
                </div>
                <button
                  type="button"
                  data-appeal-video-id="${escapeHtml(id)}"
                  data-appeal-video-title="${escapeHtml(title)}"
                  style="border:none;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;flex-shrink:0;background:${pending ? "#fef9c3" : "#991b1b"};color:${pending ? "#a16207" : "#ffffff"};"
                >${pending ? "In Progress" : "Appeal video"}</button>
              </div>
            `;
          })
          .join("")}
      </div>
    `
    : "";

  const appealHistoryHtml = mod.appeals.length
    ? `
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:14px;">
        <strong style="font-size:14px;color:#0f172a;display:block;margin-bottom:6px;">Appeal History</strong>
        ${mod.appeals
          .map((ap) => {
            const st = String(ap.status || "pending").toLowerCase();
            const bg = st === "approved" ? "#dcfce7" : st === "rejected" ? "#fee2e2" : "#fef9c3";
            const fg = st === "approved" ? "#15803d" : st === "rejected" ? "#b91c1c" : "#a16207";
            const tType = String(ap.targetType ?? ap.target_type ?? "").toLowerCase();
            const tId = String(ap.targetId ?? ap.target_id ?? "").trim();
            const targetTag = tType === "video" && tId ? ` [Video ${escapeHtml(tId)}]` : "";
            const badgeText = st === "pending" ? "In Progress" : ap.status || "pending";
            const noteText = sanitizeModerationCopy(ap.adminNote || ap.admin_note || "", "");
            return `
              <div style="padding:10px 0;border-bottom:1px solid #f1f5f9;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span style="font-size:13px;font-weight:700;color:#0f172a;">${escapeHtml(ap.reason || "Appeal")}${targetTag}</span>
                  <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:${bg};color:${fg};flex-shrink:0;">${escapeHtml(badgeText)}</span>
                </div>
                ${noteText ? `<div style="font-size:12px;color:#475569;margin-top:4px;">Note: ${escapeHtml(noteText)}</div>` : ""}
                <div style="font-size:11px;color:#64748b;margin-top:4px;">${escapeHtml(formatDateShort(ap.createdAt || ap.created_at))}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    `
    : "";

  const appealFormHtml = appealState.open
    ? `
      <form id="vz-appeal-form" style="order:-1;margin-top:0;background:#ffffff;border:1.5px solid #94a3b8;border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px;box-shadow:0 8px 24px rgba(15,23,42,0.08);">
        <div style="font-size:14px;font-weight:800;color:#0f172a;">${
          appealState.targetType === "video" && appealState.targetId
            ? `Appeal Restricted Video (${escapeHtml(appealState.targetId)})`
            : appealState.recordId
              ? `Appeal Strike (${escapeHtml(appealState.targetLabel || appealState.recordId)})`
              : "Submit an Appeal"
        }</div>
        <div style="font-size:12px;color:#475569;">Explain why the video restriction or account action was a mistake.</div>
        <textarea id="vz-appeal-reason" rows="4" required placeholder="Explain what happened or attach context..." style="width:100%;border:1px solid #cbd5e1;border-radius:12px;padding:12px;font-size:14px;line-height:1.45;color:#0f172a;background:#ffffff;box-sizing:border-box;outline:none;"></textarea>
        <div style="border:1px solid #cbd5e1;border-radius:12px;padding:10px 12px;background:#f8fafc;color:#0f172a;">
          <label style="font-size:12px;font-weight:600;color:#334155;display:block;">
            Screenshot / Evidence (optional)
            <input id="vz-appeal-image" type="file" accept="image/*" style="display:block;width:100%;margin-top:6px;padding:8px;border-radius:10px;border:1px solid #cbd5e1;background:#ffffff;font-size:12px;color:#0f172a;box-sizing:border-box;" />
          </label>
          <div id="vz-appeal-preview-wrap" style="display:none;margin-top:10px;">
            <div style="position:relative;border:1.5px dashed #3b82f6;border-radius:12px;padding:8px;background:#ffffff;">
              <span style="position:absolute;top:-5px;left:-5px;width:11px;height:11px;border-radius:999px;background:#2563eb;border:2px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.2);"></span>
              <span style="position:absolute;top:-5px;right:-5px;width:11px;height:11px;border-radius:999px;background:#2563eb;border:2px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.2);"></span>
              <span style="position:absolute;bottom:-5px;left:-5px;width:11px;height:11px;border-radius:999px;background:#2563eb;border:2px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.2);"></span>
              <span style="position:absolute;bottom:-5px;right:-5px;width:11px;height:11px;border-radius:999px;background:#2563eb;border:2px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.2);"></span>
              <img id="vz-appeal-preview-img" alt="Selected evidence preview" style="display:block;width:100%;max-height:220px;object-fit:contain;border-radius:8px;background:#f1f5f9;" />
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;">
              <span id="vz-appeal-preview-name" style="font-size:11px;color:#475569;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
              <button type="button" id="vz-appeal-clear-img" style="border:1px solid #cbd5e1;background:#ffffff;color:#b91c1c;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;">Remove</button>
            </div>
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" id="vz-appeal-cancel" style="border:1px solid #cbd5e1;background:#ffffff;color:#334155;border-radius:10px;padding:8px 14px;font-weight:600;cursor:pointer;">Cancel</button>
          <button type="submit" id="vz-appeal-submit" style="border:none;background:#0f172a;color:#ffffff;border-radius:10px;padding:8px 16px;font-weight:700;cursor:pointer;">Send Appeal</button>
        </div>
        ${appealState.message ? `<div style="font-size:12px;color:#15803d;font-weight:600;">${escapeHtml(appealState.message)}</div>` : ""}
      </form>
    `
    : "";

  return `
    <div style="background:#ffffff;color:#0f172a;">
      <div style="padding:10px 14px 12px;border-bottom:1px solid #f1f5f9;">
        <input
          id="vz-safety-search"
          type="search"
          placeholder="Search rules (strikes, appeals, spam...)"
          style="width:100%;height:42px;border-radius:12px;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;padding:0 12px;font-size:14px;box-sizing:border-box;"
        />
      </div>

      <div style="padding:14px;display:flex;flex-direction:column;gap:14px;">
        ${appealFormHtml}

        ${standingCard}

        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
          <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:12px;">
            <div style="font-size:18px;font-weight:800;color:#0f172a;">${mod.strikes}</div>
            <div style="font-size:11px;color:#64748b;">Strikes Total</div>
          </div>
          <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:12px;">
            <div style="font-size:18px;font-weight:800;color:#0f172a;">${mod.daysSinceIssue}</div>
            <div style="font-size:11px;color:#64748b;">Days Since Issue</div>
          </div>
          <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:12px;">
            <div style="font-size:14px;font-weight:800;color:${palette.titleColor};">${palette.badgeText}</div>
            <div style="font-size:11px;color:#64748b;">Account Status</div>
          </div>
        </div>

        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:14px;color:#0f172a;">Strike Record</strong>
            <span style="font-size:12px;color:#64748b;">${mod.remainingBeforeBan} left before ban</span>
          </div>
          ${recordRows}
        </div>

        ${restrictedCardsHtml}

        ${renderStrikeLadder(mod.strikes)}

        ${appealHistoryHtml}

        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
          <button type="button" data-jump-section="posting-content" style="width:100%;display:flex;justify-content:space-between;align-items:center;padding:14px;background:#fff;border:none;border-bottom:1px solid #f1f5f9;text-align:left;cursor:pointer;">
            <div>
              <div style="font-size:14px;font-weight:700;color:#0f172a;">Safety Standards Rules</div>
              <div style="font-size:12px;color:#64748b;">Read all 14 sections below</div>
            </div>
            <span style="color:#94a3b8;">›</span>
          </button>
          <button type="button" data-open-appeal-box="1" style="width:100%;display:flex;justify-content:space-between;align-items:center;padding:14px;background:#fff;border:none;border-bottom:1px solid #f1f5f9;text-align:left;cursor:pointer;">
            <div>
              <div style="font-size:14px;font-weight:700;color:#0f172a;">Appeals</div>
              <div style="font-size:12px;color:#64748b;">Request a review with optional image proof</div>
            </div>
            <span style="color:#94a3b8;">›</span>
          </button>
          <button type="button" data-jump-section="reporting-moderation" style="width:100%;display:flex;justify-content:space-between;align-items:center;padding:14px;background:#fff;border:none;text-align:left;cursor:pointer;">
            <div>
              <div style="font-size:14px;font-weight:700;color:#0f172a;">Report a Violation</div>
              <div style="font-size:12px;color:#64748b;">How reporting and manual review work</div>
            </div>
            <span style="color:#94a3b8;">›</span>
          </button>
        </div>

        <div id="vz-safety-doc" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:16px;font-size:14px;line-height:1.6;color:#0f172a;">
          ${renderSafetyStandardsHTML(VEZLIVO_SAFETY_STANDARDS)}
        </div>
      </div>
    </div>
  `;
}

export function mountSettings(container, options = {}) {
  if (!container) return;

  if (typeof container.__vzSettingsCleanup === "function") {
    container.__vzSettingsCleanup();
    container.__vzSettingsCleanup = null;
  }

  const { onAuthChange, onBack } = options;
  const stored = readStoredSession?.() || null;
  if (options.user !== undefined) sessionUser = options.user;
  else if (!sessionUser && stored) sessionUser = stored;

  if (options.counts) sessionCounts = { ...sessionCounts, ...countsOr(options.counts) };
  if (Array.isArray(options.restrictedVideos)) {
    setSettingsRestrictedVideos(options.restrictedVideos, { authoritative: true });
  } else if (!sessionRestrictedVideos.length && !hasAuthoritativeBackendRestrictedList) {
    sessionRestrictedVideos = readPersistedRestrictedVideos(resolveUserUid(sessionUser));
  }

  let activeSubView = null;
  let statusMessage = "";
  let appealState = { open: false, message: "", targetType: "account", targetId: "", targetLabel: "", recordId: "" };
  let appealPreviewUrl = "";
  let moderationFetchedForUid = "";

  let adminTab = "appeals";
  let adminLoading = false;
  let adminError = "";
  let adminStatus = "";
  let adminAppeals = [];
  let adminReports = [];
  const adminEvidenceBlobUrls = new Map();
  const adminEvidenceState = new Map();
  let adminLightboxUrl = "";

  const clearAdminEvidenceBlobs = () => {
    for (const url of adminEvidenceBlobUrls.values()) {
      if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
    }
    adminEvidenceBlobUrls.clear();
    adminEvidenceState.clear();
    adminLightboxUrl = "";
  };

  const setBottomNavHiddenForKeyboard = (hidden) => {
    const selectors = [
      "#vz-bottom-nav",
      ".vz-bottom-nav",
      ".bottom-nav",
      "nav[data-bottom-nav]",
      "[data-role='bottom-nav']"
    ];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => {
        const node = /** @type {HTMLElement} */ (el);
        if (hidden) {
          if (!node.dataset.vzPrevDisplay) node.dataset.vzPrevDisplay = node.style.display || "";
          node.style.display = "none";
        } else if ("vzPrevDisplay" in node.dataset) {
          node.style.display = node.dataset.vzPrevDisplay;
          delete node.dataset.vzPrevDisplay;
        }
      });
    }
    window.dispatchEvent(
      new CustomEvent("vezlivo:keyboard-visibility", { detail: { open: Boolean(hidden) } })
    );
  };

  const resetAppealPreview = (fileEl = null) => {
    if (appealPreviewUrl && appealPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(appealPreviewUrl);
    }
    appealPreviewUrl = "";
    if (fileEl) fileEl.value = "";
    const wrap = /** @type {HTMLElement | null} */ (container.querySelector("#vz-appeal-preview-wrap"));
    const img = /** @type {HTMLImageElement | null} */ (container.querySelector("#vz-appeal-preview-img"));
    const nameEl = /** @type {HTMLElement | null} */ (container.querySelector("#vz-appeal-preview-name"));
    if (img) img.removeAttribute("src");
    if (nameEl) nameEl.textContent = "";
    if (wrap) wrap.style.display = "none";
  };

  const syncViewportKeyboardGuard = () => {
    const form = container.querySelector("#vz-appeal-form");
    const hasFormFocus = Boolean(form && form.contains(document.activeElement));
    const vv = window.visualViewport;
    const viewportShrunk = Boolean(vv && window.innerHeight - vv.height > 120);
    setBottomNavHiddenForKeyboard(hasFormFocus || viewportShrunk);
  };

  const fetchMyModeration = async (user, force = false) => {
    const uid = resolveUserUid(user);
    const token = String(getStoredAuthToken?.() || user?.token || "").trim();
    const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
    if (!uid || !token || !base) return;
    if (!force && moderationFetchedForUid === uid) return;
    moderationFetchedForUid = uid;
    try {
      const res = await fetch(`${base}/me/moderation`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        moderationFetchedForUid = "";
        return;
      }
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        sessionModeration = data;
        const modVideos = data.restrictedVideos ?? data.restricted_videos;
        if (Array.isArray(modVideos)) {
          setSettingsRestrictedVideos(modVideos, { authoritative: true });
        }
        if (activeSubView === "safety" && container.isConnected) render();
      }
    } catch (_) {
      moderationFetchedForUid = "";
    }
  };

  const updateAdminEvidenceDom = (id, state, blobUrl = "") => {
    const img = /** @type {HTMLImageElement | null} */ (
      container.querySelector(`[data-admin-evidence-img="${CSS.escape(id)}"]`)
    );
    const statusEl = /** @type {HTMLElement | null} */ (
      container.querySelector(`[data-admin-evidence-status="${CSS.escape(id)}"]`)
    );
    const retryBtn = /** @type {HTMLElement | null} */ (
      container.querySelector(`[data-admin-retry-evidence="${CSS.escape(id)}"]`)
    );

    if (state.status === "loading") {
      if (img) {
        img.removeAttribute("src");
        img.style.display = "none";
      }
      if (statusEl) {
        statusEl.textContent = "Loading screenshot...";
        statusEl.style.color = "#b8b0cc";
      }
      if (retryBtn) retryBtn.style.display = "none";
    } else if (state.status === "ready" && blobUrl) {
      if (img) {
        img.src = blobUrl;
        img.style.display = "block";
      }
      if (statusEl) {
        statusEl.textContent = state.key ? `Evidence: ${state.key}` : "Evidence loaded";
        statusEl.style.color = "#c4b5fd";
      }
      if (retryBtn) retryBtn.style.display = "none";
    } else {
      if (img) {
        img.removeAttribute("src");
        img.style.display = "none";
      }
      if (statusEl) {
        statusEl.textContent = state.error || "Could not load screenshot.";
        statusEl.style.color = "#fda4af";
      }
      if (retryBtn) retryBtn.style.display = "inline-flex";
    }
  };

  const loadAdminEvidenceImage = async (appealId, user, { force = false, evidenceKey = "" } = {}) => {
    const id = String(appealId || "").trim();
    if (!id) return;
    if (!force && adminEvidenceBlobUrls.has(id)) return;

    const existingUrl = adminEvidenceBlobUrls.get(id);
    if (force && existingUrl && existingUrl.startsWith("blob:")) {
      URL.revokeObjectURL(existingUrl);
      adminEvidenceBlobUrls.delete(id);
    }

    const token = String(getStoredAuthToken?.() || user?.token || "").trim();
    const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
    if (!token || !base) {
      const errState = { status: "error", error: "Missing auth token or backend URL.", key: evidenceKey };
      adminEvidenceState.set(id, errState);
      updateAdminEvidenceDom(id, errState);
      return;
    }

    const loadingState = { status: "loading", error: "", key: evidenceKey };
    adminEvidenceState.set(id, loadingState);
    updateAdminEvidenceDom(id, loadingState);

    try {
      const res = await fetch(`${base}/admin/appeals/${encodeURIComponent(id)}/evidence`, {
        headers: { Authorization: `Bearer ${token}` }
      });

      const contentType = String(res.headers.get("content-type") || "").toLowerCase();
      if (!res.ok) {
        let msg = `Proof error (${res.status})`;
        if (contentType.includes("application/json")) {
          const errJson = await res.json().catch(() => null);
          if (errJson?.error || errJson?.message) msg = `${errJson.error || errJson.message} (${res.status})`;
        } else {
          const txt = await res.text().catch(() => "");
          if (txt) msg = `${txt.slice(0, 100)} (${res.status})`;
        }
        const errState = { status: "error", error: msg, key: evidenceKey };
        adminEvidenceState.set(id, errState);
        updateAdminEvidenceDom(id, errState);
        return;
      }

      if (contentType.includes("application/json") || contentType.includes("text/html")) {
        const txt = await res.text().catch(() => "");
        let msg = "Backend returned non-image response.";
        try {
          const parsed = JSON.parse(txt);
          msg = parsed?.error || parsed?.message || msg;
        } catch (_) {
          if (txt.trim()) msg = txt.trim().slice(0, 120);
        }
        const errState = { status: "error", error: msg, key: evidenceKey };
        adminEvidenceState.set(id, errState);
        updateAdminEvidenceDom(id, errState);
        return;
      }

      const rawBlob = await res.blob();
      if (!rawBlob || rawBlob.size === 0) {
        const errState = { status: "error", error: "Proof file is empty (0 bytes).", key: evidenceKey };
        adminEvidenceState.set(id, errState);
        updateAdminEvidenceDom(id, errState);
        return;
      }

      const mime =
        rawBlob.type && rawBlob.type !== "application/octet-stream"
          ? rawBlob.type
          : inferImageMimeFromKey(evidenceKey, "image/jpeg");
      const blob = mime === rawBlob.type ? rawBlob : new Blob([rawBlob], { type: mime });
      const blobUrl = URL.createObjectURL(blob);

      adminEvidenceBlobUrls.set(id, blobUrl);
      const readyState = { status: "ready", error: "", key: evidenceKey };
      adminEvidenceState.set(id, readyState);
      updateAdminEvidenceDom(id, readyState, blobUrl);
    } catch (err) {
      const msg = err?.message || "Network error loading evidence.";
      const errState = { status: "error", error: msg, key: evidenceKey };
      adminEvidenceState.set(id, errState);
      updateAdminEvidenceDom(id, errState);
    }
  };

  const fetchAdminQueue = async (user) => {
    if (!isOwnerUser(user)) {
      adminError = "Admin access is restricted to the owner account.";
      render();
      return;
    }
    const token = String(getStoredAuthToken?.() || user?.token || "").trim();
    const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
    if (!token || !base) {
      adminError = "Missing backend URL or auth token.";
      render();
      return;
    }

    adminLoading = true;
    adminError = "";
    render();

    try {
      const res = await fetch(`${base}/admin/moderation-queue`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        adminError = data?.error || `Failed to load queue (${res.status}).`;
        adminLoading = false;
        render();
        return;
      }
      adminAppeals = Array.isArray(data.appeals) ? data.appeals : [];
      adminReports = Array.isArray(data.reports) ? data.reports : [];
      adminLoading = false;
      render();

      for (const ap of adminAppeals) {
        const key = String(ap.evidenceKey ?? ap.evidence_key ?? "").trim();
        if (key && ap.id) {
          void loadAdminEvidenceImage(ap.id, user, { evidenceKey: key });
        }
      }
    } catch (_) {
      adminError = "Network error loading moderation queue.";
      adminLoading = false;
      render();
    }
  };

  const submitAppealDecision = async (appealId, decision, user) => {
    const token = String(getStoredAuthToken?.() || user?.token || "").trim();
    const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
    if (!token || !base || !appealId) return;

    const noteInput = /** @type {HTMLInputElement | null} */ (
      container.querySelector(`[data-appeal-note="${CSS.escape(appealId)}"]`)
    );
    const note = String(noteInput?.value || "").trim();
    const appealRecord = adminAppeals.find((a) => String(a.id) === String(appealId));

    adminStatus = "";
    adminError = "";
    try {
      const res = await fetch(`${base}/admin/appeals/${encodeURIComponent(appealId)}/decision`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ decision, note })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        adminError = data?.error || `Decision failed (${res.status}).`;
        render();
        return;
      }

      const targetType = String(appealRecord?.targetType ?? appealRecord?.target_type ?? "").toLowerCase();
      const targetId = String(appealRecord?.targetId ?? appealRecord?.target_id ?? "").trim();
      if (decision === "approved" && targetType === "video" && targetId) {
        clearRestrictedVideoById(targetId);
        window.dispatchEvent(
          new CustomEvent("vezlivo:content-deleted", {
            detail: { kind: "video", id: targetId, mode: "restored", restricted: false }
          })
        );
      }

      adminStatus = `Appeal ${decision}.`;
      await fetchAdminQueue(user);
    } catch (_) {
      adminError = "Network error submitting appeal decision.";
      render();
    }
  };

  const submitReportDecision = async (reportId, action, user) => {
    const token = String(getStoredAuthToken?.() || user?.token || "").trim();
    const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
    if (!token || !base || !reportId) return;

    const noteInput = /** @type {HTMLInputElement | null} */ (
      container.querySelector(`[data-report-note="${CSS.escape(reportId)}"]`)
    );
    const note = String(noteInput?.value || "").trim();

    adminStatus = "";
    adminError = "";
    try {
      const res = await fetch(`${base}/admin/reports/${encodeURIComponent(reportId)}/decision`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ action, note })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        adminError = data?.error || `Report action failed (${res.status}).`;
        render();
        return;
      }
      adminStatus = `Report updated (${action}).`;
      await fetchAdminQueue(user);
    } catch (_) {
      adminError = "Network error submitting report decision.";
      render();
    }
  };

  const renderAdminConsole = (user) => {
    if (!isOwnerUser(user)) {
      return `
        <section style="min-height:100dvh;background:#050409;color:#fff;padding:16px;font-family:system-ui,-apple-system,sans-serif;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
            <button id="vz-admin-back" type="button" style="background:none;border:none;color:#fff;font-size:24px;cursor:pointer;">‹</button>
            <h2 style="margin:0;font-size:18px;font-weight:800;">Admin Console</h2>
            <span style="width:28px;"></span>
          </div>
          <div style="padding:16px;border-radius:14px;background:#1b1018;border:1px solid rgba(251,113,133,0.35);color:#fda4af;">
            Access denied. This screen is only available to the owner account.
          </div>
        </section>
      `;
    }

    const appealsHtml = adminAppeals.length
      ? adminAppeals
          .map((ap) => {
            const id = String(ap.id || "");
            const status = String(ap.status || "pending").toLowerCase();
            const evidenceKey = String(ap.evidenceKey ?? ap.evidence_key ?? "").trim();
            const blobUrl = adminEvidenceBlobUrls.get(id) || "";
            const evState = adminEvidenceState.get(id) || {
              status: evidenceKey ? "loading" : "none",
              error: "",
              key: evidenceKey
            };
            const targetType = ap.targetType ?? ap.target_type ?? "account";
            const targetId = ap.targetId ?? ap.target_id ?? "";
            return `
              <div style="background:#0d0b14;border:1px solid rgba(255,255,255,0.1);border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong style="font-size:14px;color:#fff;">${escapeHtml(targetType)}${targetId ? ` • ${escapeHtml(targetId)}` : ""}</strong>
                  <span style="font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;background:rgba(168,85,247,0.2);color:#e9d5ff;">${escapeHtml(status)}</span>
                </div>
                <div style="font-size:12px;color:#9e95b8;">User: ${escapeHtml(ap.uid || "—")} • ${escapeHtml(formatDateShort(ap.createdAt ?? ap.created_at))}</div>
                <div style="font-size:13px;color:#f5f3ff;background:rgba(255,255,255,0.04);padding:10px;border-radius:10px;">${escapeHtml(ap.reason || "")}</div>
                ${
                  evidenceKey
                    ? `
                      <div style="background:#120f1c;border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:10px;">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                          <div data-admin-evidence-status="${escapeHtml(id)}" style="font-size:11px;color:${evState.status === "error" ? "#fda4af" : "#c4b5fd"};word-break:break-all;">
                            ${escapeHtml(
                              evState.status === "error"
                                ? evState.error
                                : evState.status === "ready"
                                  ? `Evidence: ${evidenceKey}`
                                  : "Loading screenshot..."
                            )}
                          </div>
                          <button
                            type="button"
                            data-admin-retry-evidence="${escapeHtml(id)}"
                            data-evidence-key="${escapeHtml(evidenceKey)}"
                            style="display:${evState.status === "error" ? "inline-flex" : "none"};border:1px solid rgba(168,85,247,0.5);background:rgba(124,58,237,0.25);color:#e9d5ff;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;"
                          >Retry</button>
                        </div>
                        <img
                          data-admin-evidence-img="${escapeHtml(id)}"
                          data-admin-open-lightbox="${escapeHtml(id)}"
                          ${blobUrl ? `src="${escapeHtml(blobUrl)}"` : ""}
                          alt="Appeal evidence"
                          style="display:${blobUrl ? "block" : "none"};width:100%;max-height:240px;object-fit:contain;border-radius:10px;background:#161322;border:1px solid rgba(255,255,255,0.12);cursor:zoom-in;"
                        />
                      </div>
                    `
                    : `<div style="font-size:11px;color:#7c7296;">No screenshot attached.</div>`
                }
                <input
                  type="text"
                  data-appeal-note="${escapeHtml(id)}"
                  placeholder="Optional admin note..."
                  value="${escapeHtml(ap.adminNote ?? ap.admin_note ?? "")}"
                  style="height:38px;border-radius:10px;border:1px solid rgba(255,255,255,0.14);background:#151220;color:#fff;padding:0 10px;font-size:13px;"
                />
                <div style="display:flex;gap:8px;justify-content:flex-end;">
                  <button type="button" data-appeal-decision="${escapeHtml(id)}" data-decision="rejected"
                    style="border:1px solid rgba(251,113,133,0.4);background:rgba(251,113,133,0.14);color:#fda4af;border-radius:10px;padding:8px 14px;font-weight:700;cursor:pointer;">Reject</button>
                  <button type="button" data-appeal-decision="${escapeHtml(id)}" data-decision="approved"
                    style="border:none;background:#16a34a;color:#fff;border-radius:10px;padding:8px 14px;font-weight:700;cursor:pointer;">Approve</button>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div style="color:#9e95b8;font-size:13px;padding:12px 0;">No appeals in queue.</div>`;

    const reportsHtml = adminReports.length
      ? adminReports
          .map((rep) => {
            const id = String(rep.id || "");
            const status = String(rep.status || "pending").toLowerCase();
            const targetType = rep.targetType ?? rep.target_type ?? "account";
            const targetId = rep.targetId ?? rep.target_id ?? "";
            const reporterUid = rep.reporterUid ?? rep.reporter_uid ?? "";
            return `
              <div style="background:#0d0b14;border:1px solid rgba(255,255,255,0.1);border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong style="font-size:14px;color:#fff;">Reported ${escapeHtml(targetType)}: ${escapeHtml(targetId)}</strong>
                  <span style="font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;background:rgba(250,204,21,0.16);color:#fde047;">${escapeHtml(status)}</span>
                </div>
                <div style="font-size:12px;color:#9e95b8;">Reporter: ${escapeHtml(reporterUid || "—")} • ${escapeHtml(formatDateShort(rep.createdAt ?? rep.created_at))}</div>
                <div style="font-size:13px;color:#f5f3ff;background:rgba(255,255,255,0.04);padding:10px;border-radius:10px;">${escapeHtml(rep.reason || "")}</div>
                <input
                  type="text"
                  data-report-note="${escapeHtml(id)}"
                  placeholder="Optional admin note..."
                  style="height:38px;border-radius:10px;border:1px solid rgba(255,255,255,0.14);background:#151220;color:#fff;padding:0 10px;font-size:13px;"
                />
                <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
                  <button type="button" data-report-decision="${escapeHtml(id)}" data-action="dismiss"
                    style="border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.08);color:#fff;border-radius:10px;padding:8px 12px;font-weight:700;cursor:pointer;">Dismiss</button>
                  <button type="button" data-report-decision="${escapeHtml(id)}" data-action="warn"
                    style="border:none;background:#ca8a04;color:#fff;border-radius:10px;padding:8px 12px;font-weight:700;cursor:pointer;">Warn</button>
                  <button type="button" data-report-decision="${escapeHtml(id)}" data-action="strike"
                    style="border:none;background:#dc2626;color:#fff;border-radius:10px;padding:8px 12px;font-weight:700;cursor:pointer;">Strike</button>
                </div>
              </div>
            `;
          })
          .join("")
      : `<div style="color:#9e95b8;font-size:13px;padding:12px 0;">No reports in queue.</div>`;

    const lightboxHtml = adminLightboxUrl
      ? `
        <div id="vz-admin-lightbox" style="position:fixed;inset:0;z-index:999;background:rgba(0,0,0,0.9);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;">
          <button id="vz-admin-lightbox-close" type="button" style="align-self:flex-end;margin-bottom:10px;border:none;background:#fff;color:#0f172a;border-radius:999px;padding:8px 14px;font-weight:800;cursor:pointer;">Close</button>
          <img src="${escapeHtml(adminLightboxUrl)}" alt="Evidence full view" style="max-width:100%;max-height:82dvh;object-fit:contain;border-radius:12px;" />
        </div>
      `
      : "";

    container.innerHTML = `
      <section style="min-height:100dvh;background:#050409;color:#fff;padding:14px 14px 96px;font-family:system-ui,-apple-system,sans-serif;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
          <button id="vz-admin-back" type="button" style="background:none;border:none;color:#fff;font-size:24px;cursor:pointer;padding:2px 6px;">‹</button>
          <h2 style="margin:0;font-size:18px;font-weight:800;">Admin Console</h2>
          <button id="vz-admin-refresh" type="button" style="border:1px solid rgba(168,85,247,0.45);background:rgba(124,58,237,0.22);color:#e9d5ff;border-radius:10px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;">Refresh</button>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
          <button type="button" data-admin-tab="appeals"
            style="height:40px;border-radius:12px;border:none;font-weight:700;cursor:pointer;background:${adminTab === "appeals" ? "#7c3aed" : "#14111f"};color:#fff;">
            Appeals (${adminAppeals.length})
          </button>
          <button type="button" data-admin-tab="reports"
            style="height:40px;border-radius:12px;border:none;font-weight:700;cursor:pointer;background:${adminTab === "reports" ? "#7c3aed" : "#14111f"};color:#fff;">
            Reports (${adminReports.length})
          </button>
        </div>

        ${adminError ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:12px;background:rgba(220,38,38,0.18);border:1px solid rgba(251,113,133,0.45);color:#fda4af;font-size:13px;">${escapeHtml(adminError)}</div>` : ""}
        ${adminStatus ? `<div style="margin-bottom:12px;padding:10px 12px;border-radius:12px;background:rgba(22,163,74,0.18);border:1px solid rgba(74,222,128,0.45);color:#86efac;font-size:13px;">${escapeHtml(adminStatus)}</div>` : ""}

        ${
          adminLoading
            ? `<div style="color:#b8b0cc;font-size:14px;padding:24px 0;text-align:center;">Loading moderation queue...</div>`
            : `<div style="display:flex;flex-direction:column;gap:12px;">${adminTab === "appeals" ? appealsHtml : reportsHtml}</div>`
        }
        ${lightboxHtml}
      </section>
    `;

    container.querySelector("#vz-admin-back")?.addEventListener("click", () => {
      clearAdminEvidenceBlobs();
      activeSubView = null;
      adminError = "";
      adminStatus = "";
      render();
    });

    container.querySelector("#vz-admin-refresh")?.addEventListener("click", () => {
      void fetchAdminQueue(user);
    });

    container.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTab = btn.getAttribute("data-admin-tab");
        if (nextTab === "appeals" || nextTab === "reports") {
          adminTab = nextTab;
          render();
        }
      });
    });

    container.querySelectorAll("[data-admin-retry-evidence]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-admin-retry-evidence") || "";
        const key = btn.getAttribute("data-evidence-key") || "";
        void loadAdminEvidenceImage(id, user, { force: true, evidenceKey: key });
      });
    });

    container.querySelectorAll("[data-admin-open-lightbox]").forEach((img) => {
      img.addEventListener("click", () => {
        const id = img.getAttribute("data-admin-open-lightbox") || "";
        const url = adminEvidenceBlobUrls.get(id) || "";
        if (!url) return;
        adminLightboxUrl = url;
        render();
      });
    });

    container.querySelector("#vz-admin-lightbox-close")?.addEventListener("click", () => {
      adminLightboxUrl = "";
      render();
    });

    container.querySelectorAll("[data-appeal-decision]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const appealId = btn.getAttribute("data-appeal-decision") || "";
        const decision = btn.getAttribute("data-decision") || "rejected";
        void submitAppealDecision(appealId, decision, user);
      });
    });

    container.querySelectorAll("[data-report-decision]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const reportId = btn.getAttribute("data-report-decision") || "";
        const action = btn.getAttribute("data-action") || "dismiss";
        void submitReportDecision(reportId, action, user);
      });
    });
  };

  const renderSubView = (pref, user) => {
    if (activeSubView === "admin") {
      renderAdminConsole(user);
      return;
    }

    const isSafety = activeSubView === "safety";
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

    if (isSafety) {
      void fetchMyModeration(user);
      const mod = normalizeModerationRecord(sessionModeration, user);
      const initial = getInitials(user?.name || user?.handle || "P");

      container.innerHTML = `
        <section style="min-height:100dvh;background:#ffffff;color:#0f172a;padding-bottom:96px;font-family:system-ui,-apple-system,sans-serif;">
          <div style="position:sticky;top:0;z-index:10;display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:#ffffff;border-bottom:1px solid #e2e8f0;">
            <button id="vz-sub-back" type="button" style="background:none;border:none;color:#0f172a;font-size:24px;cursor:pointer;padding:2px 6px;">‹</button>
            <h2 style="margin:0;font-size:18px;font-weight:800;color:#0f172a;">Safety Standards</h2>
            <button id="vz-safety-refresh" type="button" title="Refresh record" style="width:32px;height:32px;border-radius:999px;background:#dbeafe;border:none;color:#1d4ed8;font-weight:700;font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;">${escapeHtml(initial)}</button>
          </div>
          ${renderSafetyStandardsCenter(mod, user, appealState)}
        </section>
      `;

      const focusAppealForm = () => {
        requestAnimationFrame(() => {
          const form = /** @type {HTMLElement | null} */ (container.querySelector("#vz-appeal-form"));
          const textarea = /** @type {HTMLTextAreaElement | null} */ (container.querySelector("#vz-appeal-reason"));
          form?.scrollIntoView({ behavior: "instant", block: "start" });
          textarea?.focus({ preventScroll: true });
          syncViewportKeyboardGuard();
        });
      };

      container.querySelector("#vz-sub-back")?.addEventListener("click", () => {
        resetAppealPreview();
        setBottomNavHiddenForKeyboard(false);
        activeSubView = null;
        appealState = { open: false, message: "", targetType: "account", targetId: "", targetLabel: "", recordId: "" };
        statusMessage = "";
        render();
      });

      container.querySelector("#vz-safety-refresh")?.addEventListener("click", () => {
        void fetchMyModeration(user, true);
      });

      const safetySearch = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-safety-search"));
      const safetyDoc = container.querySelector("#vz-safety-doc");
      safetySearch?.addEventListener("input", () => {
        const q = safetySearch.value.trim().toLowerCase();
        safetyDoc?.querySelectorAll(".vs-section").forEach((sec) => {
          const match = !q || sec.textContent.toLowerCase().includes(q);
          sec.style.display = match ? "" : "none";
        });
      });

      container.querySelectorAll("[data-jump-section]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-jump-section");
          const target = id ? document.getElementById(id) : null;
          target?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });

      container.querySelectorAll("[data-open-appeal-box]").forEach((btn) => {
        btn.addEventListener("click", () => {
          resetAppealPreview();
          appealState = { open: true, message: "", targetType: "account", targetId: "", targetLabel: "", recordId: "" };
          render();
          focusAppealForm();
        });
      });

      container.querySelectorAll("[data-appeal-strike]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const recordId = btn.getAttribute("data-appeal-strike") || "";
          const targetType = btn.getAttribute("data-target-type") || "account";
          const targetId = btn.getAttribute("data-target-id") || recordId;
          const targetLabel = btn.getAttribute("data-strike-reason") || recordId;
          resetAppealPreview();
          appealState = {
            open: true,
            message: "",
            targetType,
            targetId,
            targetLabel,
            recordId
          };
          render();
          focusAppealForm();
        });
      });

      container.querySelectorAll("[data-appeal-video-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const targetId = btn.getAttribute("data-appeal-video-id") || "";
          const targetLabel = btn.getAttribute("data-appeal-video-title") || targetId;
          resetAppealPreview();
          appealState = {
            open: true,
            message: `Appealing restricted video: ${targetId}`,
            targetType: "video",
            targetId,
            targetLabel,
            recordId: ""
          };
          render();
          focusAppealForm();
        });
      });

      const appealForm = /** @type {HTMLFormElement | null} */ (container.querySelector("#vz-appeal-form"));
      const fileEl = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-appeal-image"));

      fileEl?.addEventListener("change", () => {
        const file = fileEl.files?.[0] || null;
        if (!file) {
          resetAppealPreview(fileEl);
          return;
        }
        if (appealPreviewUrl && appealPreviewUrl.startsWith("blob:")) {
          URL.revokeObjectURL(appealPreviewUrl);
        }
        appealPreviewUrl = URL.createObjectURL(file);
        const wrap = /** @type {HTMLElement | null} */ (container.querySelector("#vz-appeal-preview-wrap"));
        const img = /** @type {HTMLImageElement | null} */ (container.querySelector("#vz-appeal-preview-img"));
        const nameEl = /** @type {HTMLElement | null} */ (container.querySelector("#vz-appeal-preview-name"));
        if (img) img.src = appealPreviewUrl;
        if (nameEl) nameEl.textContent = file.name;
        if (wrap) wrap.style.display = "block";
      });

      container.querySelector("#vz-appeal-clear-img")?.addEventListener("click", () => {
        resetAppealPreview(fileEl);
      });

      appealForm?.addEventListener("focusin", () => {
        setBottomNavHiddenForKeyboard(true);
      });

      appealForm?.addEventListener("focusout", () => {
        requestAnimationFrame(() => syncViewportKeyboardGuard());
      });

      container.querySelector("#vz-appeal-cancel")?.addEventListener("click", () => {
        resetAppealPreview(fileEl);
        setBottomNavHiddenForKeyboard(false);
        appealState = { open: false, message: "", targetType: "account", targetId: "", targetLabel: "", recordId: "" };
        render();
      });

      appealForm?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const reasonEl = /** @type {HTMLTextAreaElement | null} */ (container.querySelector("#vz-appeal-reason"));
        const reason = String(reasonEl?.value || "").trim();
        if (!reason) return;

        const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
        const token = String(getStoredAuthToken?.() || user?.token || "").trim();
        const file = fileEl?.files?.[0] || null;
        const isVideoAppeal = appealState.targetType === "video" && appealState.targetId;
        const isStrikeAppeal = Boolean(appealState.recordId);

        try {
          if (base && token) {
            const fd = new FormData();
            fd.append("reason", reason);
            if (appealState.targetType) {
              fd.append("targetType", appealState.targetType);
            }
            if (appealState.targetId) {
              fd.append("targetId", appealState.targetId);
            }
            if (isStrikeAppeal) {
              fd.append("recordId", appealState.recordId);
            }
            if (file) fd.append("evidence", file);
            const res = await fetch(`${base}/me/appeals`, {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` },
              body: fd
            });
            if (!res.ok) {
              appealState = { ...appealState, open: true, message: "Could not submit appeal right now." };
              render();
              return;
            }
            const created = await res.json().catch(() => null);
            const appealEntry = created?.appeal || {
              id: created?.id || String(Date.now()),
              reason,
              status: "pending",
              targetType: isVideoAppeal ? "video" : appealState.targetType || "account",
              targetId: appealState.targetId || "",
              recordId: appealState.recordId || "",
              createdAt: Date.now()
            };
            sessionModeration = {
              ...(sessionModeration || {}),
              appeals: [appealEntry, ...(sessionModeration?.appeals || [])]
            };
            if (isVideoAppeal) {
              sessionAppealedVideoIds.add(appealState.targetId);
              window.dispatchEvent(
                new CustomEvent("vezlivo:appeal-updated", {
                  detail: { targetType: "video", targetId: appealState.targetId, status: "pending" }
                })
              );
            }
            void fetchMyModeration(user, true);
          }
          resetAppealPreview(fileEl);
          setBottomNavHiddenForKeyboard(false);
          appealState = {
            open: false,
            message: "Appeal submitted for manual review. Status is now In Progress.",
            targetType: "account",
            targetId: "",
            targetLabel: "",
            recordId: ""
          };
          render();
        } catch (_) {
          appealState = { ...appealState, open: true, message: "Network error submitting appeal." };
          render();
        }
      });

      return;
    }

    setBottomNavHiddenForKeyboard(false);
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
    } else if (activeSubView === "security") {
      bodyHtml = `
        <div style="font-size:13px;color:#cfc7e6;line-height:1.6;">
          <div><strong>Email:</strong> ${escapeHtml(user?.email || "Not signed in")}</div>
          <div><strong>Account ID:</strong> ${escapeHtml(resolveUserUid(user) || "—")}</div>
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

    clearAdminEvidenceBlobs();
    setBottomNavHiddenForKeyboard(false);
    const displayName = user?.name || "Member";
    const rawHandle = String(user?.handle || user?.email?.split("@")[0] || "member").replace(/^@+/, "");
    const avatarUrl = getUserAvatarUrl(user);
    const showAdminRow = isOwnerUser(user);

    const switchAccounts = [
      { name: displayName, handle: `@${rawHandle}`, avatar: avatarUrl, active: true }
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
          renderRow({ dataAction: "safety", icon: "📜", title: "Safety Standards", subtitle: "Standing, strikes, appeals & rules" }) +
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
            rightHtml: `<input id="settings-dark-toggle" type="checkbox" ${pref.darkMode ? "checked" : ""} style="width:44px;height:24px;accent-color:#7c3aed;cursor:pointer;" />`
          }) +
            renderRow({ dataAction: "language", icon: "🌐", title: "Language", value: pref.language || "English" })
        )}

        ${renderSection(
          "Support",
          renderRow({ dataAction: "help", icon: "❓", title: "Help Centre", subtitle: "Get help or report a problem" }) +
            renderRow({ dataAction: "about", icon: "ℹ", title: "About", subtitle: "App info and terms" }) +
            (showAdminRow
              ? renderRow({ dataAction: "admin", icon: "⚖", title: "Admin Console", subtitle: "Review reports, appeals & evidence" })
              : "")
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
      cleanupSettings();
      if (typeof onBack === "function") onBack();
    });
    container.querySelector("#settings-profile-card")?.addEventListener("click", () => {
      cleanupSettings();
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
          cleanupSettings();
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
        adminError = "";
        adminStatus = "";
        render();
        if (action === "admin") {
          void fetchAdminQueue(user);
        }
      });
    });
    container.querySelector("#settings-logout-btn")?.addEventListener("click", async () => {
      const uid = resolveUserUid(sessionUser);
      await logoutAccount();
      writePersistedRestrictedVideos([], uid);
      clearAdminEvidenceBlobs();
      hasAuthoritativeBackendRestrictedList = false;
      sessionUser = null;
      sessionModeration = null;
      sessionRestrictedVideos = [];
      sessionAppealedVideoIds.clear();
      moderationFetchedForUid = "";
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
    if (detail.moderation) {
      sessionModeration = detail.moderation;
      const modVideos = detail.moderation.restrictedVideos ?? detail.moderation.restricted_videos;
      if (Array.isArray(modVideos)) {
        setSettingsRestrictedVideos(modVideos, { authoritative: true });
      }
    }
    if (Array.isArray(detail.restrictedVideos)) {
      setSettingsRestrictedVideos(detail.restrictedVideos, { authoritative: true });
    }
    if (detail.user?.settings && typeof detail.user.settings === "object") {
      sessionSettings = { ...DEFAULT_SETTINGS, ...sessionSettings, ...detail.user.settings };
    }
    render();
  };

  const onRestrictedVideosEvent = (event) => {
    const videos = event?.detail?.videos;
    if (Array.isArray(videos)) {
      setSettingsRestrictedVideos(videos, { authoritative: true });
      if (activeSubView === "safety" && container.isConnected) render();
    }
  };

  const onAppealUpdated = (event) => {
    const detail = event?.detail || {};
    if (detail.targetType === "video" && detail.targetId) {
      sessionAppealedVideoIds.add(String(detail.targetId));
      if (activeSubView === "safety" && container.isConnected) render();
    }
  };

  window.addEventListener("vezlivo:account-hydrated", onHydrated);
  window.addEventListener("vezlivo:restricted-videos", onRestrictedVideosEvent);
  window.addEventListener("vezlivo:appeal-updated", onAppealUpdated);
  window.visualViewport?.addEventListener("resize", syncViewportKeyboardGuard);

  let cleaned = false;
  function cleanupSettings() {
    if (cleaned) return;
    cleaned = true;
    resetAppealPreview();
    clearAdminEvidenceBlobs();
    setBottomNavHiddenForKeyboard(false);
    window.removeEventListener("vezlivo:account-hydrated", onHydrated);
    window.removeEventListener("vezlivo:restricted-videos", onRestrictedVideosEvent);
    window.removeEventListener("vezlivo:appeal-updated", onAppealUpdated);
    window.visualViewport?.removeEventListener("resize", syncViewportKeyboardGuard);
  }
  container.__vzSettingsCleanup = cleanupSettings;
}

function countsOr(counts) {
  return {
    posts: Number(counts?.posts || 0),
    clips: Number(counts?.clips || 0),
    inbox: Number(counts?.inbox || 0)
  };
}

export default mountSettings;
