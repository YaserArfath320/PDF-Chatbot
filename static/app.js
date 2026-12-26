(() => {
  "use strict";

  const PDFJS_WORKER_SRC =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
  }

  if (window.marked) {
    window.marked.setOptions({ gfm: true, breaks: true });
  }

  const STORAGE_KEYS = {
    rightWidth: "pdf_ai_right_width",
    leftCollapsed: "pdf_ai_left_collapsed",
    rightCollapsed: "pdf_ai_right_collapsed",
    theme: "pdf_ai_theme",
  };

  const state = {
    status: null,
    settings: { model: "openai/gpt-oss-20b", temperature: 0.0, top_k: 4 },
    documents: [],
    conversations: [],
    activeConvId: null,
    activeDocId: null,
    isUploading: false,
    isSending: false,
    renameConvId: null,
    pendingPromptAfterUpload: null,

    // PDF viewer state
    pdfDoc: null,
    pdfLoadedDocId: null,
    pdfPage: 1,
    pdfTotalPages: 0,
    pdfScale: 1.0,
    pdfRenderTask: null,
    pdfUsingFallback: false,
    fsScale: 1.25,
    fsRenderTask: null,
  };

  const $ = (id) => document.getElementById(id);

  const el = {
    appShell: $("appShell"),
    drawerBackdrop: $("drawerBackdrop"),
    sidebarLeft: $("sidebarLeft"),
    sidebarRight: $("sidebarRight"),
    resizeHandle: $("resizeHandle"),

    brandBtn: $("brandBtn"),
    collapseLeftBtn: $("collapseLeftBtn"),
    toggleLeftBtn: $("toggleLeftBtn"),
    toggleRightBtn: $("toggleRightBtn"),
    collapseRightBtn: $("collapseRightBtn"),

    newChatBtn: $("newChatBtn"),
    sidebarUploadBtn: $("sidebarUploadBtn"),
    convCount: $("convCount"),
    docCount: $("docCount"),
    conversationsList: $("conversationsList"),
    documentsList: $("documentsList"),
    openSettingsBtn: $("openSettingsBtn"),
    profileSettingsBtn: $("profileSettingsBtn"),
    apiStatusPill: $("apiStatusPill"),

    topbarTitle: $("topbarTitle"),
    activeDocPill: $("activeDocPill"),
    activeDocPillName: $("activeDocPillName"),
    activeDocPillBadge: $("activeDocPillBadge"),
    modelChipBtn: $("modelChipBtn"),
    modelChipText: $("modelChipText"),
    themeToggleBtn: $("themeToggleBtn"),
    configBanner: $("configBanner"),

    chatScroll: $("chatScroll"),
    welcomeScreen: $("welcomeScreen"),
    dropzone: $("dropzone"),
    dropzoneDefault: $("dropzoneDefault"),
    dropzoneUploading: $("dropzoneUploading"),
    uploadFilename: $("uploadFilename"),
    uploadStage: $("uploadStage"),
    uploadProgressBar: $("uploadProgressBar"),
    welcomeFileCard: $("welcomeFileCard"),
    welcomeFileName: $("welcomeFileName"),
    welcomeFileMeta: $("welcomeFileMeta"),
    welcomeChangePdfBtn: $("welcomeChangePdfBtn"),
    promptGrid: $("promptGrid"),
    messagesContainer: $("messagesContainer"),

    composerBox: $("composerBox"),
    attachPdfBtn: $("attachPdfBtn"),
    chatInput: $("chatInput"),
    sendBtn: $("sendBtn"),
    composerDocHint: $("composerDocHint"),
    fileInput: $("fileInput"),

    viewerFilename: $("viewerFilename"),
    viewerDownloadBtn: $("viewerDownloadBtn"),
    viewerFullscreenBtn: $("viewerFullscreenBtn"),
    prevPageBtn: $("prevPageBtn"),
    nextPageBtn: $("nextPageBtn"),
    pageInput: $("pageInput"),
    pageTotal: $("pageTotal"),
    zoomOutBtn: $("zoomOutBtn"),
    zoomInBtn: $("zoomInBtn"),
    zoomLabel: $("zoomLabel"),
    fitWidthBtn: $("fitWidthBtn"),
    viewerStage: $("viewerStage"),
    viewerEmpty: $("viewerEmpty"),
    viewerSkeleton: $("viewerSkeleton"),
    viewerCanvasWrap: $("viewerCanvasWrap"),
    pdfCanvas: $("pdfCanvas"),
    pdfFallbackFrame: $("pdfFallbackFrame"),
    viewerUploadBtn: $("viewerUploadBtn"),

    fullscreenModal: $("fullscreenModal"),
    fsFilename: $("fsFilename"),
    fsPrevBtn: $("fsPrevBtn"),
    fsNextBtn: $("fsNextBtn"),
    fsPageText: $("fsPageText"),
    fsZoomOutBtn: $("fsZoomOutBtn"),
    fsZoomInBtn: $("fsZoomInBtn"),
    fsZoomLabel: $("fsZoomLabel"),
    closeFullscreenBtn: $("closeFullscreenBtn"),
    fsStage: $("fsStage"),
    fsCanvas: $("fsCanvas"),

    settingsModal: $("settingsModal"),
    closeSettingsBtn: $("closeSettingsBtn"),
    cancelSettingsBtn: $("cancelSettingsBtn"),
    saveSettingsBtn: $("saveSettingsBtn"),
    settingsApiSub: $("settingsApiSub"),
    settingsApiBadge: $("settingsApiBadge"),
    settingsModelSelect: $("settingsModelSelect"),
    settingsTempInput: $("settingsTempInput"),
    settingsTopKInput: $("settingsTopKInput"),
    tempValue: $("tempValue"),
    topKValue: $("topKValue"),

    renameModal: $("renameModal"),
    renameInput: $("renameInput"),
    closeRenameBtn: $("closeRenameBtn"),
    cancelRenameBtn: $("cancelRenameBtn"),
    confirmRenameBtn: $("confirmRenameBtn"),

    toastContainer: $("toastContainer"),
  };

  /* ==================== HELPERS ==================== */
  function refreshIcons(root) {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons({ root: root || document });
    }
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const val = bytes / Math.pow(1024, i);
    return `${val < 10 && i > 0 ? val.toFixed(1) : Math.round(val)} ${units[i]}`;
  }

  function formatRelativeTime(iso) {
    if (!iso) return "";
    const diff = Math.max(0, Date.now() - new Date(iso).getTime());
    const min = Math.floor(diff / 60000);
    if (min < 1) return "Just now";
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day}d ago`;
    return new Date(iso).toLocaleDateString();
  }

  function getDoc(docId) {
    return state.documents.find((d) => d.id === docId) || null;
  }

  function getConv(convId) {
    return state.conversations.find((c) => c.id === convId) || null;
  }

  function showToast(message, type = "info", duration = 3600) {
    const iconName =
      type === "success"
        ? "check-circle-2"
        : type === "error"
        ? "alert-circle"
        : "info";

    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.innerHTML = `<i data-lucide="${iconName}"></i><span>${escapeHtml(message)}</span>`;
    el.toastContainer.appendChild(toast);
    refreshIcons(toast);

    setTimeout(() => {
      toast.classList.add("leaving");
      setTimeout(() => toast.remove(), 220);
    }, duration);
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, options);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const msg = (data && data.error) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function isCompactViewport() {
    return window.innerWidth <= 1120;
  }

  function isMobileViewport() {
    return window.innerWidth <= 820;
  }

  /* ==================== THEME ==================== */
  function getCurrentTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark"
      ? "dark"
      : "light";
  }

  function applyTheme(theme, persist = true) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEYS.theme, next);
      } catch {}
    }
    if (el.themeToggleBtn) {
      const iconName = next === "dark" ? "sun" : "moon";
      el.themeToggleBtn.innerHTML = `<i data-lucide="${iconName}"></i>`;
      el.themeToggleBtn.title =
        next === "dark" ? "Switch to light theme" : "Switch to dark theme";
      el.themeToggleBtn.setAttribute("aria-label", el.themeToggleBtn.title);
      refreshIcons(el.themeToggleBtn);
    }
  }

  /* ==================== LAYOUT & DRAWERS ==================== */
  function syncBackdrop() {
    const leftOpen = !el.appShell.classList.contains("left-collapsed");
    const rightOpen = !el.appShell.classList.contains("right-collapsed");
    const show =
      (isMobileViewport() && leftOpen) || (isCompactViewport() && rightOpen);
    el.drawerBackdrop.classList.toggle("visible", show);
  }

  function setLeftCollapsed(collapsed, persist = true) {
    el.appShell.classList.toggle("left-collapsed", collapsed);
    el.toggleLeftBtn.classList.toggle("active", !collapsed && !isMobileViewport());
    if (persist && !isMobileViewport()) {
      localStorage.setItem(STORAGE_KEYS.leftCollapsed, collapsed ? "1" : "0");
    }
    syncBackdrop();
  }

  function setRightCollapsed(collapsed, persist = true) {
    el.appShell.classList.toggle("right-collapsed", collapsed);
    el.toggleRightBtn.classList.toggle("active", !collapsed && !isCompactViewport());
    if (persist && !isCompactViewport()) {
      localStorage.setItem(STORAGE_KEYS.rightCollapsed, collapsed ? "1" : "0");
    }
    syncBackdrop();
    if (!collapsed && state.pdfDoc && !state.pdfUsingFallback) {
      setTimeout(() => renderPdfPage(state.pdfPage), 280);
    }
  }

  function initLayoutState() {
    const savedWidth = localStorage.getItem(STORAGE_KEYS.rightWidth);
    if (savedWidth) {
      const px = parseInt(savedWidth, 10);
      if (Number.isFinite(px) && px >= 300 && px <= window.innerWidth * 0.65) {
        el.sidebarRight.style.width = `${px}px`;
      }
    }

    if (isMobileViewport()) {
      setLeftCollapsed(true, false);
      setRightCollapsed(true, false);
    } else if (isCompactViewport()) {
      setLeftCollapsed(localStorage.getItem(STORAGE_KEYS.leftCollapsed) === "1", false);
      setRightCollapsed(true, false);
    } else {
      setLeftCollapsed(localStorage.getItem(STORAGE_KEYS.leftCollapsed) === "1", false);
      setRightCollapsed(localStorage.getItem(STORAGE_KEYS.rightCollapsed) === "1", false);
    }
  }

  function initResizer() {
    let dragging = false;

    el.resizeHandle.addEventListener("pointerdown", (e) => {
      if (isCompactViewport()) return;
      dragging = true;
      el.resizeHandle.classList.add("dragging");
      el.appShell.classList.add("right-resizing");
      el.resizeHandle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    el.resizeHandle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const minW = 300;
      const maxW = Math.min(Math.round(window.innerWidth * 0.65), window.innerWidth - 360);
      const nextW = Math.max(minW, Math.min(maxW, window.innerWidth - e.clientX));
      el.sidebarRight.style.width = `${nextW}px`;
    });

    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      el.resizeHandle.classList.remove("dragging");
      el.appShell.classList.remove("right-resizing");
      const width = Math.round(el.sidebarRight.getBoundingClientRect().width);
      localStorage.setItem(STORAGE_KEYS.rightWidth, String(width));
      if (state.pdfDoc && !state.pdfUsingFallback) {
        renderPdfPage(state.pdfPage);
      }
    };

    el.resizeHandle.addEventListener("pointerup", stopDrag);
    el.resizeHandle.addEventListener("pointercancel", stopDrag);
  }

  /* ==================== RENDERING ==================== */
  function renderStatus() {
    const status = state.status;
    if (!status) return;
    const ok = Boolean(status.configured);
    el.apiStatusPill.classList.toggle("online", ok);
    el.apiStatusPill.classList.toggle("offline", !ok);
    el.apiStatusPill.innerHTML = `<span class="status-dot"></span>${
      ok ? "Groq Connected" : "API Key Missing"
    }`;
    el.configBanner.classList.toggle("hidden", ok);

    const modelId = state.settings.model || status.model || status.default_model;
    const shortLabel = modelId.includes("/") ? modelId.split("/")[1] : modelId;
    el.modelChipText.textContent = shortLabel;
    el.modelChipBtn.title = `Active model: ${modelId} (click to change)`;
  }

  function renderConversations() {
    el.convCount.textContent = String(state.conversations.length);
    if (!state.conversations.length) {
      el.conversationsList.innerHTML =
        `<div class="sidebar-empty">No conversations yet. Ask a question to begin.</div>`;
      return;
    }

    el.conversationsList.innerHTML = state.conversations
      .map((conv) => {
        const doc = getDoc(conv.doc_id);
        const active = conv.id === state.activeConvId ? "active" : "";
        const subParts = [];
        if (doc) subParts.push(doc.name);
        subParts.push(formatRelativeTime(conv.updated_at));
        return `
          <div class="conv-item ${active}" data-conv-id="${escapeHtml(conv.id)}" role="button" tabindex="0">
            <i class="conv-icon" data-lucide="message-square"></i>
            <div class="conv-meta">
              <span class="conv-title">${escapeHtml(conv.title || "New Chat")}</span>
              <span class="conv-sub">${escapeHtml(subParts.join(" · "))}</span>
            </div>
            <div class="item-actions">
              <button class="item-action-btn" data-action="rename-conv" data-conv-id="${escapeHtml(conv.id)}" title="Rename" aria-label="Rename conversation">
                <i data-lucide="pencil"></i>
              </button>
              <button class="item-action-btn danger" data-action="delete-conv" data-conv-id="${escapeHtml(conv.id)}" title="Delete" aria-label="Delete conversation">
                <i data-lucide="trash-2"></i>
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    refreshIcons(el.conversationsList);
  }

  function renderDocuments() {
    el.docCount.textContent = String(state.documents.length);
    if (!state.documents.length) {
      el.documentsList.innerHTML =
        `<div class="sidebar-empty">Uploaded PDFs will appear here.</div>`;
      return;
    }

    el.documentsList.innerHTML = state.documents
      .map((doc) => {
        const active = doc.id === state.activeDocId ? "active" : "";
        const pages = doc.pages === 1 ? "1 page" : `${doc.pages} pages`;
        return `
          <div class="doc-item ${active}" data-doc-id="${escapeHtml(doc.id)}" role="button" tabindex="0">
            <div class="doc-thumb">
              <i data-lucide="file-text"></i>
            </div>
            <div class="doc-info">
              <span class="doc-name" title="${escapeHtml(doc.name)}">${escapeHtml(doc.name)}</span>
              <span class="doc-meta-row">
                <span>${escapeHtml(formatBytes(doc.size))}</span>
                <span>·</span>
                <span>${escapeHtml(pages)}</span>
              </span>
            </div>
            <div class="item-actions">
              <button class="item-action-btn danger" data-action="delete-doc" data-doc-id="${escapeHtml(doc.id)}" title="Remove PDF" aria-label="Remove PDF">
                <i data-lucide="trash-2"></i>
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    refreshIcons(el.documentsList);
  }

  function renderTopbarAndComposer() {
    const conv = getConv(state.activeConvId);
    const doc = getDoc(state.activeDocId);

    el.topbarTitle.textContent = conv ? conv.title || "New Chat" : "New Chat";

    if (doc) {
      el.activeDocPill.classList.remove("hidden");
      el.activeDocPillName.textContent = doc.name;
      el.activeDocPillBadge.textContent = "Ready";
      el.composerDocHint.textContent = `Asking ${doc.name} · ${doc.pages} ${
        doc.pages === 1 ? "page" : "pages"
      }`;
    } else {
      el.activeDocPill.classList.add("hidden");
      el.composerDocHint.textContent =
        "No PDF selected — upload one to start chatting";
    }

    // Welcome active file card
    if (doc && !state.isUploading) {
      el.welcomeFileCard.classList.remove("hidden");
      el.welcomeFileName.textContent = doc.name;
      el.welcomeFileMeta.textContent = `${formatBytes(doc.size)} · ${doc.pages} ${
        doc.pages === 1 ? "page" : "pages"
      } · ${doc.chunks} indexed chunks`;
      el.dropzone.classList.add("hidden");
    } else {
      el.welcomeFileCard.classList.add("hidden");
      el.dropzone.classList.remove("hidden");
    }

    updateSendButton();
  }

  function renderMarkdownHtml(text) {
    let rawHtml = "";
    if (window.marked) {
      rawHtml = window.marked.parse(text || "");
    } else {
      rawHtml = `<p>${escapeHtml(text || "").replace(/\n/g, "<br>")}</p>`;
    }

    const cleanHtml = window.DOMPurify
      ? window.DOMPurify.sanitize(rawHtml, { USE_PROFILES: { html: true } })
      : escapeHtml(text || "").replace(/\n/g, "<br>");

    const temp = document.createElement("div");
    temp.innerHTML = cleanHtml;

    // Wrap code blocks with sleek header + copy button
    temp.querySelectorAll("pre").forEach((pre) => {
      const code = pre.querySelector("code");
      const langClass = code
        ? Array.from(code.classList).find((c) => c.startsWith("language-"))
        : null;
      const lang = langClass ? langClass.replace("language-", "") : "code";

      const wrap = document.createElement("div");
      wrap.className = "code-block-wrap";

      const head = document.createElement("div");
      head.className = "code-block-head";
      head.innerHTML = `
        <span>${escapeHtml(lang)}</span>
        <button class="copy-code-btn" type="button" data-copy-code>
          <i data-lucide="copy"></i>
          <span>Copy</span>
        </button>
      `;

      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(head);
      wrap.appendChild(pre);
    });

    return temp.innerHTML;
  }

  function buildMessageElement(msg) {
    const row = document.createElement("div");
    row.className = `msg-row ${msg.role}`;

    if (msg.role === "user") {
      row.innerHTML = `<div class="user-bubble">${escapeHtml(msg.content)}</div>`;
      return row;
    }

    const sources = Array.isArray(msg.sources) ? msg.sources : [];
    const sourcesHtml = sources.length
      ? `
        <button class="meta-btn" type="button" data-toggle-sources>
          <i data-lucide="book-open"></i>
          <span>Sources (${sources.length})</span>
        </button>
      `
      : "";

    const drawerHtml = sources.length
      ? `
        <div class="sources-drawer hidden">
          ${sources
            .map(
              (s) => `
                <div class="source-item">
                  <div class="source-label">Excerpt ${escapeHtml(s.index)}</div>
                  <div>${escapeHtml(s.preview)}${s.preview.length >= 260 ? "..." : ""}</div>
                </div>
              `
            )
            .join("")}
        </div>
      `
      : "";

    row.innerHTML = `
      <div class="assistant-avatar" aria-hidden="true">
        <i data-lucide="sparkles"></i>
      </div>
      <div class="assistant-body">
        <div class="assistant-card">
          <div class="markdown">${renderMarkdownHtml(msg.content)}</div>
        </div>
        <div class="assistant-meta">
          <button class="meta-btn" type="button" data-copy-msg>
            <i data-lucide="copy"></i>
            <span>Copy</span>
          </button>
          ${sourcesHtml}
        </div>
        ${drawerHtml}
      </div>
    `;

    const copyBtn = row.querySelector("[data-copy-msg]");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(msg.content);
          copyBtn.querySelector("span").textContent = "Copied";
          showToast("Response copied to clipboard", "success", 2000);
          setTimeout(() => {
            copyBtn.querySelector("span").textContent = "Copy";
          }, 1600);
        } catch {
          showToast("Could not copy text", "error");
        }
      });
    }

    const toggleSourcesBtn = row.querySelector("[data-toggle-sources]");
    const drawer = row.querySelector(".sources-drawer");
    if (toggleSourcesBtn && drawer) {
      toggleSourcesBtn.addEventListener("click", () => {
        drawer.classList.toggle("hidden");
      });
    }

    row.querySelectorAll("[data-copy-code]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const codeEl = btn.closest(".code-block-wrap").querySelector("code");
        if (!codeEl) return;
        try {
          await navigator.clipboard.writeText(codeEl.textContent);
          btn.querySelector("span").textContent = "Copied";
          setTimeout(() => {
            btn.querySelector("span").textContent = "Copy";
          }, 1500);
        } catch {
          showToast("Could not copy code", "error");
        }
      });
    });

    return row;
  }

  function appendTypingIndicator() {
    const row = document.createElement("div");
    row.className = "msg-row assistant";
    row.id = "typingIndicator";
    row.innerHTML = `
      <div class="assistant-avatar" aria-hidden="true">
        <i data-lucide="sparkles"></i>
      </div>
      <div class="assistant-body">
        <div class="typing-card">
          <div class="typing-head">
            <span class="typing-dots"><span></span><span></span><span></span></span>
            <span>Analyzing document...</span>
          </div>
          <div class="skeleton-line w-90"></div>
          <div class="skeleton-line w-65"></div>
        </div>
      </div>
    `;
    el.messagesContainer.appendChild(row);
    refreshIcons(row);
    scrollChatToBottom();
  }

  function removeTypingIndicator() {
    const existing = document.getElementById("typingIndicator");
    if (existing) existing.remove();
  }

  function renderChatArea() {
    const conv = getConv(state.activeConvId);
    const messages = conv && Array.isArray(conv.messages) ? conv.messages : [];

    if (!messages.length && !state.isSending) {
      el.welcomeScreen.classList.remove("hidden");
      el.messagesContainer.classList.add("hidden");
      el.messagesContainer.innerHTML = "";
    } else {
      el.welcomeScreen.classList.add("hidden");
      el.messagesContainer.classList.remove("hidden");
      el.messagesContainer.innerHTML = "";
      messages.forEach((msg) => {
        el.messagesContainer.appendChild(buildMessageElement(msg));
      });
      refreshIcons(el.messagesContainer);
      scrollChatToBottom();
    }
  }

  function scrollChatToBottom() {
    requestAnimationFrame(() => {
      el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
    });
  }

  function renderAll() {
    renderStatus();
    renderConversations();
    renderDocuments();
    renderTopbarAndComposer();
    renderChatArea();
  }

  function updateSendButton() {
    const hasText = el.chatInput.value.trim().length > 0;
    el.sendBtn.disabled = state.isSending || state.isUploading || !hasText;
  }

  function autoResizeTextarea() {
    el.chatInput.style.height = "auto";
    el.chatInput.style.height = `${Math.min(el.chatInput.scrollHeight, 160)}px`;
    updateSendButton();
  }

  /* ==================== PDF VIEWER ==================== */
  function setViewerControlsEnabled(enabled) {
    const btns = [
      el.viewerDownloadBtn,
      el.viewerFullscreenBtn,
      el.prevPageBtn,
      el.nextPageBtn,
      el.pageInput,
      el.zoomOutBtn,
      el.zoomInBtn,
      el.fitWidthBtn,
    ];
    btns.forEach((b) => {
      b.disabled = !enabled;
    });
  }

  function updateViewerToolbar() {
    const hasPdf = Boolean(state.pdfDoc) && !state.pdfUsingFallback;
    setViewerControlsEnabled(Boolean(getDoc(state.activeDocId)));

    if (!hasPdf) {
      el.prevPageBtn.disabled = true;
      el.nextPageBtn.disabled = true;
      el.pageInput.disabled = true;
      el.zoomOutBtn.disabled = true;
      el.zoomInBtn.disabled = true;
      el.fitWidthBtn.disabled = true;
      el.viewerFullscreenBtn.disabled = !getDoc(state.activeDocId);
      el.pageTotal.textContent = "/ 0";
      el.zoomLabel.textContent = "100%";
      return;
    }

    el.pageInput.value = String(state.pdfPage);
    el.pageInput.max = String(state.pdfTotalPages);
    el.pageTotal.textContent = `/ ${state.pdfTotalPages}`;
    el.prevPageBtn.disabled = state.pdfPage <= 1;
    el.nextPageBtn.disabled = state.pdfPage >= state.pdfTotalPages;
    el.zoomLabel.textContent = `${Math.round(state.pdfScale * 100)}%`;
    el.zoomOutBtn.disabled = state.pdfScale <= 0.5;
    el.zoomInBtn.disabled = state.pdfScale >= 2.5;

    el.fsPageText.textContent = `${state.pdfPage} / ${state.pdfTotalPages}`;
    el.fsPrevBtn.disabled = state.pdfPage <= 1;
    el.fsNextBtn.disabled = state.pdfPage >= state.pdfTotalPages;
    el.fsZoomLabel.textContent = `${Math.round(state.fsScale * 100)}%`;
  }

  function clearPdfViewer() {
    state.pdfDoc = null;
    state.pdfLoadedDocId = null;
    state.pdfPage = 1;
    state.pdfTotalPages = 0;
    state.pdfUsingFallback = false;
    el.viewerFilename.textContent = "No document open";
    el.viewerEmpty.classList.remove("hidden");
    el.viewerSkeleton.classList.add("hidden");
    el.viewerCanvasWrap.classList.add("hidden");
    el.pdfFallbackFrame.classList.add("hidden");
    el.pdfFallbackFrame.src = "about:blank";
    updateViewerToolbar();
  }

  async function loadPdfIntoViewer(docId) {
    const doc = getDoc(docId);
    if (!doc) {
      clearPdfViewer();
      return;
    }
    if (state.pdfLoadedDocId === docId && (state.pdfDoc || state.pdfUsingFallback)) {
      return;
    }

    el.viewerFilename.textContent = doc.name;
    el.viewerEmpty.classList.add("hidden");
    el.viewerCanvasWrap.classList.add("hidden");
    el.pdfFallbackFrame.classList.add("hidden");
    el.viewerSkeleton.classList.remove("hidden");
    setViewerControlsEnabled(false);

    const fileUrl = `/api/documents/${docId}/file`;

    if (!window.pdfjsLib) {
      state.pdfUsingFallback = true;
      state.pdfLoadedDocId = docId;
      state.pdfDoc = null;
      el.viewerSkeleton.classList.add("hidden");
      el.pdfFallbackFrame.src = fileUrl;
      el.pdfFallbackFrame.classList.remove("hidden");
      updateViewerToolbar();
      return;
    }

    try {
      const response = await fetch(fileUrl);
      if (!response.ok) throw new Error("Failed to fetch PDF file");
      const bytes = await response.arrayBuffer();
      const loaded = await window.pdfjsLib.getDocument({ data: bytes }).promise;

      if (state.activeDocId !== docId) return;

      state.pdfDoc = loaded;
      state.pdfLoadedDocId = docId;
      state.pdfUsingFallback = false;
      state.pdfPage = 1;
      state.pdfTotalPages = loaded.numPages;

      el.viewerSkeleton.classList.add("hidden");
      el.viewerCanvasWrap.classList.remove("hidden");

      await fitPdfToWidth(false);
      await renderPdfPage(1);
    } catch {
      state.pdfUsingFallback = true;
      state.pdfLoadedDocId = docId;
      state.pdfDoc = null;
      el.viewerSkeleton.classList.add("hidden");
      el.pdfFallbackFrame.src = fileUrl;
      el.pdfFallbackFrame.classList.remove("hidden");
      updateViewerToolbar();
    }
  }

  async function fitPdfToWidth(shouldRender = true) {
    if (!state.pdfDoc) return;
    const page = await state.pdfDoc.getPage(state.pdfPage);
    const viewport = page.getViewport({ scale: 1 });
    const stageWidth = Math.max(240, el.viewerStage.clientWidth - 40);
    const scale = Math.max(0.5, Math.min(2.0, stageWidth / viewport.width));
    state.pdfScale = Math.round(scale * 20) / 20;
    if (shouldRender) {
      await renderPdfPage(state.pdfPage);
    }
  }

  async function renderPdfPage(pageNum) {
    if (!state.pdfDoc) return;
    const clamped = Math.max(1, Math.min(state.pdfTotalPages, pageNum));
    state.pdfPage = clamped;

    if (state.pdfRenderTask) {
      try { state.pdfRenderTask.cancel(); } catch {}
    }

    const page = await state.pdfDoc.getPage(clamped);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: state.pdfScale });
    const scaledViewport = page.getViewport({ scale: state.pdfScale * dpr });

    const canvas = el.pdfCanvas;
    canvas.width = Math.floor(scaledViewport.width);
    canvas.height = Math.floor(scaledViewport.height);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const ctx = canvas.getContext("2d");
    state.pdfRenderTask = page.render({ canvasContext: ctx, viewport: scaledViewport });
    try {
      await state.pdfRenderTask.promise;
    } catch (err) {
      if (err && err.name !== "RenderingCancelledException") {
        console.error(err);
      }
    } finally {
      state.pdfRenderTask = null;
    }

    updateViewerToolbar();

    if (!el.fullscreenModal.classList.contains("hidden")) {
      await renderFullscreenPage(clamped);
    }
  }

  async function renderFullscreenPage(pageNum) {
    if (!state.pdfDoc) return;
    const doc = getDoc(state.activeDocId);
    if (doc) el.fsFilename.textContent = doc.name;

    if (state.fsRenderTask) {
      try { state.fsRenderTask.cancel(); } catch {}
    }

    const page = await state.pdfDoc.getPage(pageNum);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: state.fsScale });
    const scaledViewport = page.getViewport({ scale: state.fsScale * dpr });

    const canvas = el.fsCanvas;
    canvas.width = Math.floor(scaledViewport.width);
    canvas.height = Math.floor(scaledViewport.height);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const ctx = canvas.getContext("2d");
    state.fsRenderTask = page.render({ canvasContext: ctx, viewport: scaledViewport });
    try {
      await state.fsRenderTask.promise;
    } catch (err) {
      if (err && err.name !== "RenderingCancelledException") {
        console.error(err);
      }
    } finally {
      state.fsRenderTask = null;
    }
    updateViewerToolbar();
  }

  async function openFullscreen() {
    const doc = getDoc(state.activeDocId);
    if (!doc) return;
    if (state.pdfUsingFallback || !state.pdfDoc) {
      window.open(`/api/documents/${doc.id}/file`, "_blank", "noopener");
      return;
    }
    el.fullscreenModal.classList.remove("hidden");
    await renderFullscreenPage(state.pdfPage);
  }

  function closeFullscreen() {
    el.fullscreenModal.classList.add("hidden");
  }

  /* ==================== ACTIONS ==================== */
  async function bootstrap() {
    try {
      const data = await apiFetch("/api/bootstrap");
      state.status = data.status;
      state.settings = data.settings || state.settings;
      state.documents = data.documents || [];
      state.conversations = data.conversations || [];

      if (state.documents.length && !state.activeDocId) {
        state.activeDocId = state.documents[0].id;
      }

      renderAll();
      if (state.activeDocId) {
        loadPdfIntoViewer(state.activeDocId);
      }
    } catch (err) {
      showToast(`Failed to load workspace: ${err.message}`, "error", 5000);
      el.conversationsList.innerHTML = `<div class="sidebar-empty">Unable to load history</div>`;
      el.documentsList.innerHTML = `<div class="sidebar-empty">Unable to load documents</div>`;
    }
  }

  function startNewChat() {
    state.activeConvId = null;
    renderAll();
    if (isMobileViewport()) setLeftCollapsed(true, false);
    el.chatInput.focus();
  }

  function selectConversation(convId) {
    const conv = getConv(convId);
    if (!conv) return;
    state.activeConvId = conv.id;
    if (conv.doc_id && getDoc(conv.doc_id)) {
      state.activeDocId = conv.doc_id;
      loadPdfIntoViewer(conv.doc_id);
    }
    renderAll();
    if (isMobileViewport()) setLeftCollapsed(true, false);
  }

  function selectDocument(docId) {
    const doc = getDoc(docId);
    if (!doc) return;
    state.activeDocId = doc.id;
    loadPdfIntoViewer(doc.id);
    if (isCompactViewport()) {
      setRightCollapsed(false, false);
    }
    renderAll();
    if (isMobileViewport()) setLeftCollapsed(true, false);
  }

  async function uploadPdf(file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      showToast("Please select a valid .pdf file.", "error");
      return;
    }

    state.isUploading = true;
    el.welcomeFileCard.classList.add("hidden");
    el.dropzone.classList.remove("hidden");
    el.dropzoneDefault.classList.add("hidden");
    el.dropzoneUploading.classList.remove("hidden");
    el.uploadFilename.textContent = file.name;
    el.uploadStage.textContent = "Uploading PDF...";
    el.uploadProgressBar.style.width = "24%";
    updateSendButton();

    if (el.welcomeScreen.classList.contains("hidden")) {
      el.composerDocHint.textContent = `Indexing ${file.name}...`;
      showToast(`Uploading and indexing "${file.name}"...`, "info", 2800);
    }

    const stages = [
      { at: 450, pct: "48%", text: "Extracting document text..." },
      { at: 1200, pct: "72%", text: "Generating local embeddings..." },
      { at: 2400, pct: "88%", text: "Building FAISS vector index..." },
    ];
    const timers = stages.map((s) =>
      setTimeout(() => {
        if (!state.isUploading) return;
        el.uploadProgressBar.style.width = s.pct;
        el.uploadStage.textContent = s.text;
      }, s.at)
    );

    try {
      const formData = new FormData();
      formData.append("file", file);

      const data = await apiFetch("/api/documents", {
        method: "POST",
        body: formData,
      });

      timers.forEach(clearTimeout);
      el.uploadProgressBar.style.width = "100%";
      el.uploadStage.textContent = "Indexed and ready!";

      const doc = data.document;
      const existsIdx = state.documents.findIndex((d) => d.id === doc.id);
      if (existsIdx >= 0) {
        state.documents[existsIdx] = doc;
      } else {
        state.documents.unshift(doc);
      }

      state.activeDocId = doc.id;
      if (state.status) state.status.doc_count = state.documents.length;

      showToast(
        data.duplicate
          ? `"${doc.name}" is already indexed — loaded it for you.`
          : `"${doc.name}" uploaded and indexed (${doc.pages} pages).`,
        "success"
      );

      await loadPdfIntoViewer(doc.id);
      if (!isCompactViewport()) {
        setRightCollapsed(false, true);
      }

      const pending = state.pendingPromptAfterUpload;
      state.pendingPromptAfterUpload = null;

      setTimeout(() => {
        state.isUploading = false;
        el.dropzoneUploading.classList.add("hidden");
        el.dropzoneDefault.classList.remove("hidden");
        el.uploadProgressBar.style.width = "18%";
        renderAll();
        if (pending) {
          sendMessage(pending);
        }
      }, 320);
    } catch (err) {
      timers.forEach(clearTimeout);
      state.isUploading = false;
      state.pendingPromptAfterUpload = null;
      el.dropzoneUploading.classList.add("hidden");
      el.dropzoneDefault.classList.remove("hidden");
      el.uploadProgressBar.style.width = "18%";
      renderAll();
      showToast(err.message || "Failed to upload PDF.", "error", 5000);
    }
  }

  async function deleteDocument(docId) {
    const doc = getDoc(docId);
    if (!doc) return;
    try {
      await apiFetch(`/api/documents/${docId}`, { method: "DELETE" });
      state.documents = state.documents.filter((d) => d.id !== docId);
      state.conversations.forEach((c) => {
        if (c.doc_id === docId) c.doc_id = null;
      });
      if (state.activeDocId === docId) {
        state.activeDocId = state.documents.length ? state.documents[0].id : null;
        if (state.activeDocId) {
          loadPdfIntoViewer(state.activeDocId);
        } else {
          clearPdfViewer();
        }
      }
      renderAll();
      showToast(`Removed "${doc.name}".`, "info");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function deleteConversation(convId) {
    try {
      await apiFetch(`/api/conversations/${convId}`, { method: "DELETE" });
      state.conversations = state.conversations.filter((c) => c.id !== convId);
      if (state.activeConvId === convId) {
        state.activeConvId = null;
      }
      renderAll();
      showToast("Conversation deleted.", "info", 2200);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function openRenameModal(convId) {
    const conv = getConv(convId);
    if (!conv) return;
    state.renameConvId = convId;
    el.renameInput.value = conv.title || "";
    el.renameModal.classList.remove("hidden");
    setTimeout(() => {
      el.renameInput.focus();
      el.renameInput.select();
    }, 30);
  }

  function closeRenameModal() {
    state.renameConvId = null;
    el.renameModal.classList.add("hidden");
  }

  async function submitRename() {
    const title = el.renameInput.value.trim();
    if (!state.renameConvId || !title) return;
    try {
      const data = await apiFetch(`/api/conversations/${state.renameConvId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const idx = state.conversations.findIndex((c) => c.id === data.conversation.id);
      if (idx >= 0) state.conversations[idx] = data.conversation;
      closeRenameModal();
      renderConversations();
      renderTopbarAndComposer();
      showToast("Conversation renamed.", "success", 2000);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function sendMessage(rawText) {
    const message = (rawText !== undefined ? rawText : el.chatInput.value).trim();
    if (!message || state.isSending || state.isUploading) return;

    if (!state.activeDocId || !getDoc(state.activeDocId)) {
      state.pendingPromptAfterUpload = message;
      showToast("Upload a PDF first to ask questions.", "info", 3200);
      el.fileInput.click();
      return;
    }

    if (state.status && !state.status.configured) {
      showToast("Missing GROQ_API_KEY in .env file.", "error", 4500);
      return;
    }

    state.isSending = true;
    el.chatInput.value = "";
    autoResizeTextarea();
    updateSendButton();

    // Optimistic UI render
    el.welcomeScreen.classList.add("hidden");
    el.messagesContainer.classList.remove("hidden");
    el.messagesContainer.appendChild(
      buildMessageElement({ role: "user", content: message })
    );
    appendTypingIndicator();

    try {
      const data = await apiFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversation_id: state.activeConvId,
          doc_id: state.activeDocId,
          message,
        }),
      });

      removeTypingIndicator();

      const conv = data.conversation;
      const idx = state.conversations.findIndex((c) => c.id === conv.id);
      if (idx >= 0) {
        state.conversations.splice(idx, 1);
      }
      state.conversations.unshift(conv);
      state.activeConvId = conv.id;

      renderAll();
    } catch (err) {
      removeTypingIndicator();
      const errRow = document.createElement("div");
      errRow.className = "msg-row assistant";
      errRow.innerHTML = `
        <div class="assistant-avatar"><i data-lucide="alert-circle"></i></div>
        <div class="assistant-body">
          <div class="assistant-card" style="border-color: var(--danger-border); background: var(--danger-bg); color: var(--danger-text);">
            ${escapeHtml(err.message)}
          </div>
        </div>
      `;
      el.messagesContainer.appendChild(errRow);
      refreshIcons(errRow);
      scrollChatToBottom();
      showToast(err.message, "error", 4500);
    } finally {
      state.isSending = false;
      updateSendButton();
      el.chatInput.focus();
    }
  }

  /* ==================== SETTINGS MODAL ==================== */
  function openSettingsModal() {
    const models = (state.status && state.status.available_models) || [
      { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B", description: "Default" },
    ];
    const currentModel = state.settings.model || models[0].id;

    el.settingsModelSelect.innerHTML = models
      .map(
        (m) =>
          `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)} — ${escapeHtml(
            m.description
          )}</option>`
      )
      .join("");

    if (!models.some((m) => m.id === currentModel)) {
      const opt = document.createElement("option");
      opt.value = currentModel;
      opt.textContent = `${currentModel} (custom)`;
      el.settingsModelSelect.appendChild(opt);
    }
    el.settingsModelSelect.value = currentModel;

    const temp = Number(state.settings.temperature ?? 0);
    const topK = Number(state.settings.top_k ?? 4);
    el.settingsTempInput.value = String(temp);
    el.tempValue.textContent = temp.toFixed(1);
    el.settingsTopKInput.value = String(topK);
    el.topKValue.textContent = String(topK);

    const ok = Boolean(state.status && state.status.configured);
    el.settingsApiBadge.className = `badge ${ok ? "badge-ready" : "badge-error"}`;
    el.settingsApiBadge.textContent = ok ? "Connected" : "Missing Key";
    el.settingsApiSub.textContent = ok
      ? "GROQ_API_KEY loaded securely from .env"
      : "Add GROQ_API_KEY=... to .env and restart";

    el.settingsModal.classList.remove("hidden");
    refreshIcons(el.settingsModal);
  }

  function closeSettingsModal() {
    el.settingsModal.classList.add("hidden");
  }

  async function saveSettings() {
    const payload = {
      model: el.settingsModelSelect.value,
      temperature: Number(el.settingsTempInput.value),
      top_k: Number(el.settingsTopKInput.value),
    };
    try {
      const data = await apiFetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      state.settings = data.settings;
      state.status = data.status;
      renderStatus();
      closeSettingsModal();
      showToast("Settings saved.", "success", 2200);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  /* ==================== EVENT WIRING ==================== */
  function bindEvents() {
    // Theme toggle
    el.themeToggleBtn.addEventListener("click", () => {
      applyTheme(getCurrentTheme() === "dark" ? "light" : "dark", true);
    });

    // Sidebars
    el.toggleLeftBtn.addEventListener("click", () => {
      const collapsed = el.appShell.classList.contains("left-collapsed");
      setLeftCollapsed(!collapsed);
    });
    el.collapseLeftBtn.addEventListener("click", () => setLeftCollapsed(true));
    el.toggleRightBtn.addEventListener("click", () => {
      const collapsed = el.appShell.classList.contains("right-collapsed");
      setRightCollapsed(!collapsed);
    });
    el.collapseRightBtn.addEventListener("click", () => setRightCollapsed(true));
    el.drawerBackdrop.addEventListener("click", () => {
      if (isMobileViewport()) setLeftCollapsed(true, false);
      if (isCompactViewport()) setRightCollapsed(true, false);
    });

    // Primary nav actions
    el.brandBtn.addEventListener("click", startNewChat);
    el.newChatBtn.addEventListener("click", startNewChat);

    // Upload triggers
    const openPicker = () => {
      if (!state.isUploading) el.fileInput.click();
    };
    el.sidebarUploadBtn.addEventListener("click", openPicker);
    el.attachPdfBtn.addEventListener("click", openPicker);
    el.welcomeChangePdfBtn.addEventListener("click", openPicker);
    el.viewerUploadBtn.addEventListener("click", openPicker);
    el.dropzone.addEventListener("click", openPicker);
    el.dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openPicker();
      }
    });

    el.fileInput.addEventListener("change", () => {
      const file = el.fileInput.files && el.fileInput.files[0];
      el.fileInput.value = "";
      if (file) uploadPdf(file);
    });

    // Drag and drop on dropzone and main panel
    ["dragenter", "dragover"].forEach((evt) => {
      el.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        el.dropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      el.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        el.dropzone.classList.remove("dragover");
      });
    });
    el.dropzone.addEventListener("drop", (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) uploadPdf(file);
    });

    // Prompt cards
    el.promptGrid.querySelectorAll(".prompt-card").forEach((card) => {
      card.addEventListener("click", () => {
        const prompt = card.getAttribute("data-prompt");
        if (prompt) sendMessage(prompt);
      });
    });

    // Sidebar lists (delegated)
    el.conversationsList.addEventListener("click", (e) => {
      const actionBtn = e.target.closest("[data-action]");
      if (actionBtn) {
        e.stopPropagation();
        const convId = actionBtn.getAttribute("data-conv-id");
        if (actionBtn.dataset.action === "delete-conv") {
          deleteConversation(convId);
        } else if (actionBtn.dataset.action === "rename-conv") {
          openRenameModal(convId);
        }
        return;
      }
      const item = e.target.closest("[data-conv-id]");
      if (item) selectConversation(item.getAttribute("data-conv-id"));
    });

    el.documentsList.addEventListener("click", (e) => {
      const actionBtn = e.target.closest("[data-action]");
      if (actionBtn) {
        e.stopPropagation();
        if (actionBtn.dataset.action === "delete-doc") {
          deleteDocument(actionBtn.getAttribute("data-doc-id"));
        }
        return;
      }
      const item = e.target.closest("[data-doc-id]");
      if (item) selectDocument(item.getAttribute("data-doc-id"));
    });

    // Composer
    el.chatInput.addEventListener("input", autoResizeTextarea);
    el.chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });
    el.sendBtn.addEventListener("click", () => sendMessage());

    // PDF viewer controls
    el.prevPageBtn.addEventListener("click", () => renderPdfPage(state.pdfPage - 1));
    el.nextPageBtn.addEventListener("click", () => renderPdfPage(state.pdfPage + 1));
    el.pageInput.addEventListener("change", () => {
      const num = parseInt(el.pageInput.value, 10);
      if (Number.isFinite(num)) renderPdfPage(num);
    });
    el.zoomOutBtn.addEventListener("click", () => {
      state.pdfScale = Math.max(0.5, Math.round((state.pdfScale - 0.15) * 100) / 100);
      renderPdfPage(state.pdfPage);
    });
    el.zoomInBtn.addEventListener("click", () => {
      state.pdfScale = Math.min(2.5, Math.round((state.pdfScale + 0.15) * 100) / 100);
      renderPdfPage(state.pdfPage);
    });
    el.fitWidthBtn.addEventListener("click", () => fitPdfToWidth(true));
    el.viewerDownloadBtn.addEventListener("click", () => {
      const doc = getDoc(state.activeDocId);
      if (doc) window.location.href = `/api/documents/${doc.id}/file?download=1`;
    });
    el.viewerFullscreenBtn.addEventListener("click", openFullscreen);

    // Fullscreen modal
    el.closeFullscreenBtn.addEventListener("click", closeFullscreen);
    el.fullscreenModal.addEventListener("click", (e) => {
      if (e.target === el.fullscreenModal) closeFullscreen();
    });
    el.fsPrevBtn.addEventListener("click", () => {
      if (state.pdfPage > 1) renderPdfPage(state.pdfPage - 1);
    });
    el.fsNextBtn.addEventListener("click", () => {
      if (state.pdfPage < state.pdfTotalPages) renderPdfPage(state.pdfPage + 1);
    });
    el.fsZoomOutBtn.addEventListener("click", () => {
      state.fsScale = Math.max(0.6, Math.round((state.fsScale - 0.2) * 100) / 100);
      renderFullscreenPage(state.pdfPage);
    });
    el.fsZoomInBtn.addEventListener("click", () => {
      state.fsScale = Math.min(3.0, Math.round((state.fsScale + 0.2) * 100) / 100);
      renderFullscreenPage(state.pdfPage);
    });

    // Settings modal
    el.openSettingsBtn.addEventListener("click", openSettingsModal);
    el.profileSettingsBtn.addEventListener("click", openSettingsModal);
    el.modelChipBtn.addEventListener("click", openSettingsModal);
    el.closeSettingsBtn.addEventListener("click", closeSettingsModal);
    el.cancelSettingsBtn.addEventListener("click", closeSettingsModal);
    el.saveSettingsBtn.addEventListener("click", saveSettings);
    el.settingsModal.addEventListener("click", (e) => {
      if (e.target === el.settingsModal) closeSettingsModal();
    });
    el.settingsTempInput.addEventListener("input", () => {
      el.tempValue.textContent = Number(el.settingsTempInput.value).toFixed(1);
    });
    el.settingsTopKInput.addEventListener("input", () => {
      el.topKValue.textContent = el.settingsTopKInput.value;
    });

    // Rename modal
    el.closeRenameBtn.addEventListener("click", closeRenameModal);
    el.cancelRenameBtn.addEventListener("click", closeRenameModal);
    el.confirmRenameBtn.addEventListener("click", submitRename);
    el.renameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitRename();
      }
    });
    el.renameModal.addEventListener("click", (e) => {
      if (e.target === el.renameModal) closeRenameModal();
    });

    // Global keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!el.fullscreenModal.classList.contains("hidden")) closeFullscreen();
        else if (!el.settingsModal.classList.contains("hidden")) closeSettingsModal();
        else if (!el.renameModal.classList.contains("hidden")) closeRenameModal();
        else if (isMobileViewport()) {
          setLeftCollapsed(true, false);
          setRightCollapsed(true, false);
        }
      } else if (!el.fullscreenModal.classList.contains("hidden")) {
        if (e.key === "ArrowLeft" && state.pdfPage > 1) {
          renderPdfPage(state.pdfPage - 1);
        } else if (e.key === "ArrowRight" && state.pdfPage < state.pdfTotalPages) {
          renderPdfPage(state.pdfPage + 1);
        }
      }
    });

    window.addEventListener("resize", () => {
      syncBackdrop();
    });
  }

  /* ==================== INIT ==================== */
  applyTheme(getCurrentTheme(), false);
  refreshIcons();
  initLayoutState();
  initResizer();
  bindEvents();
  bootstrap();
})();
