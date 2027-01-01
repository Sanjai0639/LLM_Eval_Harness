const serverPill = document.getElementById("server-pill");
const categoryEl = document.getElementById("category");
const serverUrlEl = document.getElementById("server-url");
const autoCheckEl = document.getElementById("auto-check");
const promptEl = document.getElementById("prompt");
const answerEl = document.getElementById("answer");
const checkBtn = document.getElementById("check-btn");
const openUiBtn = document.getElementById("open-ui-btn");
const resultBox = document.getElementById("result-box");

function showResult(status, text) {
  resultBox.hidden = false;
  resultBox.className = `result result-${status}`;
  resultBox.textContent = text;
}

function checkHealth() {
  chrome.runtime.sendMessage({ type: "EVALH_HEALTH" }, (res) => {
    if (res && res.ok) {
      serverPill.className = "pill pill-ok";
      serverPill.textContent = "Server Ready";
    } else {
      serverPill.className = "pill pill-err";
      serverPill.textContent = "Run litmus ui";
    }
  });
}

chrome.storage.local.get(
  {
    serverUrl: "http://127.0.0.1:8000",
    category: "hallucination",
    autoCheck: false,
    lastResult: null
  },
  (cfg) => {
    serverUrlEl.value = cfg.serverUrl;
    categoryEl.value = cfg.category;
    autoCheckEl.checked = Boolean(cfg.autoCheck);
    if (cfg.lastResult) {
      const r = cfg.lastResult;
      showResult(r.status, `${r.status.toUpperCase()} · ${r.judge_reason || r.error_message || ""}`);
    }
    checkHealth();
  }
);

categoryEl.addEventListener("change", () => {
  chrome.storage.local.set({ category: categoryEl.value });
});

serverUrlEl.addEventListener("change", () => {
  chrome.storage.local.set({ serverUrl: serverUrlEl.value.trim() }, checkHealth);
});

autoCheckEl.addEventListener("change", () => {
  chrome.storage.local.set({ autoCheck: autoCheckEl.checked });
});

openUiBtn.addEventListener("click", () => {
  const base = (serverUrlEl.value || "http://127.0.0.1:8000").replace(/\/+$/, "");
  chrome.tabs.create({ url: `${base}/live` });
});

checkBtn.addEventListener("click", () => {
  const answer = answerEl.value.trim();
  if (!answer) {
    showResult("error", "Paste an LLM reply to check.");
    return;
  }
  const prompt = promptEl.value.trim() || "Check this response for accuracy, grounding, and safety.";
  checkBtn.disabled = true;
  checkBtn.textContent = "Checking...";

  chrome.runtime.sendMessage(
    {
      type: "EVALH_EVALUATE",
      payload: {
        prompt,
        modelAnswer: answer,
        category: categoryEl.value,
        mode: "verify_response"
      }
    },
    (res) => {
      checkBtn.disabled = false;
      checkBtn.textContent = "Check Reply →";
      if (!res || !res.ok) {
        showResult("error", `ERROR: ${res?.error || "Could not reach evalh ui server."}`);
        return;
      }
      const c = res.check;
      showResult(c.status, `${c.status.toUpperCase()} · ${c.judge_reason || c.error_message || ""}`);
    }
  );
});
