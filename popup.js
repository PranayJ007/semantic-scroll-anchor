// --- Existing Semantic Scroll Anchor Toggle Logic ---
const btn = document.getElementById("toggleBtn");

function updateUI(enabled) {
  btn.textContent = enabled ? "Disable Anchor" : "Enable Anchor";
  btn.classList.toggle("off", !enabled);
}

chrome.storage.local.get(["ssaEnabled"], (res) => {
  updateUI(Boolean(res.ssaEnabled));
});

btn.addEventListener("click", () => {
  chrome.storage.local.get(["ssaEnabled"], (res) => {
    const nextState = !res.ssaEnabled;
    chrome.storage.local.set({ ssaEnabled: nextState }, () => {
      updateUI(nextState);
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]?.id) {
          chrome.tabs.sendMessage(tabs[0].id, {
            type: "TOGGLE_SSA",
            enabled: nextState
          });
        }
      });
    });
  });
});

// --- Session 2: Streaming JSON Analyzer (Gemini Flash + Ollama) ---
const providerSelect = document.getElementById("providerSelect");
const geminiConfig = document.getElementById("geminiConfig");
const ollamaConfig = document.getElementById("ollamaConfig");
const configDetails = document.getElementById("configDetails");
const geminiApiKeyInput = document.getElementById("geminiApiKey");
const geminiModelInput = document.getElementById("geminiModel");
const ollamaUrlInput = document.getElementById("ollamaUrl");
const ollamaModelInput = document.getElementById("ollamaModel");
const customTextInput = document.getElementById("customText");
const analyzeBtn = document.getElementById("analyzeBtn");
const statusText = document.getElementById("statusText");
const statusBadge = document.getElementById("statusBadge");
const outputEl = document.getElementById("output");
const errorNoteEl = document.getElementById("errorNote");
const metricLatency = document.getElementById("metricLatency");
const metricValidFirst = document.getElementById("metricValidFirst");
const metricAttempts = document.getElementById("metricAttempts");
const metricTokens = document.getElementById("metricTokens");

const DEFAULT_SETTINGS = {
  ssaProvider: "gemini",
  ssaGeminiApiKey: "",
  ssaGeminiModel: "gemini-3.5-flash-lite",
  ssaOllamaUrl: "http://localhost:11434",
  ssaOllamaModel: "llama3.2"
};

const SYSTEM_PROMPT = `You are a reading assistant for the Semantic Scroll Anchor extension.
Analyze the provided webpage text and respond with ONLY valid raw JSON (no markdown code fences, no prose before or after).
The JSON MUST strictly match this schema:
{
  "title": string (short descriptive title, non-empty),
  "summary": string (2-3 sentence summary, non-empty),
  "key_points": string[] (array of 3-5 concise bullet strings),
  "reading_level": "beginner" | "intermediate" | "advanced",
  "estimated_minutes": number (positive number, estimated reading time)
}`;

function syncProviderVisibility() {
  const isGemini = providerSelect.value === "gemini";
  geminiConfig.classList.toggle("hidden", !isGemini);
  ollamaConfig.classList.toggle("hidden", isGemini);
}

function saveSettings() {
  chrome.storage.local.set({
    ssaProvider: providerSelect.value,
    ssaGeminiApiKey: geminiApiKeyInput.value.trim(),
    ssaGeminiModel: geminiModelInput.value.trim() || DEFAULT_SETTINGS.ssaGeminiModel,
    ssaOllamaUrl: ollamaUrlInput.value.trim() || DEFAULT_SETTINGS.ssaOllamaUrl,
    ssaOllamaModel: ollamaModelInput.value.trim() || DEFAULT_SETTINGS.ssaOllamaModel
  });
}

chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS), (res) => {
  providerSelect.value = res.ssaProvider || DEFAULT_SETTINGS.ssaProvider;
  geminiApiKeyInput.value = res.ssaGeminiApiKey || "";
  geminiModelInput.value = res.ssaGeminiModel || DEFAULT_SETTINGS.ssaGeminiModel;
  ollamaUrlInput.value = res.ssaOllamaUrl || DEFAULT_SETTINGS.ssaOllamaUrl;
  ollamaModelInput.value = res.ssaOllamaModel || DEFAULT_SETTINGS.ssaOllamaModel;
  syncProviderVisibility();

  // Open settings automatically if Gemini is selected and API key is missing
  if (providerSelect.value === "gemini" && !geminiApiKeyInput.value) {
    configDetails.open = true;
  }
});

providerSelect.addEventListener("change", () => {
  syncProviderVisibility();
  saveSettings();
});
[geminiApiKeyInput, geminiModelInput, ollamaUrlInput, ollamaModelInput].forEach((el) => {
  el.addEventListener("input", saveSettings);
});

function setStatus(text, badgeLabel, badgeClass = "") {
  statusText.textContent = text;
  statusBadge.textContent = badgeLabel;
  statusBadge.className = "status-badge" + (badgeClass ? ` ${badgeClass}` : "");
}

function showError(msg) {
  if (!msg) {
    errorNoteEl.classList.add("hidden");
    errorNoteEl.textContent = "";
    return;
  }
  errorNoteEl.classList.remove("hidden");
  errorNoteEl.textContent = msg;
}

function formatTokens(inTok, outTok, totalTok) {
  if (inTok == null && outTok == null && totalTok == null) return "N/A";
  const i = inTok ?? "?";
  const o = outTok ?? "?";
  const t = totalTok ?? (typeof inTok === "number" && typeof outTok === "number" ? inTok + outTok : "?");
  return `${i} / ${o} / ${t}`;
}

/**
 * Validates the final streamed output against our strict JSON schema.
 * Runs ONLY after the stream has finished.
 */
function validateAnalysisJSON(rawText) {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { valid: false, error: "Empty response." };
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return { valid: false, error: `JSON parse error: ${err.message}` };
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, error: "Root value must be a JSON object." };
  }

  const errors = [];
  if (typeof parsed.title !== "string" || parsed.title.trim().length === 0) {
    errors.push('"title" must be a non-empty string');
  }
  if (typeof parsed.summary !== "string" || parsed.summary.trim().length === 0) {
    errors.push('"summary" must be a non-empty string');
  }
  if (
    !Array.isArray(parsed.key_points) ||
    parsed.key_points.length === 0 ||
    !parsed.key_points.every((item) => typeof item === "string" && item.trim().length > 0)
  ) {
    errors.push('"key_points" must be a non-empty array of non-empty strings');
  }
  if (!["beginner", "intermediate", "advanced"].includes(parsed.reading_level)) {
    errors.push('"reading_level" must be "beginner", "intermediate", or "advanced"');
  }
  if (typeof parsed.estimated_minutes !== "number" || !Number.isFinite(parsed.estimated_minutes) || parsed.estimated_minutes <= 0) {
    errors.push('"estimated_minutes" must be a positive number');
  }

  if (errors.length > 0) {
    return { valid: false, error: `Schema validation failed: ${errors.join("; ")}` };
  }

  return { valid: true, data: parsed };
}

function getActiveTabText() {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) {
        reject(new Error("No active tab found."));
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_TEXT" }, (response) => {
        if (chrome.runtime.lastError || !response) {
          reject(new Error("Could not read page text. Reload the tab or paste text above."));
          return;
        }
        resolve(response);
      });
    });
  });
}

async function streamGemini({ apiKey, model, contents, onChunk }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents,
      generationConfig: {
        temperature: 0.2
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 220)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let usage = { input: null, output: null, total: null };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr || jsonStr === "[DONE]") continue;

      let chunk;
      try {
        chunk = JSON.parse(jsonStr);
      } catch {
        continue;
      }

      const parts = chunk?.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (typeof part.text === "string" && part.text.length > 0) {
          fullText += part.text;
          onChunk(fullText);
        }
      }

      if (chunk?.usageMetadata) {
        const meta = chunk.usageMetadata;
        if (typeof meta.promptTokenCount === "number") usage.input = meta.promptTokenCount;
        if (typeof meta.candidatesTokenCount === "number") usage.output = meta.candidatesTokenCount;
        if (typeof meta.totalTokenCount === "number") usage.total = meta.totalTokenCount;
      }
    }
  }

  return { text: fullText, usage };
}

async function streamOllama({ baseUrl, model, messages, onChunk }) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const url = `${cleanBase}/api/chat`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        ...messages
      ],
      options: {
        temperature: 0.2
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Ollama HTTP ${res.status}: ${errText.slice(0, 220)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let usage = { input: null, output: null, total: null };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let chunk;
      try {
        chunk = JSON.parse(trimmed);
      } catch {
        continue;
      }

      const delta = chunk?.message?.content;
      if (typeof delta === "string" && delta.length > 0) {
        fullText += delta;
        onChunk(fullText);
      }

      if (chunk?.done) {
        const inTok = typeof chunk.prompt_eval_count === "number" ? chunk.prompt_eval_count : null;
        const outTok = typeof chunk.eval_count === "number" ? chunk.eval_count : null;
        usage.input = inTok;
        usage.output = outTok;
        usage.total = inTok != null && outTok != null ? inTok + outTok : null;
      }
    }
  }

  return { text: fullText, usage };
}

function sendStickyNote(tabId, payload) {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, { type: "STICKY_NOTE_UPDATE", payload }, () => {
    // Ignore errors if the tab cannot receive messages
    void chrome.runtime.lastError;
  });
}

function getActiveTabId() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs[0]?.id ?? null);
    });
  });
}

function addUsage(acc, next) {
  if (typeof next.input === "number") acc.input = (acc.input ?? 0) + next.input;
  if (typeof next.output === "number") acc.output = (acc.output ?? 0) + next.output;
  if (typeof next.total === "number") acc.total = (acc.total ?? 0) + next.total;
}

analyzeBtn.addEventListener("click", async () => {
  saveSettings();
  showError("");
  outputEl.textContent = "";
  metricLatency.textContent = "—";
  metricValidFirst.textContent = "—";
  metricValidFirst.className = "metric-value";
  metricAttempts.textContent = "—";
  metricTokens.textContent = "—";

  const provider = providerSelect.value;
  const apiKey = geminiApiKeyInput.value.trim();
  const geminiModel = geminiModelInput.value.trim() || DEFAULT_SETTINGS.ssaGeminiModel;
  const ollamaUrl = ollamaUrlInput.value.trim() || DEFAULT_SETTINGS.ssaOllamaUrl;
  const ollamaModel = ollamaModelInput.value.trim() || DEFAULT_SETTINGS.ssaOllamaModel;

  if (provider === "gemini" && !apiKey) {
    configDetails.open = true;
    showError("Please enter your Gemini API key in Model & API Settings.");
    setStatus("Missing API key", "Config", "warn");
    return;
  }

  analyzeBtn.disabled = true;

  try {
    const activeTabId = await getActiveTabId();
    let userPrompt;
    const override = customTextInput.value.trim();
    if (override) {
      userPrompt = `Analyze this text:\n\n${override}`;
    } else {
      setStatus("Reading active page...", "Reading", "run");
      const page = await getActiveTabText();
      if (!page.text) {
        throw new Error("Active page has no readable text. Paste some text above to test.");
      }
      userPrompt = `Page title: ${page.title}\nSource: ${page.source}\n\nText:\n${page.text}`;
    }

    const totalUsage = { input: null, output: null, total: null };
    const startTime = performance.now();
    let validOnFirstTry = false;
    let attempts = 0;

    // Conversation histories for each provider
    const geminiContents = [{ role: "user", parts: [{ text: userPrompt }] }];
    const ollamaMessages = [{ role: "user", content: userPrompt }];

    const runAttempt = async (attemptNum) => {
      attempts = attemptNum;
      outputEl.textContent = "";
      const label = attemptNum === 1 ? "Streaming (1/2)..." : "Retrying (2/2)...";
      setStatus(`${provider === "gemini" ? geminiModel : ollamaModel}: ${label}`, "Streaming", "run");
      sendStickyNote(activeTabId, {
        status: attemptNum === 1 ? "Streaming" : "Retrying",
        statusClass: "run",
        rawText: "Waiting for response...",
        metrics: `${provider === "gemini" ? geminiModel : ollamaModel} • Attempt ${attemptNum}`
      });

      const handleChunk = (partial) => {
        outputEl.textContent = partial;
        outputEl.scrollTop = outputEl.scrollHeight;
        sendStickyNote(activeTabId, {
          status: attemptNum === 1 ? "Streaming" : "Retrying",
          statusClass: "run",
          rawText: partial,
          metrics: `${provider === "gemini" ? geminiModel : ollamaModel} • Attempt ${attemptNum}`
        });
      };

      if (provider === "gemini") {
        return streamGemini({
          apiKey,
          model: geminiModel,
          contents: geminiContents,
          onChunk: handleChunk
        });
      }
      return streamOllama({
        baseUrl: ollamaUrl,
        model: ollamaModel,
        messages: ollamaMessages,
        onChunk: handleChunk
      });
    };

    // --- Attempt 1 ---
    const first = await runAttempt(1);
    addUsage(totalUsage, first.usage);

    // Validate ONLY after the stream finishes
    setStatus("Validating JSON...", "Checking", "run");
    let validation = validateAnalysisJSON(first.text);

    if (validation.valid) {
      validOnFirstTry = true;
    } else {
      validOnFirstTry = false;
      const retryMsg = `Your previous response failed JSON validation with this error:\n${validation.error}\n\nPlease return ONLY valid raw JSON matching the required schema (no markdown code fences, no extra text).`;

      showError(`1st attempt invalid (${validation.error}). Retrying once...`);

      // Feed the invalid response + validation error back to the model
      if (provider === "gemini") {
        geminiContents.push({ role: "model", parts: [{ text: first.text }] });
        geminiContents.push({ role: "user", parts: [{ text: retryMsg }] });
      } else {
        ollamaMessages.push({ role: "assistant", content: first.text });
        ollamaMessages.push({ role: "user", content: retryMsg });
      }

      // --- Attempt 2 (single automatic retry) ---
      const second = await runAttempt(2);
      addUsage(totalUsage, second.usage);

      setStatus("Validating retry...", "Checking", "run");
      validation = validateAnalysisJSON(second.text);
    }

    const elapsedSeconds = (performance.now() - startTime) / 1000;
    metricLatency.textContent = `${elapsedSeconds.toFixed(2)}s`;
    metricAttempts.textContent = `${attempts}`;
    metricValidFirst.textContent = validOnFirstTry ? "Yes" : "No";
    metricValidFirst.className = `metric-value ${validOnFirstTry ? "ok" : "no"}`;
    const tokenSummary = formatTokens(totalUsage.input, totalUsage.output, totalUsage.total);
    metricTokens.textContent = tokenSummary;
    const footerMetrics = `${elapsedSeconds.toFixed(2)}s • 1st try: ${validOnFirstTry ? "Yes" : "No"} • Tokens: ${tokenSummary}`;

    if (validation.valid) {
      outputEl.textContent = JSON.stringify(validation.data, null, 2);
      if (validOnFirstTry) {
        showError("");
        setStatus("Valid JSON on 1st try", "Valid", "ok");
        sendStickyNote(activeTabId, {
          status: "Valid",
          statusClass: "ok",
          data: validation.data,
          metrics: footerMetrics
        });
      } else {
        showError("1st attempt failed validation; retry succeeded.");
        setStatus("Valid JSON after retry", "Retried OK", "warn");
        sendStickyNote(activeTabId, {
          status: "Retried OK",
          statusClass: "warn",
          data: validation.data,
          error: "1st attempt failed validation; retry succeeded.",
          metrics: footerMetrics
        });
      }
    } else {
      showError(`Failed after retry: ${validation.error}`);
      setStatus("Invalid JSON after retry", "Invalid", "err");
      sendStickyNote(activeTabId, {
        status: "Invalid",
        statusClass: "err",
        rawText: outputEl.textContent,
        error: `Failed after retry: ${validation.error}`,
        metrics: footerMetrics
      });
    }
  } catch (err) {
    showError(err.message || String(err));
    setStatus("Error", "Failed", "err");
  } finally {
    analyzeBtn.disabled = false;
  }
});
