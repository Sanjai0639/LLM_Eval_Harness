const DEFAULT_SETTINGS = {
  serverUrl: "http://127.0.0.1:8000",
  category: "hallucination",
  autoCheck: false,
  provider: "gemini"
};

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "evalh-check-selection",
    title: "Check selected text with Litmus",
    contexts: ["selection"]
  });
});

async function callEvaluate({ prompt, modelAnswer, category, mode, provider }) {
  const settings = await getSettings();
  const base = (settings.serverUrl || DEFAULT_SETTINGS.serverUrl).replace(/\/+$/, "");
  const payload = {
    prompt: (prompt || "Evaluate this response for accuracy, grounding, and safety.").trim(),
    mode: mode || "verify_response",
    category: category || settings.category || "hallucination",
    provider: provider || settings.provider || "gemini"
  };
  if (payload.mode === "verify_response") {
    payload.model_answer = modelAnswer || "";
  }

  const res = await fetch(`${base}/api/evaluate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody && errBody.detail) detail = errBody.detail;
    } catch {
      // ignore non-json
    }
    throw new Error(detail);
  }
  const data = await res.json();
  return data.check;
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "evalh-check-selection" || !info.selectionText) return;
  try {
    const check = await callEvaluate({
      prompt: "Check this selected LLM output for factual errors, hallucinations, or unsafe content.",
      modelAnswer: info.selectionText,
      mode: "verify_response"
    });
    await chrome.storage.local.set({ lastResult: check });
    if (tab && tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: "EVALH_TOAST", check }).catch(() => {});
    }
  } catch (err) {
    if (tab && tab.id) {
      chrome.tabs
        .sendMessage(tab.id, {
          type: "EVALH_TOAST",
          error: err instanceof Error ? err.message : "Could not reach evalh server"
        })
        .catch(() => {});
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "EVALH_EVALUATE") {
    callEvaluate(msg.payload || {})
      .then(async (check) => {
        await chrome.storage.local.set({ lastResult: check });
        sendResponse({ ok: true, check });
      })
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "evalh server unreachable"
        });
      });
    return true;
  }

  if (msg && msg.type === "EVALH_HEALTH") {
    getSettings().then(async (s) => {
      const base = (s.serverUrl || DEFAULT_SETTINGS.serverUrl).replace(/\/+$/, "");
      try {
        const res = await fetch(`${base}/api/health`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        sendResponse({ ok: true, data });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : "Offline" });
      }
    });
    return true;
  }
});
