// admin.js (frontend root — not under src/)
// Replaces the Profile "Videos" panel with a Reports & Moderation console for admins.

import {
  adminRequest,
  getBackendUrl,
  getStoredAuthToken,
  invalidateVideosCache,
  readStoredSession
} from "./platform.js";

const OWNER_EMAILS = new Set(["greatgoodluckp@gmail.com"]);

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

export async function getAdminReports(status = "open", sessionToken) {
  const data = await adminRequest(
    `/api/admin/reports?status=${encodeURIComponent(status)}`,
    { method: "GET", token: resolveToken(sessionToken) }
  );
  return Array.isArray(data?.reports) ? data.reports : [];
}

export async function sendAdminAction(payload, sessionToken) {
  const data = await adminRequest("/api/admin/actions", {
    method: "POST",
    token: resolveToken(sessionToken),
    body: payload
  });
  invalidateVideosCache();
  return data;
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
  if (
    /^https?:\/\//i.test(clean) ||
    clean.startsWith("/") ||
    /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(clean)
  ) {
    return clean;
  }
  return "";
}

function resolveReportMedia(report, token) {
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
      report?.video_url
  );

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
      ""
  )
    .trim()
    .replace(/^\/+/, "");

  const base = String(getBackendUrl?.() || "").trim().replace(/\/+$/, "");
  const proxyUrl =
    !directUrl && key && base
      ? `${base}/api/admin/media?key=${encodeURIComponent(key)}${
          token ? `&token=${encodeURIComponent(token)}` : ""
        }`
      : "";

  const url = directUrl || proxyUrl;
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
    (kindRaw === "video" ||
      /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(url) ||
      Boolean(report?.videoUrl || report?.video_url || report?.videoKey || report?.video_key));

  return { url, key, isVideo, isScreenshot };
}

export async function renderAdminProfilePanel({
  container,
  email,
  sessionToken,
  onOpenCreateVideo,
  onToast
}) {
  if (!container) return false;

  const resolvedToken = resolveToken(sessionToken);
  const allowed = await isAdminAccount(email, resolvedToken);
  if (!allowed) return false;

  let activeStatus = "open";
  let creatorMode = false;
  let reports = [];
  let loading = true;
  let error = "";
  let inviteEmail = "";
  let lightboxUrl = "";

  const toast = (msg) => {
    if (typeof onToast === "function") onToast(msg);
  };

  const paint = () => {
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
              <div style="display:flex;gap:8px;margin-bottom:12px;">
                ${["open", "resolved", "dismissed"]
                  .map(
                    (status) => `
                      <button type="button" data-status="${status}" style="padding:6px 12px;border-radius:999px;border:1px solid #d1d5db;background:${activeStatus === status ? "#111827" : "#fff"};color:${activeStatus === status ? "#fff" : "#374151"};font-size:13px;cursor:pointer;">
                        ${status[0].toUpperCase() + status.slice(1)}
                      </button>
                    `
                  )
                  .join("")}
              </div>

              ${
                loading
                  ? `<div style="padding:24px;text-align:center;color:#6b7280;">Loading reports...</div>`
                  : error
                    ? `<div style="padding:14px;border-radius:12px;background:#fef2f2;color:#991b1b;">${escapeHtml(error)}</div>`
                    : reports.length === 0
                      ? `<div style="padding:24px;text-align:center;color:#6b7280;">No ${escapeHtml(activeStatus)} reports.</div>`
                      : `
                        <div style="display:flex;flex-direction:column;gap:10px;">
                          ${reports
                            .map((r) => {
                              const media = resolveReportMedia(r, resolvedToken);
                              const badgeLabel = media.url
                                ? media.isScreenshot
                                  ? "Screenshot attached"
                                  : media.isVideo
                                    ? "Video attached"
                                    : "Media attached"
                                : "No screenshot proof";
                              const mediaBlock = media.url
                                ? media.isVideo
                                  ? `<video src="${escapeHtml(media.url)}" controls preload="metadata" playsinline style="width:100%;max-height:220px;border-radius:10px;background:#000;margin-bottom:8px;"></video>`
                                  : `
                                    <div style="margin-bottom:8px;">
                                      <img
                                        src="${escapeHtml(media.url)}"
                                        alt="User report screenshot"
                                        loading="lazy"
                                        data-zoom-src="${escapeHtml(media.url)}"
                                        style="width:100%;max-height:240px;object-fit:contain;border-radius:10px;background:#111827;cursor:zoom-in;"
                                      />
                                    </div>
                                  `
                                : `<div style="font-size:12px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;padding:6px 10px;border-radius:8px;margin-bottom:8px;">No screenshot proof attached — double-check before banning.</div>`;

                              return `
                                <article style="padding:12px;border:1px solid #e5e7eb;border-radius:12px;background:#fafafa;">
                                  <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;">
                                    <strong style="color:#111827;">${escapeHtml(r.reason || "Report")}</strong>
                                    <span style="font-size:12px;color:#6b7280;">${escapeHtml(r.status || "open")} · ${escapeHtml(badgeLabel)}</span>
                                  </div>
                                  <div style="font-size:13px;color:#374151;margin-bottom:8px;">
                                    Post: <code>${escapeHtml(r.post_id || r.postId || "")}</code>
                                    ${media.key ? ` · R2: <code>${escapeHtml(media.key)}</code>` : ""}
                                    ${r.details ? `— ${escapeHtml(r.details)}` : ""}
                                  </div>
                                  ${mediaBlock}
                                  <div style="display:flex;flex-wrap:wrap;gap:6px;">
                                    <button type="button" data-action="resolve" data-report-id="${escapeHtml(r.id)}" style="padding:5px 10px;border-radius:8px;border:0;background:#059669;color:#fff;font-size:12px;cursor:pointer;">Resolve</button>
                                    <button type="button" data-action="dismiss" data-report-id="${escapeHtml(r.id)}" style="padding:5px 10px;border-radius:8px;border:1px solid #d1d5db;background:#fff;color:#374151;font-size:12px;cursor:pointer;">Dismiss</button>
                                    <button type="button" data-action="delete_post" data-report-id="${escapeHtml(r.id)}" data-post-id="${escapeHtml(r.post_id || r.postId || "")}" style="padding:5px 10px;border-radius:8px;border:0;background:#dc2626;color:#fff;font-size:12px;cursor:pointer;">Delete Post</button>
                                    <button type="button" data-action="ban_user" data-report-id="${escapeHtml(r.id)}" data-user-id="${escapeHtml(r.target_user_id || r.targetUserId || "")}" style="padding:5px 10px;border-radius:8px;border:0;background:#111827;color:#fff;font-size:12px;cursor:pointer;">Ban User</button>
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
          lightboxUrl
            ? `
              <div data-lightbox style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.88);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;">
                <button type="button" data-close-lightbox style="align-self:flex-end;margin-bottom:10px;padding:6px 14px;border-radius:999px;border:0;background:#fff;color:#111827;font-weight:600;cursor:pointer;">Close</button>
                <img src="${escapeHtml(lightboxUrl)}" alt="Expanded screenshot proof" style="max-width:100%;max-height:82vh;object-fit:contain;border-radius:12px;" />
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

    container.querySelectorAll("[data-zoom-src]").forEach((img) => {
      img.addEventListener("click", () => {
        lightboxUrl = img.getAttribute("data-zoom-src") || "";
        paint();
      });
    });
    container.querySelector("[data-close-lightbox]")?.addEventListener("click", () => {
      lightboxUrl = "";
      paint();
    });

    const form = container.querySelector("[data-add-admin]");
    const input = /** @type {HTMLInputElement | null} */ (container.querySelector("[data-invite-input]"));
    input?.addEventListener("input", (e) => {
      inviteEmail = /** @type {HTMLInputElement} */ (e.target).value;
    });
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await addAdminByEmail(inviteEmail, resolvedToken);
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

    container.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        /** @type {HTMLButtonElement} */ (btn).disabled = true;
        try {
          await sendAdminAction(
            {
              reportId: btn.getAttribute("data-report-id"),
              action: btn.getAttribute("data-action"),
              postId: btn.getAttribute("data-post-id") || undefined,
              targetUserId: btn.getAttribute("data-user-id") || undefined
            },
            resolvedToken
          );
          toast("Action applied.");
          await load();
        } catch (err) {
          error = err?.message || "Action failed.";
          toast(error);
          paint();
        }
      });
    });
  };

  const load = async () => {
    loading = true;
    error = "";
    paint();
    try {
      reports = await getAdminReports(activeStatus, resolvedToken);
    } catch (err) {
      error = err?.message || "Unable to load reports.";
      reports = [];
    } finally {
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
