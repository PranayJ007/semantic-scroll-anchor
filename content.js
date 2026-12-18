(() => {
  let isEnabled = false;
  let blocks = [];
  let activeBlock = null;
  let lastScrollY = window.scrollY;
  let lastScrollTime = performance.now();
  let skimTimeout = null;
  let hud = null;

  const SKIM_VELOCITY_THRESHOLD = 1.8; // pixels per millisecond
  const SWEET_SPOT_RATIO = 0.35;       // 35% from top of viewport

  function initHUD() {
    if (document.getElementById("ssa-hud")) return;
    hud = document.createElement("div");
    hud.id = "ssa-hud";
    hud.textContent = "Anchor: Deep Reading";
    document.body.appendChild(hud);
  }

  function extractSemanticBlocks() {
    const container =
      document.querySelector("article") ||
      document.querySelector("main") ||
      document.body;

    const candidates = container.querySelectorAll("p, h1, h2, h3, li, blockquote");

    blocks = Array.from(candidates).filter((el) => {
      // Skip nav, header, footer, aside, and very short UI strings
      if (el.closest("nav, header, footer, aside")) return false;
      const text = el.innerText.trim();
      return text.length >= 40 || /^H[1-3]$/.test(el.tagName);
    });

    blocks.forEach((el) => el.classList.add("ssa-block"));
  }

  function updateAnchor() {
    if (!isEnabled || blocks.length === 0) return;

    const atBottom =
      window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 20;
    const lastBlock = blocks[blocks.length - 1];
    const pastLastBlock = lastBlock && lastBlock.getBoundingClientRect().bottom < 0;

    if (atBottom || pastLastBlock) {
      if (activeBlock) {
        activeBlock.classList.remove("ssa-active");
        activeBlock = null;
      }
      return;
    }

    const targetY = window.innerHeight * SWEET_SPOT_RATIO;
    let closestBlock = null;
    let minDistance = Infinity;

    for (const block of blocks) {
      const rect = block.getBoundingClientRect();
      // Only consider blocks visible in the viewport
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;

      const blockCenter = rect.top + rect.height / 2;
      const distance = Math.abs(blockCenter - targetY);

      if (distance < minDistance) {
        minDistance = distance;
        closestBlock = block;
      }
    }

    if (closestBlock && closestBlock !== activeBlock) {
      if (activeBlock) activeBlock.classList.remove("ssa-active");
      activeBlock = closestBlock;
      activeBlock.classList.add("ssa-active");
    }
  }

  function handleScroll() {
    if (!isEnabled) return;

    const now = performance.now();
    const dt = now - lastScrollTime;
    const dy = Math.abs(window.scrollY - lastScrollY);

    if (dt > 0) {
      const velocity = dy / dt; // px/ms

      if (velocity > SKIM_VELOCITY_THRESHOLD) {
        document.body.classList.add("ssa-skimming");
        if (hud) hud.textContent = "Anchor: Skimming Guard Active";

        clearTimeout(skimTimeout);
        skimTimeout = setTimeout(() => {
          document.body.classList.remove("ssa-skimming");
          if (hud) hud.textContent = "Anchor: Deep Reading";
        }, 1200);
      }
    }

    lastScrollY = window.scrollY;
    lastScrollTime = now;

    window.requestAnimationFrame(updateAnchor);
  }

  function setEnabled(state) {
    isEnabled = state;
    if (isEnabled) {
      initHUD();
      extractSemanticBlocks();
      document.body.classList.add("ssa-enabled");
      updateAnchor();
    } else {
      document.body.classList.remove("ssa-enabled", "ssa-skimming");
      if (activeBlock) {
        activeBlock.classList.remove("ssa-active");
        activeBlock = null;
      }
      blocks.forEach((el) => el.classList.remove("ssa-active", "ssa-block"));
    }
  }

  // --- Sticky Notepad ---
  let stickyNote = null;

  function makeDraggable(note, handle) {
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    handle.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      dragging = true;
      const rect = note.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      note.style.right = "auto";
      note.style.left = `${rect.left}px`;
      note.style.top = `${rect.top}px`;
      e.preventDefault();
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const x = Math.max(0, Math.min(window.innerWidth - note.offsetWidth, e.clientX - offsetX));
      const y = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - offsetY));
      note.style.left = `${x}px`;
      note.style.top = `${y}px`;
    });

    window.addEventListener("mouseup", () => {
      dragging = false;
    });
  }

  function ensureStickyNote() {
    if (stickyNote && document.body.contains(stickyNote)) return stickyNote;

    stickyNote = document.createElement("div");
    stickyNote.id = "ssa-sticky-note";

    const header = document.createElement("div");
    header.className = "ssa-note-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "ssa-note-title-wrap";
    const title = document.createElement("span");
    title.textContent = "Sticky Note";
    const badge = document.createElement("span");
    badge.className = "ssa-note-badge";
    badge.textContent = "Ready";
    titleWrap.append(title, badge);

    const actions = document.createElement("div");
    actions.className = "ssa-note-actions";

    const minBtn = document.createElement("button");
    minBtn.className = "ssa-note-btn";
    minBtn.title = "Minimize";
    minBtn.textContent = "−";
    minBtn.addEventListener("click", () => {
      stickyNote.classList.toggle("ssa-note-minimized");
      minBtn.textContent = stickyNote.classList.contains("ssa-note-minimized") ? "+" : "−";
    });

    const closeBtn = document.createElement("button");
    closeBtn.className = "ssa-note-btn";
    closeBtn.title = "Close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => {
      stickyNote.remove();
      stickyNote = null;
    });

    actions.append(minBtn, closeBtn);
    header.append(titleWrap, actions);

    const body = document.createElement("div");
    body.className = "ssa-note-body";

    const footer = document.createElement("div");
    footer.className = "ssa-note-footer";
    footer.textContent = "Waiting for analysis...";

    const resizer = document.createElement("div");
    resizer.className = "ssa-note-resizer";
    resizer.title = "Drag to resize";

    let resizing = false;
    let startX = 0;
    let startY = 0;
    let startW = 0;
    let startH = 0;

    resizer.addEventListener("mousedown", (e) => {
      resizing = true;
      const rect = stickyNote.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startW = rect.width;
      startH = rect.height;
      stickyNote.style.right = "auto";
      stickyNote.style.left = `${rect.left}px`;
      stickyNote.style.top = `${rect.top}px`;
      e.preventDefault();
      e.stopPropagation();
    });

    window.addEventListener("mousemove", (e) => {
      if (!resizing || !stickyNote) return;
      const newW = Math.max(220, Math.min(window.innerWidth * 0.9, startW + (e.clientX - startX)));
      const newH = Math.max(120, Math.min(window.innerHeight * 0.9, startH + (e.clientY - startY)));
      stickyNote.style.width = `${newW}px`;
      stickyNote.style.height = `${newH}px`;
    });

    window.addEventListener("mouseup", () => {
      resizing = false;
    });

    stickyNote.append(header, body, footer, resizer);
    document.body.appendChild(stickyNote);
    makeDraggable(stickyNote, header);
    return stickyNote;
  }

  function updateStickyNote(payload) {
    const note = ensureStickyNote();
    const badge = note.querySelector(".ssa-note-badge");
    const body = note.querySelector(".ssa-note-body");
    const footer = note.querySelector(".ssa-note-footer");

    badge.textContent = payload.status || "Ready";
    badge.className = "ssa-note-badge" + (payload.statusClass ? ` ${payload.statusClass}` : "");

    body.innerHTML = "";
    if (payload.data && typeof payload.data === "object") {
      const heading = document.createElement("div");
      heading.className = "ssa-note-heading";
      heading.textContent = payload.data.title || "Summary";

      const summary = document.createElement("p");
      summary.className = "ssa-note-summary";
      summary.textContent = payload.data.summary || "";

      body.append(heading, summary);

      if (Array.isArray(payload.data.key_points) && payload.data.key_points.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "ssa-note-list";
        payload.data.key_points.forEach((pt) => {
          const li = document.createElement("li");
          li.textContent = pt;
          ul.appendChild(li);
        });
        body.appendChild(ul);
      }

      const meta = document.createElement("div");
      meta.className = "ssa-note-meta";
      meta.textContent = `Level: ${payload.data.reading_level || "—"} • ~${payload.data.estimated_minutes ?? "—"} min read`;
      body.appendChild(meta);
    } else if (payload.rawText) {
      const pre = document.createElement("pre");
      pre.className = "ssa-note-raw";
      pre.textContent = payload.rawText;
      body.appendChild(pre);
    }

    if (payload.error) {
      const errEl = document.createElement("div");
      errEl.className = "ssa-note-error";
      errEl.textContent = payload.error;
      body.appendChild(errEl);
    }

    if (payload.metrics) {
      footer.textContent = payload.metrics;
    }
  }

  // --- Hover / Select Simple-Vocabulary Summarizer ---
  const summaryCache = new Map();
  let hoverTimer = null;
  let lastHoveredEl = null;
  let activeAbortController = null;

  const SIMPLE_PROMPT =
    "Rewrite and summarize the following text in very simple, everyday English that anyone can understand. Use short sentences, plain words, and no jargon. Output only the summary.";

  async function loadLLMSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get(
        ["ssaProvider", "ssaGeminiApiKey", "ssaGeminiModel", "ssaOllamaUrl", "ssaOllamaModel"],
        (res) => {
          resolve({
            provider: res.ssaProvider || "gemini",
            apiKey: (res.ssaGeminiApiKey || "").trim(),
            geminiModel: (res.ssaGeminiModel || "gemini-3.5-flash-lite").trim(),
            ollamaUrl: (res.ssaOllamaUrl || "http://localhost:11434").trim(),
            ollamaModel: (res.ssaOllamaModel || "llama3.2").trim()
          });
        }
      );
    });
  }

  async function summarizeSimple(rawText, label) {
    const text = rawText.trim().slice(0, 2500);
    if (text.length < 20) return;

    const cacheKey = text.slice(0, 200);
    if (summaryCache.has(cacheKey)) {
      updateStickyNote({
        status: "Simple",
        statusClass: "ok",
        rawText: summaryCache.get(cacheKey),
        metrics: `${label} • Cached`
      });
      return;
    }

    const cfg = await loadLLMSettings();
    if (cfg.provider === "gemini" && !cfg.apiKey) {
      updateStickyNote({
        status: "Config",
        statusClass: "warn",
        error: "Open the extension popup and enter your Gemini API key first.",
        metrics: label
      });
      return;
    }

    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;

    const modelName = cfg.provider === "gemini" ? cfg.geminiModel : cfg.ollamaModel;
    const start = performance.now();

    updateStickyNote({
      status: "Simplifying",
      statusClass: "run",
      rawText: "Reading...",
      metrics: `${label} • ${modelName}`
    });

    try {
      let fullText = "";

      if (cfg.provider === "gemini") {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey)}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SIMPLE_PROMPT }] },
            contents: [{ role: "user", parts: [{ text }] }],
            generationConfig: { temperature: 0.3 }
          })
        });
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith("data:")) continue;
            const jsonStr = t.slice(5).trim();
            if (!jsonStr || jsonStr === "[DONE]") continue;
            try {
              const chunk = JSON.parse(jsonStr);
              const parts = chunk?.candidates?.[0]?.content?.parts || [];
              for (const p of parts) {
                if (typeof p.text === "string" && p.text.length > 0) {
                  fullText += p.text;
                  updateStickyNote({
                    status: "Simplifying",
                    statusClass: "run",
                    rawText: fullText,
                    metrics: `${label} • ${modelName}`
                  });
                }
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      } else {
        const cleanBase = cfg.ollamaUrl.replace(/\/+$/, "");
        const res = await fetch(`${cleanBase}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            model: cfg.ollamaModel,
            stream: true,
            messages: [
              { role: "system", content: SIMPLE_PROMPT },
              { role: "user", content: text }
            ],
            options: { temperature: 0.3 }
          })
        });
        if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            const t = line.trim();
            if (!t) continue;
            try {
              const chunk = JSON.parse(t);
              const delta = chunk?.message?.content;
              if (typeof delta === "string" && delta.length > 0) {
                fullText += delta;
                updateStickyNote({
                  status: "Simplifying",
                  statusClass: "run",
                  rawText: fullText,
                  metrics: `${label} • ${modelName}`
                });
              }
            } catch {
              // ignore malformed NDJSON line
            }
          }
        }
      }

      if (fullText.trim()) {
        summaryCache.set(cacheKey, fullText.trim());
      }
      const secs = ((performance.now() - start) / 1000).toFixed(2);
      updateStickyNote({
        status: "Simple",
        statusClass: "ok",
        rawText: fullText.trim() || "(No output)",
        metrics: `${label} • ${modelName} • ${secs}s`
      });
    } catch (err) {
      if (err.name === "AbortError") return;
      updateStickyNote({
        status: "Error",
        statusClass: "err",
        error: err.message || String(err),
        metrics: `${label} • ${modelName}`
      });
    }
  }

  // Trigger on text selection (when user highlights text)
  document.addEventListener("mouseup", (e) => {
    if (!isEnabled) return;
    if (stickyNote && stickyNote.contains(e.target)) return;
    const selected = window.getSelection()?.toString().trim();
    if (selected && selected.length >= 20) {
      clearTimeout(hoverTimer);
      summarizeSimple(selected, "Selection");
    }
  });

  // Trigger on paragraph hover after a short dwell (1.2s)
  document.addEventListener("mouseover", (e) => {
    if (!isEnabled) return;
    const block = e.target.closest?.(".ssa-block");
    if (!block || block === lastHoveredEl) return;
    lastHoveredEl = block;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      const selected = window.getSelection()?.toString().trim();
      if (selected && selected.length >= 20) return;
      const text = block.innerText?.trim();
      if (text && text.length >= 40) {
        summarizeSimple(text, "Hover");
      }
    }, 1200);
  });

  document.addEventListener("mouseout", (e) => {
    const block = e.target.closest?.(".ssa-block");
    if (block && block === lastHoveredEl) {
      clearTimeout(hoverTimer);
      lastHoveredEl = null;
    }
  });

  // Listen for messages from popup
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "TOGGLE_SSA") {
      setEnabled(msg.enabled);
    } else if (msg.type === "STICKY_NOTE_UPDATE") {
      updateStickyNote(msg.payload || {});
    } else if (msg.type === "GET_PAGE_TEXT") {
      const selection = window.getSelection()?.toString().trim();
      let text = selection;
      if (!text) {
        const container =
          document.querySelector("article") ||
          document.querySelector("main") ||
          document.body;
        text = container.innerText.trim();
      }
      // Keep payload reasonable for LLM prompts
      const maxChars = 6000;
      if (text.length > maxChars) {
        text = text.slice(0, maxChars);
      }
      sendResponse({
        title: document.title || "",
        url: window.location.href || "",
        text,
        source: selection ? "selection" : "page"
      });
    }
    return false;
  });

  // Load saved state on page load
  chrome.storage.local.get(["ssaEnabled"], (result) => {
    setEnabled(Boolean(result.ssaEnabled));
  });

  window.addEventListener("scroll", handleScroll, { passive: true });
})();