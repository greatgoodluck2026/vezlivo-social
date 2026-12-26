/* Lock feed swiping/shifting while comments are open */
html.vz-comments-open,
body.vz-comments-open,
body.vz-comments-open #app-view,
body.vz-comments-open .home-feed,
body.vz-comments-open .reels-feed,
body.vz-comments-open .reels-container,
body.vz-comments-open .reels-viewport {
  overflow: hidden !important;
  overscroll-behavior: none !important;
  scroll-snap-type: none !important;
  touch-action: none !important;
}

body.vz-comments-open #main-nav,
body.vz-comments-open .bottom-nav,
body.vz-comments-open .reel-rail,
body.vz-comments-open .reel-actions,
body.vz-comments-open .reel-right-rail {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}

/* Top-docked active video slot */
body.vz-comments-open .vz-active-reel-docked {
  position: fixed !important;
  top: var(--vz-vv-top, 0px) !important;
  left: 0 !important;
  right: 0 !important;
  height: var(--vz-video-dock-h, 34dvh) !important;
  z-index: 2147482999 !important;
  background: #000000 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  overflow: hidden !important;
  margin: 0 !important;
  padding: 0 !important;
  pointer-events: none !important;
}

body.vz-comments-open .vz-active-reel-docked video {
  width: 100% !important;
  height: 100% !important;
  object-fit: contain !important;
  background: #000000 !important;
}

/* Split-screen bottom drawer container */
.vz-comments-backdrop {
  position: fixed !important;
  left: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  top: calc(var(--vz-vv-top, 0px) + var(--vz-video-dock-h, 34dvh)) !important;
  z-index: 2147483000 !important;
  display: none;
  align-items: stretch;
  background: transparent !important;
  pointer-events: none;
}

.vz-comments-backdrop.open {
  display: flex !important;
  pointer-events: auto;
}

.vz-comments-sheet,
.vz-comments-sheet--reel {
  width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  display: flex !important;
  flex-direction: column !important;
  background: #ffffff !important;
  color: #111318 !important;
  border-top-left-radius: 20px !important;
  border-top-right-radius: 20px !important;
  box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.35) !important;
  overflow: hidden !important;
  position: relative;
  z-index: 2;
  pointer-events: auto;
  touch-action: pan-y;
}

.vz-comments-sheet::before {
  content: "";
  display: block;
  width: 44px;
  height: 4px;
  margin: 8px auto 2px;
  border-radius: 999px;
  background: #ef233c;
  flex-shrink: 0;
}

.vz-comments-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px 10px;
  border-bottom: 1px solid #eceef2;
  flex-shrink: 0;
  position: relative;
  z-index: 5;
}

.comments-sheet-title {
  font-size: 17px;
  font-weight: 800;
  color: #111318;
}

.vz-comments-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.vz-comments-sort {
  border: 1px solid #e2e5ec;
  background: #f6f7f9;
  color: #111318;
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.comment-close-btn {
  width: 38px;
  height: 38px;
  border: none;
  background: transparent;
  color: #111318;
  font-size: 20px;
  font-weight: 700;
  cursor: pointer;
  touch-action: manipulation;
}

.vz-comments-list,
.vz-comments-sheet .comments-list {
  flex: 1 1 auto !important;
  min-height: 0 !important;
  overflow-y: auto !important;
  padding: 6px 14px 12px;
  background: #ffffff !important;
  -webkit-overflow-scrolling: touch;
}

.vz-comment-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid #f2f3f7;
}

.vz-comment-row--reply {
  margin-left: 24px;
}

/* Remove all profile pictures / avatars inside comments & composer */
.vz-comments-sheet .vz-comment-avatar,
.vz-comments-sheet .vz-comment-avatar img,
.vz-comments-sheet .vz-composer-avatar,
.vz-comments-sheet .vz-composer-avatar img {
  display: none !important;
}

.vz-comment-body {
  flex: 1;
  min-width: 0;
}

.vz-comment-user {
  font-size: 13px;
  font-weight: 800;
  color: #111318;
  line-height: 1.25;
}

.vz-comment-text {
  font-size: 14px;
  color: #1f2430;
  line-height: 1.35;
  margin-top: 2px;
  word-break: break-word;
}

.vz-comment-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
  font-size: 12px;
  color: #6b7280;
}

.vz-comment-reply-btn {
  border: none;
  background: transparent;
  color: #6b7280;
  font-size: 12px;
  font-weight: 700;
  padding: 0;
  cursor: pointer;
}

.vz-comment-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.vz-comment-like-btn {
  border: none;
  background: transparent;
  color: #ff1e42;
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.vz-comment-more-btn {
  border: none;
  background: transparent;
  color: #111318;
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
}

.vz-comments-bar,
.vz-comments-sheet .comment-form-row {
  flex-shrink: 0 !important;
  position: relative;
  z-index: 5;
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  padding: 8px 12px calc(8px + env(safe-area-inset-bottom, 0px)) !important;
  background: #ffffff !important;
  border-top: 1px solid #eceef2 !important;
}

.vz-comments-sheet .comment-input {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  height: 38px !important;
  border: none !important;
  border-radius: 999px !important;
  background: #eef0f4 !important;
  color: #111318 !important;
  padding: 0 14px !important;
  font-size: 14px !important;
  box-shadow: none !important;
  outline: none !important;
}

.vz-composer-icon-btn {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  color: #374151;
  font-size: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.vz-comments-sheet .comment-send-btn,
.vz-comments-send {
  width: 40px !important;
  height: 40px !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 999px !important;
  background: #ff1e42 !important;
  color: #ffffff !important;
  font-size: 16px !important;
  font-weight: 800 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  flex-shrink: 0 !important;
}
