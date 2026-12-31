(() => {
  const MANIFEST_URL = "src/manifest.json";

  // DOM
  const menuWrap = document.getElementById("menuWrap");
  const menuTrigger = document.getElementById("menuTrigger");
  const menuTriggerLabel = document.getElementById("menuTriggerLabel");
  const menuDropdown = document.getElementById("menuDropdown");
  const repeatControl = document.querySelector(".repeat-control");
  const repeatInput = document.getElementById("repeatInput");
  const roundStatusEl = document.getElementById("roundStatus");
  const playStopBtn = document.getElementById("playStopBtn");
  const subToolbarEl = document.getElementById("subToolbar");
  const langSwitchEl = document.getElementById("langSwitch");
  const langSwitchRightEl = document.getElementById("langSwitchRight");
  const noteToggleBtn = document.getElementById("noteToggleBtn");
  const noteModalEl = document.getElementById("noteModal");
  const noteModalTitleEl = document.getElementById("noteModalTitle");
  const noteModalBodyEl = document.getElementById("noteModalBody");
  const noteCloseBtn = document.getElementById("noteCloseBtn");
  const noteContentEl = document.getElementById("noteContent");
  const linesScrollEl = document.getElementById("linesScroll");
  const linesListEl = document.getElementById("linesList");
  const statusMsgEl = document.getElementById("statusMsg");
  const cacheProgressEl = document.getElementById("cacheProgress");
  const cacheProgressFillEl = document.getElementById("cacheProgressFill");

  // Single persistent audio element (critical for iPhone Safari uninterrupted playback)
  const audio = document.getElementById("chantAudio");
  const preloadAudio = new Audio();
  preloadAudio.preload = "auto";

  // State (in-memory only, nothing persisted across refreshes)
  let chants = [];
  let currentChantIndex = 0;
  let currentLangIndex = 0;
  let currentLangLines = []; // Array of string[] parallel to chant.languages
  let currentNote = "";
  let currentLineIndex = 0;
  let repeatTarget = 1;
  let currentRound = 1;
  let isPlaying = false;
  let loadedSrc = "";
  let wakeLock = null;
  let noteOpen = false;
  const textCache = new Map();

  function normalizeRepeat(val) {
    const num = parseInt(val, 10);
    if (!Number.isFinite(num) || num < 1) return 1;
    if (num > 999) return 999;
    return num;
  }

  function getChant() {
    return chants[currentChantIndex] || null;
  }

  function getLang(chant = getChant(), idx = currentLangIndex) {
    if (!chant || !chant.languages || !chant.languages.length) return null;
    return chant.languages[idx] || chant.languages[0];
  }

  function getActiveLines() {
    return currentLangLines[currentLangIndex] || [];
  }

  function getNoteUrl(chant) {
    if (!chant || !chant.note) return "";
    return `src/${encodeURIComponent(chant.folder)}/${encodeURIComponent(chant.note)}`;
  }

  function getTxtUrl(chant, lang) {
    return `src/${encodeURIComponent(chant.folder)}/${encodeURIComponent(lang.folder)}/${encodeURIComponent(lang.txt)}`;
  }

  function getAudioSrc(chant, lang, index) {
    if (!chant || !lang || !lang.files || !lang.files[index]) return "";
    return `src/${encodeURIComponent(chant.folder)}/${encodeURIComponent(lang.folder)}/sound/${encodeURIComponent(lang.files[index])}`;
  }

  function pad2(num) {
    return String(num).padStart(2, "0");
  }

  function setStatus(message) {
    if (!message) {
      statusMsgEl.hidden = true;
      statusMsgEl.textContent = "";
    } else {
      statusMsgEl.hidden = false;
      statusMsgEl.textContent = message;
    }
  }

  // Offline caching via Service Worker
  function collectAllAssetUrls(list) {
    const urls = [];
    for (const chant of list) {
      const noteUrl = getNoteUrl(chant);
      if (noteUrl) urls.push(noteUrl);

      for (const lang of chant.languages) {
        urls.push(getTxtUrl(chant, lang));
        for (let i = 0; i < lang.files.length; i++) {
          const src = getAudioSrc(chant, lang, i);
          if (src) urls.push(src);
        }
      }
    }
    return urls;
  }

  function updateCacheProgress(done, total) {
    if (!cacheProgressEl || !cacheProgressFillEl) return;
    if (!total || done >= total) {
      cacheProgressEl.hidden = true;
      cacheProgressFillEl.style.width = "100%";
      return;
    }
    cacheProgressEl.hidden = false;
    const pct = Math.min(100, Math.round((done / total) * 100));
    cacheProgressFillEl.style.width = `${pct}%`;
  }

  function startOfflinePrecache(list) {
    if (!("serviceWorker" in navigator)) return;
    const urls = collectAllAssetUrls(list);
    if (!urls.length) return;

    navigator.serviceWorker.addEventListener("message", (event) => {
      const data = event.data;
      if (!data) return;
      if (data.type === "PRECACHE_PROGRESS") {
        updateCacheProgress(data.done, data.total);
      } else if (data.type === "PRECACHE_DONE") {
        updateCacheProgress(data.total, data.total);
      }
    });

    navigator.serviceWorker
      .register("./sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const worker = reg.active || navigator.serviceWorker.controller;
        if (worker) {
          worker.postMessage({ type: "PRECACHE_ALL", urls });
        }
      })
      .catch(() => {
        // Ignore registration errors
      });
  }

  // Wake Lock API (keeps iPhone screen awake while chanting, iOS 16.4+)
  async function requestWakeLock() {
    if (!("wakeLock" in navigator) || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
      });
    } catch {
      wakeLock = null;
    }
  }

  function releaseWakeLock() {
    if (!wakeLock) return;
    try {
      wakeLock.release();
    } catch {
      // Ignore
    }
    wakeLock = null;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && isPlaying) {
      requestWakeLock();
    }
  });

  // Dropdown menu controls
  function openMenu() {
    menuWrap.classList.add("open");
    menuTrigger.setAttribute("aria-expanded", "true");
    menuDropdown.hidden = false;
  }

  function closeMenu() {
    menuWrap.classList.remove("open");
    menuTrigger.setAttribute("aria-expanded", "false");
    menuDropdown.hidden = true;
  }

  function toggleMenu() {
    if (menuDropdown.hidden) openMenu();
    else closeMenu();
  }

  function renderMenu() {
    const frag = document.createDocumentFragment();
    chants.forEach((chant, idx) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(idx === currentChantIndex));

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `menu-option${idx === currentChantIndex ? " active" : ""}`;
      btn.textContent = chant.title;
      btn.addEventListener("click", () => {
        closeMenu();
        selectChant(idx);
      });

      li.appendChild(btn);
      frag.appendChild(li);
    });
    menuDropdown.innerHTML = "";
    menuDropdown.appendChild(frag);

    const active = getChant();
    if (active) {
      menuTriggerLabel.textContent = active.title;
    }
  }

  function renderSubToolbar() {
    const chant = getChant();
    if (!chant) {
      subToolbarEl.hidden = true;
      return;
    }

    const hasMultiLang = chant.languages.length > 1;
    const hasNote = Boolean(currentNote && currentNote.trim());

    const LANG_LABELS = {
      "Phạn Ngữ": "Phạn",
      "Hán Ngữ": "Hán",
      "Diễn Nghĩa": "Nghĩa",
      "Việt Ngữ": "Việt"
    };
    langSwitchEl.innerHTML = "";
    if (langSwitchRightEl) langSwitchRightEl.innerHTML = "";
    if (hasMultiLang) {
      chant.languages.forEach((lang, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `lang-btn${idx === currentLangIndex ? " active" : ""}`;
        btn.textContent = LANG_LABELS[lang.folder] || LANG_LABELS[lang.name] || lang.name;
        btn.addEventListener("click", () => selectLanguage(idx));
        if (lang.folder === "Diễn Nghĩa" && langSwitchRightEl) {
          langSwitchRightEl.appendChild(btn);
        } else {
          langSwitchEl.appendChild(btn);
        }
      });
    }

    noteToggleBtn.hidden = !hasNote;
    noteToggleBtn.classList.toggle("active", noteOpen && hasNote);
    noteToggleBtn.setAttribute("aria-expanded", String(noteOpen && hasNote));
    noteModalTitleEl.textContent = chant.title;
    noteContentEl.textContent = currentNote;
    if (!hasNote && noteOpen) {
      closeNoteModal();
    }

    subToolbarEl.hidden = !(hasMultiLang || hasNote);
  }

  function renderLines() {
    const activeLines = getActiveLines();
    const secondaryIndices = [];
    for (let i = 0; i < currentLangLines.length; i++) {
      if (i !== currentLangIndex) secondaryIndices.push(i);
    }

    const frag = document.createDocumentFragment();
    activeLines.forEach((primaryText, idx) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "line-item";
      btn.dataset.index = String(idx);

      const badge = document.createElement("span");
      badge.className = "line-badge";
      badge.setAttribute("aria-hidden", "true");
      badge.innerHTML = `
        <span class="badge-num">${pad2(idx + 1)}</span>
        <svg class="badge-icon" viewBox="0 0 24 24" fill="currentColor">
          <path d="M8 5.5v13l10-6.5L8 5.5Z"/>
        </svg>
      `;

      const stack = document.createElement("span");
      stack.className = "line-stack";

      const primaryEl = document.createElement("span");
      primaryEl.className = "line-primary";
      primaryEl.textContent = primaryText;
      stack.appendChild(primaryEl);

      // Show secondary translation line(s) right below
      for (const secIdx of secondaryIndices) {
        const secText = (currentLangLines[secIdx] && currentLangLines[secIdx][idx]) || "";
        if (secText) {
          const secEl = document.createElement("span");
          secEl.className = "line-secondary";
          secEl.textContent = secText;
          stack.appendChild(secEl);
        }
      }

      btn.appendChild(badge);
      btn.appendChild(stack);
      btn.addEventListener("click", () => handleLineClick(idx));
      li.appendChild(btn);
      frag.appendChild(li);
    });

    linesListEl.innerHTML = "";
    linesListEl.appendChild(frag);
    updateActiveUI(false);
  }

  function updateRoundUI() {
    const counting = repeatTarget > 1 && isPlaying;
    roundStatusEl.hidden = !counting;
    repeatControl.classList.toggle("is-counting", counting);
    if (counting) {
      roundStatusEl.textContent = `${currentRound}/${repeatTarget}`;
    }
  }

  function updateActiveUI(shouldScroll = false) {
    const rows = linesListEl.querySelectorAll(".line-item");
    rows.forEach((row, idx) => {
      row.classList.toggle("active", idx === currentLineIndex);
    });
    document.body.classList.toggle("is-playing", isPlaying);
    playStopBtn.setAttribute("aria-label", isPlaying ? "Dừng" : "Phát");
    updateRoundUI();

    if (shouldScroll) {
      const activeRow = linesListEl.querySelector(".line-item.active");
      if (activeRow) {
        activeRow.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
    updateMediaSession();
  }

  function preloadNextLine() {
    const chant = getChant();
    const lang = getLang();
    const activeLines = getActiveLines();
    if (!chant || !lang || !activeLines.length) return;

    let nextIdx = currentLineIndex + 1;
    if (nextIdx >= activeLines.length) {
      if (currentRound < repeatTarget) nextIdx = 0;
      else return;
    }
    const nextSrc = getAudioSrc(chant, lang, nextIdx);
    if (nextSrc && preloadAudio.src !== nextSrc) {
      preloadAudio.src = nextSrc;
    }
  }

  function setAudioSrcIfNeeded(forceReload = false) {
    const chant = getChant();
    const lang = getLang();
    const src = getAudioSrc(chant, lang, currentLineIndex);
    if (!src) return false;
    if (forceReload || loadedSrc !== src) {
      audio.src = src;
      loadedSrc = src;
      preloadNextLine();
    }
    return true;
  }

  function playCurrent(forceReload = false) {
    const activeLines = getActiveLines();
    if (!activeLines.length) return;
    if (!setAudioSrcIfNeeded(forceReload)) return;

    const p = audio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        isPlaying = true;
        requestWakeLock();
        updateActiveUI(true);
      }).catch(() => {
        isPlaying = false;
        releaseWakeLock();
        updateActiveUI(false);
      });
    } else {
      isPlaying = true;
      requestWakeLock();
      updateActiveUI(true);
    }
  }

  function stopCurrent(resetRound = false) {
    audio.pause();
    audio.currentTime = 0;
    isPlaying = false;
    if (resetRound) currentRound = 1;
    releaseWakeLock();
    updateActiveUI(false);
  }

  function togglePlayStop() {
    if (isPlaying) {
      stopCurrent(false);
    } else {
      if (currentRound > repeatTarget) currentRound = 1;
      playCurrent(false);
    }
  }

  function handleLineClick(idx) {
    if (idx === currentLineIndex && isPlaying) {
      stopCurrent(false);
      return;
    }
    currentLineIndex = idx;
    playCurrent(true);
  }

  function selectLanguage(langIdx) {
    const chant = getChant();
    if (!chant || langIdx === currentLangIndex || !chant.languages[langIdx]) return;

    const wasPlaying = isPlaying;
    stopCurrent(false);
    currentLangIndex = langIdx;

    const newLines = getActiveLines();
    if (currentLineIndex >= newLines.length) {
      currentLineIndex = 0;
    }
    loadedSrc = "";

    renderSubToolbar();
    renderLines();
    setAudioSrcIfNeeded(true);

    if (wasPlaying) {
      playCurrent(true);
    }
  }

  async function fetchTextCached(url) {
    if (!url) return "";
    if (textCache.has(url)) return textCache.get(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Không đọc được file ${url}`);
    const raw = (await res.text()).replace(/^\uFEFF/, "");
    textCache.set(url, raw);
    return raw;
  }

  function parseLines(raw) {
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  async function selectChant(idx) {
    const chant = chants[idx];
    if (!chant) return;

    stopCurrent(true);
    currentChantIndex = idx;
    const hanIdx = chant.languages.findIndex((l) => l.folder === "Hán Ngữ" || l.name === "Hán Ngữ");
    currentLangIndex = hanIdx >= 0 ? hanIdx : 0;
    currentLineIndex = 0;
    closeNoteModal();
    loadedSrc = "";
    renderMenu();
    subToolbarEl.hidden = true;
    linesListEl.innerHTML = "";
    setStatus("Đang tải nội dung...");

    try {
      const notePromise = chant.note
        ? fetchTextCached(getNoteUrl(chant)).catch(() => "")
        : Promise.resolve("");

      const langPromises = chant.languages.map((lang) =>
        fetchTextCached(getTxtUrl(chant, lang)).then(parseLines)
      );

      const [noteText, ...allLines] = await Promise.all([notePromise, ...langPromises]);
      currentNote = noteText.trim();
      currentLangLines = allLines;

      const activeLines = getActiveLines();
      setStatus(activeLines.length ? "" : "File nội dung trống.");
      renderSubToolbar();
      renderLines();
      setAudioSrcIfNeeded(true);
      if (linesScrollEl) linesScrollEl.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      currentLangLines = [];
      currentNote = "";
      setStatus("Không tải được nội dung. Hãy mở trang qua web tĩnh (http/https) và kiểm tra thư mục src.");
    }
  }

  function updateMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const chant = getChant();
    const lang = getLang();
    const activeLines = getActiveLines();
    const text = activeLines[currentLineIndex] || "";
    if (!chant || !lang) return;
    try {
      const artistBase = chant.languages.length > 1 ? `${chant.title} · ${lang.name}` : chant.title;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${pad2(currentLineIndex + 1)}. ${text}`,
        artist: repeatTarget > 1 ? `${artistBase} (${currentRound}/${repeatTarget})` : artistBase,
        album: "Tụng Chú"
      });
      navigator.mediaSession.setActionHandler("play", () => playCurrent(false));
      navigator.mediaSession.setActionHandler("pause", () => stopCurrent(false));
      navigator.mediaSession.setActionHandler("stop", () => stopCurrent(true));
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        if (currentLineIndex > 0) {
          currentLineIndex -= 1;
          if (isPlaying) playCurrent(true);
          else {
            setAudioSrcIfNeeded(true);
            updateActiveUI(true);
          }
        }
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        if (currentLineIndex + 1 < activeLines.length) {
          currentLineIndex += 1;
          if (isPlaying) playCurrent(true);
          else {
            setAudioSrcIfNeeded(true);
            updateActiveUI(true);
          }
        }
      });
    } catch {
      // Ignore on unsupported browsers
    }
  }

  // Audio events: sequential line-by-line + repeat count N rounds
  audio.addEventListener("ended", () => {
    const activeLines = getActiveLines();
    if (currentLineIndex + 1 < activeLines.length) {
      currentLineIndex += 1;
      playCurrent(true);
    } else if (currentRound < repeatTarget) {
      currentRound += 1;
      currentLineIndex = 0;
      playCurrent(true);
    } else {
      currentLineIndex = 0;
      setAudioSrcIfNeeded(true);
      stopCurrent(true);
    }
  });

  audio.addEventListener("pause", () => {
    if (!audio.ended && isPlaying) {
      isPlaying = false;
      releaseWakeLock();
      updateActiveUI(false);
    }
  });

  audio.addEventListener("play", () => {
    if (!isPlaying) {
      isPlaying = true;
      requestWakeLock();
      updateActiveUI(false);
    }
  });

  // UI Events
  menuTrigger.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleMenu();
  });

  document.addEventListener("click", (e) => {
    if (!menuWrap.contains(e.target)) closeMenu();
  });

  function openNoteModal() {
    const chant = getChant();
    if (!chant || !currentNote || !currentNote.trim()) return;
    noteOpen = true;
    noteModalTitleEl.textContent = chant.title;
    noteContentEl.textContent = currentNote;
    noteModalEl.hidden = false;
    if (noteModalBodyEl) noteModalBodyEl.scrollTop = 0;
    document.body.classList.add("modal-open");
    noteToggleBtn.classList.add("active");
    noteToggleBtn.setAttribute("aria-expanded", "true");
  }

  function closeNoteModal() {
    noteOpen = false;
    noteModalEl.hidden = true;
    document.body.classList.remove("modal-open");
    noteToggleBtn.classList.remove("active");
    noteToggleBtn.setAttribute("aria-expanded", "false");
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
      closeNoteModal();
    }
  });

  playStopBtn.addEventListener("click", togglePlayStop);

  noteToggleBtn.addEventListener("click", () => {
    if (noteOpen) closeNoteModal();
    else openNoteModal();
  });

  noteCloseBtn.addEventListener("click", closeNoteModal);

  noteModalEl.addEventListener("click", (e) => {
    if (e.target === noteModalEl) closeNoteModal();
  });

  repeatInput.addEventListener("change", () => {
    repeatTarget = normalizeRepeat(repeatInput.value);
    repeatInput.value = String(repeatTarget);
    if (currentRound > repeatTarget) currentRound = repeatTarget;
    preloadNextLine();
    updateRoundUI();
  });

  repeatInput.addEventListener("blur", () => {
    repeatTarget = normalizeRepeat(repeatInput.value);
    repeatInput.value = String(repeatTarget);
    updateRoundUI();
  });

  // Boot: read multi-language src/manifest.json dynamically, always start fresh with repeat = 1
  async function init() {
    repeatTarget = 1;
    currentRound = 1;
    repeatInput.value = "1";

    try {
      const res = await fetch(MANIFEST_URL);
      if (!res.ok) throw new Error("Missing manifest");
      const rawList = await res.json();

      const LANG_ORDER = ["Phạn Ngữ", "Hán Ngữ", "Việt Ngữ", "Diễn Nghĩa"];
      chants = (Array.isArray(rawList) ? rawList : [])
        .filter((entry) => entry && entry.folder && Array.isArray(entry.languages) && entry.languages.length > 0)
        .map((entry) => ({
          title: entry.title || entry.folder,
          folder: entry.folder,
          note: entry.note || "",
          languages: entry.languages
            .filter((l) => l && l.folder && l.txt)
            .map((l) => ({
              name: l.name || l.folder,
              folder: l.folder,
              txt: l.txt,
              files: Array.isArray(l.files) ? l.files : []
            }))
            .sort((a, b) => {
              const ia = LANG_ORDER.indexOf(a.folder);
              const ib = LANG_ORDER.indexOf(b.folder);
              return (ia >= 0 ? ia : 99) - (ib >= 0 ? ib : 99);
            })
        }))
        .filter((entry) => entry.languages.length > 0);

      if (!chants.length) {
        menuTriggerLabel.textContent = "Chưa có bài tụng";
        setStatus("Hãy chạy cap_nhat_danh_sach.bat để cập nhật danh sách từ thư mục src.");
        return;
      }

      await selectChant(0);
      startOfflinePrecache(chants);
    } catch {
      menuTriggerLabel.textContent = "Chọn bài tụng";
      setStatus("Không đọc được src/manifest.json. Hãy mở qua web tĩnh (http/https) và đảm bảo đã upload thư mục src.");
    }
  }

  init();
})();
