// admin.js (frontend root — not under src/)
// Replaces the Profile "Videos" panel with a Reports, Appeals & Moderation console for admins.

import {
  adminRequest,
  fetchAdminMediaBlob,
  getBackendUrl,
  getStoredAuthToken,
  invalidateVideosCache,
  readStoredSession
} from "./platform.js";

const OWNER_EMAILS = new Set(["greatgoodluckp@gmail.com"]);

const REPORT_MODERATION_OPTIONS = [
  { value: "resolve", label: "Resolve & clear issue" },
  { value: "dismiss", label: "Dismiss (False / fake report)" },
  { value: "warn_user", label: "Warn user" },
  { value: "restrict_video", label: "Restrict this video" },
  { value: "restrict_posting", label: "Restrict posting videos" },
  { value: "restrict_commenting", label: "Restrict commenting" },
  { value: "restrict_liking", label: "Restrict liking" },
  { value: "delete_post", label: "Delete post" },
  { value: "ban_user", label: "Ban account (permanent)" }
];

const APPEAL_MODERATION_OPTIONS = [
  { value: "approve_appeal", label: "Approve appeal & lift restriction" },
  { value: "clear_restrictions", label: "Clear all restrictions on user/video" },
  { value: "reject_appeal", label: "Reject appeal (keep restriction)" },
  { value: "shorten_restriction", label: "Shorten restriction duration" }
];

const APPEAL_DECISION_MAP = {
  approve_appeal: "approve",
  clear_restrictions: "clear_restrictions",
  reject_appeal: "reject",
  shorten_restriction: "shorten"
};

const APPEAL_FILTER_TABS = [
  { id: "open", label: "Open" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "all", label: "All" }
];

const DURATION_OPTIONS = [
  { hours: 24, label: "24 hours" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days" },
  { hours: 720, label: "30 days" },
  { hours: 0, label: "Permanent / until lifted" }
];

const BOTTOM_NAV_SELECTOR =
  '[data-bottom-nav], .bottom-nav, .tab-bar, .bottom-bar, nav.bottom, footer.bottom-nav';

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function resolveToken(sessionToken) {
  if (sessionToken) return String(sessionToken).trim();
  const storedToken = String(getStoredAuthToken?.() || "").trim();
  if (storedToken) return storedToken;
  const session = readStoredSession?.();
  return String(session?.token || session?.idToken || "").trim();
}

function ensureAdminMobileStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById("vezlivo-admin-mobile-style")) return;
  const style = document.createElement("style");
  style.id = "vezlivo-admin-mobile-style";
  style.textContent = `
    body[data-vezlivo-admin-editing="1"] ${BOTTOM_NAV_SELECTOR},
    body[data-vezlivo-admin-open="1"] [data-keyboard-hide="1"] {
      display: none !important;
    }
    [data-vezlivo-admin="1"] {
      padding-bottom: 112px;
    }
    @media (max-width: 768px) {
      [data-vezlivo-admin="1"] input,
      [data-vezlivo-admin="1"] select,
      [data-vezlivo-admin="1"] textarea {
        font-size: 16px !important;
      }
    }
  `;
  document.head.appendChild(style);
}

function setBodyEditingState(active) {
  if (typeof document === "undefined") return;
  if (active) {
    document.body.setAttribute("data-vezlivo-admin-editing", "1");
  } else {
    document.body.removeAttribute("data-vezlivo-admin-editing");
  }
}

export async function isAdminAccount(email, sessionToken) {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const token = resolveToken(sessionToken);

  try {
    const data = await adminRequest(
      `/api/admin/me?email=${encodeURIComponent(normalized)}`,
      { method: "GET", token }
    );
    if (Boolean(data?.isAdmin || data?.isOwner || data?.admin)) {
      return true;
    }
  } catch {
    // Fall back to owner allowlist check only when authenticated
  }

  return Boolean(token) && OWNER_EMAILS.has(normalized);
}

export async function addAdminByEmail(email, sessionToken) {
  const normalized = normalizeEmail(email);
  if (!normalized) throw new Error("Enter a valid email address.");

  return adminRequest("/api/admin/admins", {
    method: "POST",
    token: resolveToken(sessionToken),
    body: { email: normalized }
  });
}

export async function getAdminReports(status = "open", sessionToken, appealStatus = "open") {
  const token = resolveToken(sessionToken);
  if (status === "appeals") {
    try {
      const cleanAppealStatus = String(appealStatus || "open").trim().toLowerCase();
      const data = await adminRequest(
        `/api/admin/appeals?status=${encodeURIComponent(cleanAppealStatus)}`,
        {
          method: "GET",
          token
        }
      );
      if (Array.isArray(data?.appeals)) {
        return data.appeals.map((a) => ({ ...a, _kind: "appeal" }));
      }
    } catch {
      // Fallback if backend exposes appeals inside /api/admin/reports?status=appeals
    }
  }

  const data = await adminRequest(
    `/api/admin/reports?status=${encodeURIComponent(status)}`,
    { method: "GET", token }
  );
  const list = Array.isArray(data?.reports)
    ? data.reports
    : Array.isArray(data?.appeals)
      ? data.appeals
      : [];
  return list.map((item) => ({
    ...item,
    _kind: status === "appeals" || item?.appeal_id || item?.appealId ? "appeal" : "report"
  }));
}

export async function sendAdminAction(payload, sessionToken) {
  const token = resolveToken(sessionToken);
  const endpoint =
    payload?.kind === "appeal" ? "/api/admin/appeals/actions" : "/api/admin/actions";

  let data;
  try {
    data = await adminRequest(endpoint, {
      method: "POST",
      token,
      body: payload
    });
  } catch (err) {
    if (payload?.kind === "appeal" && (err?.status === 404 || err?.status === 405)) {
      data = await adminRequest("/api/admin/actions", {
        method: "POST",
        token,
        body: payload
      });
    } else {
      throw err;
    }
  }
  invalidateVideosCache();
  return data;
}

async function fetchUserInspection(uid, sessionToken) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) throw new Error("No user ID on this report.");
  const token = resolveToken(sessionToken);

  try {
    return await adminRequest(`/api/admin/users/${encodeURIComponent(cleanUid)}`, {
      method: "GET",
      token
    });
  } catch (err) {
    if (err?.status === 404 || err?.status === 405) {
      const base = String(getBackendUrl?.() || "").trim().replace(/\/+$/, "");
      const res = await fetch(`${base}/public-profile?uid=${encodeURIComponent(cleanUid)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.user) {
        throw new Error(data?.error || "Unable to load user profile.");
      }
      return { ok: true, user: data.user, fallbackPublicOnly: true };
    }
    throw err;
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeMediaUrl(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  if (clean.startsWith("//")) return "";
  if (
    /^https?:\/\//i.test(clean) ||
    clean.startsWith("/") ||
    /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(clean)
  ) {
    return clean;
  }
  return "";
}

function isAdminMediaEndpoint(raw = "") {
  return /(?:^|\/)api\/admin\/media(?:\?|$)/i.test(String(raw || ""));
}

function extractMediaKeyFromUrl(raw = "") {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  if (clean.startsWith("key:")) return clean.slice(4).trim();
  try {
    const parsed = new URL(
      clean,
      typeof window !== "undefined" ? window.location.origin : "https://example.invalid"
    );
    return String(parsed.searchParams.get("key") || "").trim();
  } catch {
    return "";
  }
}

function extractCommentText(report) {
  const raw =
    report?.comment_text ??
    report?.commentText ??
    report?.comment_snapshot ??
    report?.commentSnapshot ??
    report?.reported_comment_text ??
    (typeof report?.comment === "string" ? report.comment : report?.comment?.text) ??
    "";
  return String(raw || "").trim();
}

function resolveTargetUserId(item) {
  return (
    String(
      item?.target_user_id ||
        item?.targetUserId ||
        item?.owner_uid ||
        item?.ownerUid ||
        item?.author_uid ||
        item?.creator_uid ||
        item?.user_id ||
        item?.userId ||
        item?.uid ||
        ""
    ).trim() || undefined
  );
}

function resolveReporterInfo(item) {
  const uid = String(
    item?.reporter_uid ||
      item?.reporterUid ||
      item?.reporter_id ||
      item?.reporterId ||
      (typeof item?.reporter === "string" ? item.reporter : item?.reporter?.uid) ||
      ""
  ).trim();
  const handle = String(
    item?.reporter_handle ||
      item?.reporterHandle ||
      item?.reporter?.handle ||
      ""
  ).trim();
  const name = String(
    item?.reporter_name ||
      item?.reporterName ||
      item?.reporter?.name ||
      ""
  ).trim();
  return { uid, handle, name };
}

function resolveOwnerLabel(item) {
  const uid = resolveTargetUserId(item) || "";
  const handle = String(
    item?.owner_handle ||
      item?.ownerHandle ||
      item?.creator_handle ||
      item?.author_handle ||
      ""
  ).trim();
  const name = String(
    item?.owner_name ||
      item?.ownerName ||
      item?.creator_name ||
      item?.author_name ||
      ""
  ).trim();
  return { uid, handle, name };
}

function getItemDraftKey(item) {
  return `${item?._kind || "report"}:${String(item?.id ?? "")}`;
}

function resolveReportMedia(report) {
  const firstAttachment = Array.isArray(report?.attachments) ? report.attachments[0] : null;
  const attachmentUrl =
    typeof firstAttachment === "string"
      ? firstAttachment
      : firstAttachment?.url || firstAttachment?.previewUrl || firstAttachment?.src || "";
  const attachmentKey =
    typeof firstAttachment === "object"
      ? firstAttachment?.key || firstAttachment?.r2Key || firstAttachment?.r2_key || ""
      : "";

  const directUrl = sanitizeMediaUrl(
    report?.screenshotUrl ||
      report?.screenshot_url ||
      report?.evidenceUrl ||
      report?.evidence_url ||
      report?.attachmentUrl ||
      report?.attachment_url ||
      attachmentUrl ||
      report?.previewUrl ||
      report?.preview_url ||
      report?.mediaUrl ||
      report?.media_url ||
      report?.posterUrl ||
      report?.poster_url ||
      report?.thumbnailUrl ||
      report?.thumbnail_url ||
      report?.videoUrl ||
      report?.video_url ||
      report?.media_preview_url ||
      report?.mediaPreviewUrl
  );

  const keyFromDirect = extractMediaKeyFromUrl(directUrl);

  const key = String(
    report?.screenshotKey ||
      report?.screenshot_key ||
      report?.evidenceKey ||
      report?.evidence_key ||
      attachmentKey ||
      report?.r2Key ||
      report?.r2_key ||
      report?.storageKey ||
      report?.storage_key ||
      report?.mediaKey ||
      report?.media_key ||
      report?.videoKey ||
      report?.video_key ||
      (isAdminMediaEndpoint(directUrl) ? keyFromDirect : "") ||
      ""
  )
    .trim()
    .replace(/^(r2|aruto):/i, "")
    .replace(/^\/+/, "");

  const targetType = String(report?.target_type || report?.targetType || "").toLowerCase();
  const videoId = String(
    report?.video_id ||
      report?.videoId ||
      (targetType === "video" ? report?.post_id || report?.postId || report?.target_id || "" : "")
  ).trim();
  const ownerUid = resolveTargetUserId(report) || "";

  // Best-effort fallback key for video reports when backend doesn't include video_key
  const fallbackVideoKey =
    !key && targetType === "video" && ownerUid && videoId
      ? `videos/${ownerUid}/${videoId}.mp4`
      : "";

  const resolvedKey = key || fallbackVideoKey;
  const isProxy = Boolean(resolvedKey || isAdminMediaEndpoint(directUrl));
  const url = resolvedKey ? `key:${resolvedKey}` : directUrl;
  const cacheKey = resolvedKey ? `key:${resolvedKey}` : directUrl;

  const kindRaw = String(report?.mediaKind || report?.media_kind || "").toLowerCase();
  const isScreenshot = Boolean(
    report?.screenshotUrl ||
      report?.screenshot_url ||
      report?.evidenceUrl ||
      report?.evidence_url ||
      report?.screenshotKey ||
      report?.screenshot_key ||
      report?.evidenceKey ||
      report?.evidence_key ||
      kindRaw === "image" ||
      kindRaw === "screenshot"
  );
  const isVideo =
    !isScreenshot &&
    (targetType === "video" ||
      kindRaw === "video" ||
      /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(url) ||
      Boolean(report?.videoUrl || report?.video_url || report?.videoKey || report?.video_key || videoId));

  return {
    url,
    cacheKey,
    isProxy,
    key: resolvedKey,
    isVideo,
    isScreenshot,
    isEstimatedKey: Boolean(!key && fallbackVideoKey),
    directVideoUrl:
      !isProxy && /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(directUrl) ? directUrl : ""
  };
}

function buildActionPayload({ item, action, durationHours, reason, liftRestriction }) {
  const isAppeal = item?._kind === "appeal";
  const postId = item?.post_id || item?.postId || item?.video_id || item?.videoId || undefined;
  const targetUserId = resolveTargetUserId(item);

  const hours = Number.isFinite(Number(durationHours)) ? Number(durationHours) : 24;
  const expiresAt =
    hours > 0 ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : null;

  const restrictionMap = {
    restrict_video: "video",
    restrict_posting: "posting",
    restrict_commenting: "commenting",
    restrict_liking: "liking"
  };

  const isWarning = action === "warn_user";
  const decision = isAppeal ? APPEAL_DECISION_MAP[action] || action : action;
  const shouldLift =
    typeof liftRestriction === "boolean"
      ? liftRestriction
      : action === "approve_appeal" || action === "clear_restrictions" || action === "resolve";

  return {
    kind: isAppeal ? "appeal" : "report",
    reportId: isAppeal ? undefined : item?.id,
    appealId: isAppeal ? item?.appeal_id || item?.appealId || item?.id : undefined,
    action,
    decision,
    strikeDelta: isWarning ? 1 : action === "ban_user" ? 5 : 0,
    recordInSafetyStandards: true,
    liftRestriction: shouldLift,
    restrictionType: restrictionMap[action] || null,
    durationHours: action === "ban_user" ? null : hours,
    expiresAt: action === "ban_user" ? null : expiresAt,
    reason: String(reason || "").trim() || undefined,
    adminNote: String(reason || "").trim() || undefined,
    postId,
    targetUserId
  };
}

export async function renderAdminProfilePanel({
  container,
  email,
  sessionToken,
  onOpenCreateVideo,
  onToast
}) {
  if (!container) return false;

  ensureAdminMobileStyles();
  const initialToken = resolveToken(sessionToken);
  const allowed = await isAdminAccount(email, initialToken);
  if (!allowed) return false;

  let activeStatus = "open";
  let appealFilter = "open";
  let creatorMode = false;
  let reports = [];
  let loading = true;
  let error = "";
  let inviteEmail = "";
  let lightbox = null; // { url, isVideo, label, loading, error, media }
  let inspectModal = null;
  let activeDraftKey = "";
  let loadSeq = 0;

  // Cache proof blobs keyed by media.cacheKey -> { status, objectUrl, error }
  const mediaCache = new Map();

  const clearMediaCache = () => {
    for (const entry of mediaCache.values()) {
      if (entry?.objectUrl) {
        try {
          URL.revokeObjectURL(entry.objectUrl);
        } catch {
          // Ignore revoke failures
        }
      }
    }
    mediaCache.clear();
  };

  const openProof = async (media) => {
    const rawUrl = String(media?.url || "").trim();
    const resolvedKey = String(media?.key || extractMediaKeyFromUrl(rawUrl) || "").trim();

    if (!rawUrl && !resolvedKey) {
      toast("No proof or video attached.");
      return;
    }

    const needsAuthFetch = Boolean(media?.isProxy || isAdminMediaEndpoint(rawUrl));

    if (!needsAuthFetch && rawUrl) {
      lightbox = {
        url: rawUrl,
        isVideo: Boolean(media?.isVideo),
        label: resolvedKey || "Media preview",
        loading: false,
        error: "",
        media
      };
      paint();
      return;
    }

    if (!resolvedKey) {
      const msg = "Missing media key for authenticated proof fetch.";
      lightbox = {
        url: "",
        isVideo: Boolean(media?.isVideo),
        label: "Media preview",
        loading: false,
        error: msg,
        media
      };
      toast(msg);
      paint();
      return;
    }

    const cacheKey = media?.cacheKey || `key:${resolvedKey}`;
    const cached = mediaCache.get(cacheKey);
    if (cached?.status === "ready" && cached.objectUrl) {
      lightbox = {
        url: cached.objectUrl,
        isVideo: Boolean(media?.isVideo),
        label: resolvedKey,
        loading: false,
        error: "",
        media
      };
      paint();
      return;
    }

    mediaCache.set(cacheKey, { status: "loading", objectUrl: "", error: "" });
    lightbox = {
      url: "",
      isVideo: Boolean(media?.isVideo),
      label: resolvedKey,
      loading: true,
      error: "",
      media
    };
    paint();

    try {
      const token = resolveToken(sessionToken);
      const blob = await fetchAdminMediaBlob(resolvedKey, { token });
      const objectUrl = URL.createObjectURL(blob);
      const isVideo = Boolean(media?.isVideo) || String(blob.type || "").startsWith("video/");
      mediaCache.set(cacheKey, { status: "ready", objectUrl, error: "" });
      lightbox = {
        url: objectUrl,
        isVideo,
        label: resolvedKey,
        loading: false,
        error: "",
        media
      };
      paint();
    } catch (err) {
      // If an estimated .mp4 key failed, try public /videos/<key> once before showing error
      if (media?.isEstimatedKey) {
        const base = String(getBackendUrl?.() || "").trim().replace(/\/+$/, "");
        const directCandidate = `${base}/videos/${resolvedKey.replace(/^videos\//, "")}`;
        try {
          const checkRes = await fetch(directCandidate, { method: "HEAD" });
          if (checkRes.ok) {
            mediaCache.set(cacheKey, { status: "ready", objectUrl: directCandidate, error: "" });
            lightbox = {
              url: directCandidate,
              isVideo: true,
              label: resolvedKey,
              loading: false,
              error: "",
              media
            };
            paint();
            return;
          }
        } catch {
          // Fall through to error message
        }
      }

      const msg = err?.message || "Could not load video/proof.";
      mediaCache.set(cacheKey, { status: "error", objectUrl: "", error: msg });
      lightbox = {
        url: "",
        isVideo: Boolean(media?.isVideo),
        label: resolvedKey,
        loading: false,
        error: msg,
        media
      };
      toast(msg);
      paint();
    }
  };

  const drafts = new Map();
  const getDraft = (item) => {
    const key = getItemDraftKey(item);
    if (!drafts.has(key)) {
      drafts.set(key, {
        action: item?._kind === "appeal" ? "approve_appeal" : "resolve",
        durationHours: 24,
        reason: "",
        liftRestriction: true
      });
    }
    return drafts.get(key);
  };

  const toast = (msg) => {
    if (typeof onToast === "function") onToast(msg);
  };

  const paint = (restoreFocusKey = "") => {
    const tabs = [
      { id: "open", label: "Open" },
      { id: "appeals", label: "Appeals" },
      { id: "resolved", label: "Resolved" },
      { id: "dismissed", label: "Dismissed" }
    ];

    container.innerHTML = `
      <section data-vezlivo-admin="1" style="padding:16px;border-radius:16px;background:#fff;border:1px solid #e5e7eb;text-align:left;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <div>
            <div style="font-weight:700;font-size:16px;color:#111827;">Reports & Moderation</div>
            <div style="font-size:12px;color:#6b7280;">${escapeHtml(normalizeEmail(email))}</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" data-refresh style="padding:6px 12px;border-radius:8px;border:1px solid #d1d5db;background:#f9fafb;cursor:pointer;">Refresh</button>
            <button type="button" data-toggle-creator style="padding:6px 12px;border-radius:8px;border:1px solid #111827;background:${creatorMode ? "#111827" : "#fff"};color:${creatorMode ? "#fff" : "#111827"};cursor:pointer;">
              ${creatorMode ? "Back to Reports" : "Post Video"}
            </button>
          </div>
        </div>

        <form data-add-admin style="display:flex;gap:8px;margin-bottom:12px;">
          <input
            type="email"
            data-invite-input
            value="${escapeHtml(inviteEmail)}"
            placeholder="Add admin email"
            style="flex:1;padding:8px 10px;border-radius:8px;border:1px solid #d1d5db;font-size:13px;"
          />
          <button type="submit" style="padding:8px 12px;border-radius:8px;border:0;background:#111827;color:#fff;font-size:13px;cursor:pointer;">Add Admin</button>
        </form>

        ${
          creatorMode
            ? `
              <div style="padding:20px;border-radius:12px;background:#f9fafb;text-align:center;">
                <p style="margin:0 0 12px;color:#374151;">Post a video from this admin account.</p>
                <button type="button" data-create-video style="padding:10px 18px;border-radius:999px;border:0;background:#111827;color:#fff;font-weight:600;cursor:pointer;">Create Video</button>
              </div>
            `
            : `
              <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
                ${tabs
                  .map(
                    (tab) => `
                      <button type="button" data-status="${tab.id}" style="padding:6px 12px;border-radius:999px;border:1px solid #d1d5db;background:${activeStatus === tab.id ? "#111827" : "#fff"};color:${activeStatus === tab.id ? "#fff" : "#374151"};font-size:13px;cursor:pointer;">
                        ${tab.label}
                      </button>
                    `
                  )
                  .join("")}
              </div>

              ${
                activeStatus === "appeals"
                  ? `
                    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
                      ${APPEAL_FILTER_TABS.map(
                        (t) => `
                          <button type="button" data-appeal-filter="${t.id}" style="padding:4px 10px;border-radius:8px;border:1px solid #d1d5db;background:${appealFilter === t.id ? "#eff6ff" : "#fff"};color:${appealFilter === t.id ? "#1d4ed8" : "#4b5563"};font-size:12px;font-weight:${appealFilter === t.id ? "600" : "400"};cursor:pointer;">
                            ${t.label}
                          </button>
                        `
                      ).join("")}
                    </div>
                  `
                  : ""
              }

              ${
                loading
                  ? `<div style="padding:24px;text-align:center;color:#6b7280;">Loading ${escapeHtml(activeStatus === "appeals" ? `${appealFilter} appeals` : activeStatus)}...</div>`
                  : error
                    ? `<div style="padding:14px;border-radius:12px;background:#fef2f2;color:#991b1b;">${escapeHtml(error)}</div>`
                    : reports.length === 0
                      ? `<div style="padding:24px;text-align:center;color:#6b7280;">No ${escapeHtml(activeStatus === "appeals" ? `${appealFilter} appeals` : activeStatus)} items.</div>`
                      : `
                        <div style="display:flex;flex-direction:column;gap:10px;">
                          ${reports
                            .map((r) => {
                              const isAppeal = r._kind === "appeal";
                              const targetType = String(r.target_type || r.targetType || (isAppeal ? "appeal" : "item")).toLowerCase();
                              const isComment = targetType === "comment";
                              const isVideoTarget = targetType === "video";
                              const commentText = extractCommentText(r);
                              const options = isAppeal
                                ? APPEAL_MODERATION_OPTIONS
                                : REPORT_MODERATION_OPTIONS;
                              const media = resolveReportMedia(r);
                              const cachedMedia = media.cacheKey ? mediaCache.get(media.cacheKey) : null;
                              const draft = getDraft(r);
                              const draftKey = getItemDraftKey(r);
                              const showDuration = [
                                "restrict_video",
                                "restrict_posting",
                                "restrict_commenting",
                                "restrict_liking",
                                "shorten_restriction"
                              ].includes(draft.action);
                              const isBan = draft.action === "ban_user";

                              const appealStatus = String(r.status || "pending").toLowerCase();
                              const appealBadgeStyle =
                                appealStatus === "approved"
                                  ? "background:#dcfce7;color:#166534;border:1px solid #86efac;"
                                  : appealStatus === "rejected"
                                    ? "background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;"
                                    : "background:#fef3c7;color:#92400e;border:1px solid #fde68a;";

                              const commentBox = isComment
                                ? `
                                  <blockquote style="margin:0 0 8px;padding:8px 12px;border-left:3px solid #2563eb;background:#eff6ff;border-radius:6px;color:#1e3a8a;font-size:13px;">
                                    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;margin-bottom:2px;">Reported comment</div>
                                    ${escapeHtml(commentText || "(Comment text unavailable)")}
                                  </blockquote>
                                `
                                : "";

                              const proofStatusText =
                                cachedMedia?.status === "loading"
                                  ? "Loading media..."
                                  : cachedMedia?.status === "error"
                                    ? cachedMedia.error
                                    : "";

                              const hasMedia = Boolean(media.url || media.key);
                              const mediaButtonLabel =
                                cachedMedia?.status === "loading"
                                  ? "Loading..."
                                  : media.isVideo || isVideoTarget
                                    ? "Watch video"
                                    : "View proof";

                              const proofRow = `
                                <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px;">
                                  ${
                                    hasMedia
                                      ? `<button type="button" data-view-proof="${escapeHtml(draftKey)}" style="padding:6px 12px;border-radius:8px;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;font-size:12px;font-weight:600;cursor:pointer;">${mediaButtonLabel}</button>`
                                      : `<span style="font-size:12px;color:#6b7280;background:#f3f4f6;border:1px solid #e5e7eb;padding:4px 9px;border-radius:8px;">No proof attached</span>`
                                  }
                                  ${
                                    media.isEstimatedKey
                                      ? `<span style="font-size:11px;color:#6b7280;">(estimated video key)</span>`
                                      : ""
                                  }
                                  ${
                                    proofStatusText
                                      ? `<span style="font-size:12px;color:#991b1b;">${escapeHtml(proofStatusText)}</span>`
                                      : ""
                                  }
                                </div>
                              `;

                              const owner = resolveOwnerLabel(r);
                              const reporter = resolveReporterInfo(r);
                              const targetId =
                                r.target_id ||
                                r.post_id ||
                                r.postId ||
                                r.video_id ||
                                r.comment_id ||
                                owner.uid ||
                                "";
                              const noteText = String(r.details || r.message || "").trim();
                              const adminNote = String(r.admin_note || r.adminNote || "").trim();
                              const reviewedAt = r.reviewed_at || r.reviewedAt || "";
                              const reporterCount =
                                r.reporter_report_count ?? r.reporterReportCount ?? null;

                              return `
                                <article data-report-card="${escapeHtml(r.id)}" style="padding:12px;border:1px solid #e5e7eb;border-radius:12px;background:#fafafa;">
                                  <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;align-items:center;">
                                    <strong style="color:#111827;">${escapeHtml(
                                      isAppeal
                                        ? r.appeal_reason || r.reason || "Restriction Appeal"
                                        : `${targetType.toUpperCase()} · ${r.reason || "Report"}`
                                    )}</strong>
                                    <span style="font-size:12px;padding:2px 8px;border-radius:999px;${isAppeal ? appealBadgeStyle : "color:#6b7280;"}">${escapeHtml(r.status || "open")}</span>
                                  </div>

                                  <div style="font-size:12px;color:#374151;margin-bottom:8px;display:flex;flex-direction:column;gap:5px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:8px 10px;">
                                    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                                      <strong>Target:</strong> <code>${escapeHtml(targetId || "-")}</code>
                                      ${r.action_taken ? `<span>· Action: <code>${escapeHtml(r.action_taken)}</code></span>` : ""}
                                    </div>
                                    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                                      <strong>Owner:</strong>
                                      <span>${escapeHtml(owner.handle || owner.name || owner.uid || "unknown")}</span>
                                      ${owner.uid ? `<code>${escapeHtml(owner.uid)}</code>` : ""}
                                      ${
                                        owner.uid
                                          ? `<button type="button" data-inspect-user="${escapeHtml(owner.uid)}" style="padding:2px 8px;border-radius:6px;border:1px solid #1d4ed8;background:#eff6ff;color:#1d4ed8;font-size:11px;font-weight:600;cursor:pointer;">Inspect owner</button>`
                                          : ""
                                      }
                                    </div>
                                    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                                      <strong>Reporter:</strong>
                                      ${
                                        reporter.uid
                                          ? `
                                            <span>${escapeHtml(reporter.handle || reporter.name || reporter.uid)}</span>
                                            <code>${escapeHtml(reporter.uid)}</code>
                                            ${reporterCount !== null ? `<span style="color:#991b1b;font-weight:600;">(${escapeHtml(reporterCount)} reports)</span>` : ""}
                                            <button type="button" data-inspect-user="${escapeHtml(reporter.uid)}" style="padding:2px 8px;border-radius:6px;border:1px solid #6b7280;background:#f9fafb;color:#111827;font-size:11px;font-weight:600;cursor:pointer;">Inspect reporter</button>
                                            <button type="button" data-copy-text="${escapeHtml(reporter.uid)}" style="padding:2px 8px;border-radius:6px;border:1px solid #d1d5db;background:#fff;color:#374151;font-size:11px;cursor:pointer;">Copy ID</button>
                                          `
                                          : `<span style="color:#6b7280;">Not returned by backend</span>`
                                      }
                                    </div>
                                  </div>

                                  ${noteText ? `<div style="font-size:12px;color:#4b5563;background:#fff;border:1px solid #e5e7eb;padding:6px 10px;border-radius:8px;margin-bottom:8px;">Note: ${escapeHtml(noteText)}</div>` : ""}
                                  ${
                                    isAppeal && (adminNote || reviewedAt)
                                      ? `<div style="font-size:12px;color:#1f2937;background:#fff;border:1px solid #e5e7eb;padding:6px 10px;border-radius:8px;margin-bottom:8px;">
                                          ${adminNote ? `<strong>Admin note:</strong> ${escapeHtml(adminNote)}` : ""}
                                          ${reviewedAt ? `${adminNote ? " · " : ""}<span>Reviewed: ${escapeHtml(reviewedAt)}</span>` : ""}
                                        </div>`
                                      : ""
                                  }
                                  ${commentBox}
                                  ${proofRow}

                                  <div role="group" aria-label="Moderation action" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
                                    ${options
                                      .map((opt) => {
                                        const selected = draft.action === opt.value;
                                        return `
                                          <button
                                            type="button"
                                            data-pick-action="${escapeHtml(draftKey)}"
                                            data-action-value="${escapeHtml(opt.value)}"
                                            aria-pressed="${selected ? "true" : "false"}"
                                            style="padding:7px 11px;border-radius:999px;border:1px solid ${selected ? "#111827" : "#d1d5db"};background:${selected ? "#111827" : "#fff"};color:${selected ? "#fff" : "#111827"};font-size:12px;font-weight:${selected ? "600" : "400"};cursor:pointer;"
                                          >
                                            ${escapeHtml(opt.label)}
                                          </button>
                                        `;
                                      })
                                      .join("")}
                                  </div>

                                  ${
                                    isAppeal && draft.action === "approve_appeal"
                                      ? `
                                        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#374151;margin-bottom:8px;cursor:pointer;">
                                          <input
                                            type="checkbox"
                                            data-lift-restriction="${escapeHtml(draftKey)}"
                                            ${draft.liftRestriction !== false ? "checked" : ""}
                                          />
                                          Lift video/account restriction on approval
                                        </label>
                                      `
                                      : ""
                                  }

                                  <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                                    ${
                                      showDuration
                                        ? `
                                          <select
                                            data-duration-select="${escapeHtml(draftKey)}"
                                            aria-label="Restriction duration"
                                            style="padding:8px 10px;border-radius:8px;border:1px solid #d1d5db;background:#fff;color:#111827;font-size:13px;"
                                          >
                                            ${DURATION_OPTIONS.map(
                                              (d) =>
                                                `<option value="${d.hours}" ${Number(draft.durationHours) === d.hours ? "selected" : ""}>${escapeHtml(d.label)}</option>`
                                            ).join("")}
                                          </select>
                                        `
                                        : ""
                                    }

                                    <input
                                      type="text"
                                      data-reason-input="${escapeHtml(draftKey)}"
                                      value="${escapeHtml(draft.reason)}"
                                      placeholder="Optional note / reason (visible to user)"
                                      style="flex:1;min-width:180px;padding:9px 11px;border-radius:8px;border:1px solid #d1d5db;background:#fff;color:#111827;font-size:13px;"
                                    />

                                    <button
                                      type="button"
                                      data-apply-action="${escapeHtml(draftKey)}"
                                      style="padding:9px 14px;border-radius:8px;border:0;background:${isBan ? "#dc2626" : "#111827"};color:#fff;font-size:13px;font-weight:600;cursor:pointer;"
                                    >
                                      ${isBan ? "Confirm Ban" : "Apply"}
                                    </button>
                                  </div>
                                </article>
                              `;
                            })
                            .join("")}
                        </div>
                      `
              }
            `
        }

        ${
          inspectModal
            ? `
              <div data-inspect-backdrop style="position:fixed;inset:0;z-index:9998;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;padding:16px;">
                <div style="width:100%;max-width:460px;max-height:82vh;overflow:auto;background:#fff;border-radius:16px;padding:16px;border:1px solid #e5e7eb;">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                    <strong>Account Context · <code>${escapeHtml(inspectModal.uid)}</code></strong>
                    <button type="button" data-close-inspect style="padding:4px 10px;border-radius:999px;border:1px solid #d1d5db;background:#f9fafb;cursor:pointer;">Close</button>
                  </div>
                  ${
                    inspectModal.loading
                      ? `<div style="padding:16px;color:#6b7280;">Loading account...</div>`
                      : inspectModal.error
                        ? `<div style="padding:12px;border-radius:10px;background:#fef2f2;color:#991b1b;">${escapeHtml(inspectModal.error)}</div>`
                        : `
                          <div style="font-size:13px;color:#111827;display:flex;flex-direction:column;gap:6px;">
                            <div><strong>Name:</strong> ${escapeHtml(inspectModal.data?.user?.name || "Member")}</div>
                            <div><strong>Handle:</strong> ${escapeHtml(inspectModal.data?.user?.handle || "-")}</div>
                            ${inspectModal.data?.user?.email ? `<div><strong>Email:</strong> ${escapeHtml(inspectModal.data.user.email)}</div>` : ""}
                            <div><strong>Bio:</strong> ${escapeHtml(inspectModal.data?.user?.bio || "-")}</div>
                            <div><strong>Strikes:</strong> ${escapeHtml(inspectModal.data?.moderation?.strikes ?? 0)} / 5</div>
                            <div><strong>Remaining before ban:</strong> ${escapeHtml(
                              inspectModal.data?.moderation?.remainingStrikes ??
                                Math.max(0, 5 - Number(inspectModal.data?.moderation?.strikes ?? 0))
                            )}</div>
                            <div><strong>Muted:</strong> ${inspectModal.data?.moderation?.isMuted ? `Yes (until ${escapeHtml(inspectModal.data.moderation.mutedUntil || "")})` : "No"}</div>
                            <div><strong>Banned:</strong> ${inspectModal.data?.moderation?.banned ? "Yes" : "No"}</div>
                            ${inspectModal.data?.fallbackPublicOnly ? `<div style="font-size:11px;color:#6b7280;">Showing public profile only (add <code>GET /api/admin/users/:uid</code> for strikes & history).</div>` : ""}
                          </div>
                        `
                  }
                </div>
              </div>
            `
            : ""
        }

        ${
          lightbox
            ? `
              <div data-lightbox style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.88);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;">
                <div style="width:100%;max-width:720px;display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;color:#fff;font-size:12px;">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(lightbox.label || "Media preview")}</span>
                  <div style="display:flex;gap:8px;">
                    ${
                      lightbox.error
                        ? `<button type="button" data-retry-lightbox style="padding:6px 12px;border-radius:999px;border:1px solid #93c5fd;background:#1d4ed8;color:#fff;font-weight:600;cursor:pointer;">Retry</button>`
                        : ""
                    }
                    <button type="button" data-close-lightbox style="padding:6px 14px;border-radius:999px;border:0;background:#fff;color:#111827;font-weight:600;cursor:pointer;">Close</button>
                  </div>
                </div>
                ${
                  lightbox.loading
                    ? `<div style="padding:24px;color:#e5e7eb;font-size:13px;">Loading media...</div>`
                    : lightbox.error
                      ? `<div style="width:100%;max-width:520px;padding:16px;border-radius:12px;background:#2a1018;border:1px solid #fb7185;color:#fecdd3;font-size:13px;white-space:pre-wrap;word-break:break-word;">${escapeHtml(lightbox.error)}</div>`
                      : lightbox.isVideo
                        ? `<video src="${escapeHtml(lightbox.url)}" controls autoplay playsinline style="max-width:100%;max-height:82vh;border-radius:12px;background:#000;"></video>`
                        : `<img src="${escapeHtml(lightbox.url)}" alt="Proof" style="max-width:100%;max-height:82vh;object-fit:contain;border-radius:12px;" />`
                }
              </div>
            `
            : ""
        }
      </section>
    `;

    container.querySelector("[data-refresh]")?.addEventListener("click", load);
    container.querySelector("[data-toggle-creator]")?.addEventListener("click", () => {
      creatorMode = !creatorMode;
      paint();
    });
    container.querySelector("[data-create-video]")?.addEventListener("click", () => {
      if (typeof onOpenCreateVideo === "function") onOpenCreateVideo();
    });

    container.querySelectorAll("[data-copy-text]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const val = btn.getAttribute("data-copy-text") || "";
        if (!val) return;
        try {
          await navigator.clipboard?.writeText(val);
          toast(`Copied ${val}`);
        } catch {
          toast(val);
        }
      });
    });

    container.querySelectorAll("[data-inspect-user]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.getAttribute("data-inspect-user") || "";
        inspectModal = { uid, loading: true, error: "", data: null };
        paint();
        try {
          const data = await fetchUserInspection(uid, resolveToken(sessionToken));
          inspectModal = { uid, loading: false, error: "", data };
        } catch (err) {
          inspectModal = { uid, loading: false, error: err?.message || "Failed to load user.", data: null };
        }
        paint();
      });
    });
    container.querySelector("[data-close-inspect]")?.addEventListener("click", () => {
      inspectModal = null;
      paint();
    });

    container.querySelectorAll("[data-view-proof]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const draftKey = btn.getAttribute("data-view-proof") || "";
        const item = reports.find((r) => getItemDraftKey(r) === draftKey);
        const media = item ? resolveReportMedia(item) : null;
        await openProof(media);
      });
    });
    container.querySelector("[data-retry-lightbox]")?.addEventListener("click", async () => {
      const currentMedia = lightbox?.media;
      if (!currentMedia) return;
      const key =
        currentMedia.cacheKey ||
        `key:${currentMedia.key || extractMediaKeyFromUrl(currentMedia.url)}`;
      if (key) mediaCache.delete(key);
      await openProof(currentMedia);
    });
    container.querySelector("[data-close-lightbox]")?.addEventListener("click", () => {
      lightbox = null;
      paint();
    });

    const form = container.querySelector("[data-add-admin]");
    const input = /** @type {HTMLInputElement | null} */ (container.querySelector("[data-invite-input]"));
    input?.addEventListener("input", (e) => {
      inviteEmail = /** @type {HTMLInputElement} */ (e.target).value;
    });
    input?.addEventListener("focus", () => setBodyEditingState(true));
    input?.addEventListener("blur", () => {
      setTimeout(() => {
        if (!container.contains(document.activeElement) || !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName || "")) {
          setBodyEditingState(false);
        }
      }, 120);
    });
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await addAdminByEmail(inviteEmail, resolveToken(sessionToken));
        toast(`Added ${normalizeEmail(inviteEmail)} as admin.`);
        inviteEmail = "";
        paint();
      } catch (err) {
        toast(err?.message || "Could not add admin.");
      }
    });

    container.querySelectorAll("[data-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeStatus = btn.getAttribute("data-status") || "open";
        load();
      });
    });

    container.querySelectorAll("[data-appeal-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        appealFilter = btn.getAttribute("data-appeal-filter") || "open";
        load();
      });
    });

    container.querySelectorAll("[data-pick-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-pick-action") || "";
        const val = btn.getAttribute("data-action-value") || "";
        const item = reports.find((it) => getItemDraftKey(it) === key);
        if (!item || !val) return;
        getDraft(item).action = val;
        paint(key);
      });
    });

    container.querySelectorAll("[data-lift-restriction]").forEach((chk) => {
      chk.addEventListener("change", (e) => {
        const key = chk.getAttribute("data-lift-restriction") || "";
        const item = reports.find((it) => getItemDraftKey(it) === key);
        if (!item) return;
        getDraft(item).liftRestriction = Boolean(/** @type {HTMLInputElement} */ (e.target).checked);
      });
    });

    container.querySelectorAll("[data-duration-select]").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const key = sel.getAttribute("data-duration-select") || "";
        const item = reports.find((it) => getItemDraftKey(it) === key);
        if (!item) return;
        const draft = getDraft(item);
        draft.durationHours = Number(/** @type {HTMLSelectElement} */ (e.target).value);
      });
    });

    container.querySelectorAll("[data-reason-input]").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const key = inp.getAttribute("data-reason-input") || "";
        activeDraftKey = key;
        const item = reports.find((it) => getItemDraftKey(it) === key);
        if (!item) return;
        const draft = getDraft(item);
        draft.reason = /** @type {HTMLInputElement} */ (e.target).value;
      });
      inp.addEventListener("focus", () => {
        const key = inp.getAttribute("data-reason-input") || "";
        activeDraftKey = key;
        setBodyEditingState(true);
        setTimeout(() => {
          inp.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 260);
      });
      inp.addEventListener("blur", () => {
        setTimeout(() => {
          if (!container.contains(document.activeElement) || !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName || "")) {
            setBodyEditingState(false);
          }
        }, 120);
      });
    });

    container.querySelectorAll("[data-apply-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const key = btn.getAttribute("data-apply-action") || "";
        const item = reports.find((it) => getItemDraftKey(it) === key);
        if (!item) return;

        const draft = getDraft(item);
        const payload = buildActionPayload({
          item,
          action: draft.action,
          durationHours: draft.durationHours,
          reason: draft.reason,
          liftRestriction: draft.liftRestriction
        });

        if (draft.action === "warn_user" && !payload.targetUserId) {
          const msg = "Cannot issue warning: no target user ID on this report.";
          error = msg;
          toast(msg);
          paint();
          return;
        }

        if (draft.action === "ban_user") {
          const commentPreview = extractCommentText(item);
          const ok =
            typeof window === "undefined" ||
            window.confirm(
              `Permanently ban ${payload.targetUserId || "this account"} for report ${item.id}?${
                commentPreview ? `\nComment: "${commentPreview}"` : ""
              }\nConsider a temporary restriction first.`
            );
          if (!ok) return;
        }

        /** @type {HTMLButtonElement} */ (btn).disabled = true;
        const token = resolveToken(sessionToken);
        try {
          await sendAdminAction(payload, token);
          drafts.delete(key);
          if (activeDraftKey === key) activeDraftKey = "";
          setBodyEditingState(false);
          toast(`Applied: ${draft.action.replace(/_/g, " ")}.`);
          await load();
          if (inspectModal?.uid) {
            try {
              const data = await fetchUserInspection(inspectModal.uid, token);
              inspectModal = { uid: inspectModal.uid, loading: false, error: "", data };
              paint();
            } catch {
              // Keep existing modal state if refresh fails
            }
          }
        } catch (err) {
          error = err?.message || "Action failed.";
          toast(error);
          paint();
        }
      });
    });

    if (restoreFocusKey) {
      const target = /** @type {HTMLInputElement | null} */ (
        container.querySelector(`[data-reason-input="${CSS.escape(restoreFocusKey)}"]`)
      );
      if (target && activeDraftKey === restoreFocusKey) {
        target.focus({ preventScroll: true });
      }
    }
  };

  const load = async () => {
    const seq = ++loadSeq;
    loading = true;
    error = "";
    paint();
    try {
      const token = resolveToken(sessionToken);
      const items = await getAdminReports(activeStatus, token, appealFilter);
      if (seq !== loadSeq) return;
      clearMediaCache();
      reports = items;
      loading = false;
      paint();
    } catch (err) {
      if (seq !== loadSeq) return;
      error = err?.message || "Unable to load items.";
      reports = [];
      loading = false;
      paint();
    }
  };

  await load();
  return true;
}

export async function mountAdmin(container, ctx = {}) {
  if (!container) return false;
  const session = ctx?.currentUser || {};
  const email = session.email || ctx?.email || "";
  const sessionToken = resolveToken(session.token || ctx?.sessionToken || "");

  const mounted = await renderAdminProfilePanel({
    container,
    email,
    sessionToken,
    onOpenCreateVideo: ctx?.onOpenCreateVideo,
    onToast: ctx?.onToast
  });

  if (!mounted) {
    container.innerHTML = `
      <section style="padding:20px;border-radius:16px;background:#fff;border:1px solid #e5e7eb;text-align:center;">
        <div style="font-weight:700;font-size:16px;color:#111827;margin-bottom:6px;">Admin Access Required</div>
        <div style="font-size:13px;color:#6b7280;margin-bottom:14px;">Sign in with an authorized admin account to view reports.</div>
        ${
          typeof ctx?.onBack === "function"
            ? `<button type="button" data-admin-back style="padding:8px 16px;border-radius:999px;border:0;background:#111827;color:#fff;cursor:pointer;">Back</button>`
            : ""
        }
      </section>
    `;
    container.querySelector("[data-admin-back]")?.addEventListener("click", () => ctx.onBack());
  }

  return mounted;
}
