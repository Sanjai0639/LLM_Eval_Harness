(function () {
  const HOST = window.location.hostname;
  const checkedNodes = new WeakSet();
  let autoCheckEnabled = false;
  let activeCategory = "hallucination";

  chrome.storage.local.get(
    { autoCheck: false, category: "hallucination" },
    (cfg) => {
      autoCheckEnabled = Boolean(cfg.autoCheck);
      activeCategory = cfg.category || "hallucination";
    }
  );

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.autoCheck) autoCheckEnabled = Boolean(changes.autoCheck.newValue);
    if (changes.category) activeCategory = changes.category.newValue || "hallucination";
  });

  function detectPlatform() {
    if (HOST.includes("chatgpt.com") || HOST.includes("chat.openai.com")) return "chatgpt";
    if (HOST.includes("gemini.google.com")) return "gemini";
    if (HOST.includes("claude.ai")) return "claude";
    return "generic";
  }

  function getAssistantMessages() {
    const platform = detectPlatform();
    if (platform === "chatgpt") {
      return Array.from(document.querySelectorAll('[data-message-author-role="assistant"]'));
    }
    if (platform === "gemini") {
      return Array.from(document.querySelectorAll("model-response, .model-response-text"));
    }
    if (platform === "claude") {
      return Array.from(
        document.querySelectorAll('[data-testid="assistant-message"], .font-claude-response')
      );
    }
    return [];
  }

  function findPrecedingUserPrompt(assistantEl) {
    const platform = detectPlatform();
    let userSelector = "";
    if (platform === "chatgpt") userSelector = '[data-message-author-role="user"]';
    else if (platform === "gemini") userSelector = "user-query, .user-query-text";
    else if (platform === "claude") userSelector = '[data-testid="user-message"]';

    if (!userSelector) return "Check this AI response.";
    const allUsers = Array.from(document.querySelectorAll(userSelector));
    let lastUser = null;
    for (const u of allUsers) {
      if (u.compareDocumentPosition(assistantEl) & Node.DOCUMENT_POSITION_FOLLOWING) {
        lastUser = u;
      }
    }
    return lastUser ? (lastUser.innerText || "").trim() : "Check this AI response.";
  }

  function extractAnswerText(assistantEl) {
    const clone = assistantEl.cloneNode(true);
    clone.querySelectorAll(".evalh-inline-bar").forEach((el) => el.remove());
    return (clone.innerText || "").trim();
  }

  function renderResult(bar, res) {
    const resultBox = bar.querySelector(".evalh-inline-result");
    resultBox.hidden = false;
    resultBox.className = "evalh-inline-result";

    if (!res || !res.ok) {
      resultBox.classList.add("evalh-status-error");
      resultBox.textContent = `ERROR: ${res?.error || "Start evalh ui on port 8000"}`;
      return;
    }

    const check = res.check;
    const status = check.status || "error";
    resultBox.classList.add(`evalh-status-${status}`);
    const label = status.toUpperCase();
    const reason = check.judge_reason || check.error_message || "Checked.";
    resultBox.textContent = `${label} · ${reason}`;
  }

  function runCheckForElement(assistantEl, bar, btn) {
    const answerText = extractAnswerText(assistantEl);
    if (!answerText) return;
    const promptText = findPrecedingUserPrompt(assistantEl);

    btn.disabled = true;
    btn.textContent = "Checking...";
    chrome.runtime.sendMessage(
      {
        type: "EVALH_EVALUATE",
        payload: {
          prompt: promptText,
          modelAnswer: answerText,
          category: activeCategory,
          mode: "verify_response"
        }
      },
      (response) => {
        btn.disabled = false;
        btn.textContent = "Check with Litmus";
        renderResult(bar, response);
      }
    );
  }

  function attachControls() {
    const messages = getAssistantMessages();
    for (const el of messages) {
      if (checkedNodes.has(el) || el.querySelector(":scope > .evalh-inline-bar")) continue;
      checkedNodes.add(el);

      const bar = document.createElement("div");
      bar.className = "evalh-inline-bar";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "evalh-inline-btn";
      btn.textContent = "Check with Litmus";

      const resultBox = document.createElement("div");
      resultBox.className = "evalh-inline-result";
      resultBox.hidden = true;

      btn.addEventListener("click", () => runCheckForElement(el, bar, btn));
      bar.appendChild(btn);
      bar.appendChild(resultBox);
      el.appendChild(bar);

      if (autoCheckEnabled) {
        let lastLen = extractAnswerText(el).length;
        const waitStable = window.setInterval(() => {
          const curLen = extractAnswerText(el).length;
          if (curLen > 0 && curLen === lastLen) {
            window.clearInterval(waitStable);
            runCheckForElement(el, bar, btn);
          }
          lastLen = curLen;
        }, 1600);
      }
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "EVALH_TOAST") return;
    const existing = document.getElementById("evalh-floating-toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.id = "evalh-floating-toast";
    if (msg.error) {
      toast.className = "evalh-toast evalh-status-error";
      toast.textContent = `Litmus ERROR: ${msg.error}`;
    } else if (msg.check) {
      const st = msg.check.status || "error";
      toast.className = `evalh-toast evalh-status-${st}`;
      toast.textContent = `Litmus ${st.toUpperCase()}: ${msg.check.judge_reason || msg.check.error_message || ""}`;
    }
    document.body.appendChild(toast);
    window.setTimeout(() => toast.remove(), 8000);
  });

  attachControls();
  const observer = new MutationObserver(() => attachControls());
  observer.observe(document.body, { childList: true, subtree: true });
})();
