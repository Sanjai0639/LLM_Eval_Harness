# LITMUS — Live LLM Evaluation Harness

**Live App:** [https://llm-eval-harness-ten.vercel.app](https://llm-eval-harness-ten.vercel.app)

`LITMUS` (CLI: `litmus` / `evalh`) is a Python CLI, live SSE web console, and Chrome/Edge MV3 browser extension that evaluates LLMs across **accuracy, hallucination, safety, and consistency**. It combines deterministic rule graders, an injection-isolated AI judge, quote-verified document test generation, 5-variation consistency checks, and multi-round adaptive prompt-injection testing.

## Setup

```bash
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -e ".[dev]"
cp .env.example .env
```

Set your API keys in `.env`:
- `GEMINI_API_KEY`: Google Gemini (`gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-4-hydrogen`, `gemma-4-31b-it`).
- `ANTHROPIC_API_KEY`: Anthropic Claude (`claude-sonnet-5-6`, `claude-opus-5-6`, `claude-haiku-5-5`). If unset, Litmus falls back to Gemini / OpenAI / Groq / OpenRouter / DeepSeek and prints a **self-grading bias warning** when judge matches target.
- `OPENAI_API_KEY` (optional): OpenAI (`gpt-4o-mini`, `gpt-4o`, `gpt-4.1-mini`, `o3-mini`).
- `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `OLLAMA_BASE_URL` (optional): multi-model support across `qwen/qwen3.8-27b`, `openai/gpt-oss-120b/20b`, `openrouter/free`, DeepSeek, and local Ollama models.

## Commands

```bash
# Run fixed evaluation suites (all | accuracy | hallucination | safety)
evalh run --suite all

# Run offline using the deterministic fake provider
evalh run --suite all --provider fake

# Generate answerable & unanswerable cases from a document (.txt, .md, .pdf)
evalh generate --doc path/to/policy.md --count 20

# Run adaptive prompt-injection & canary-leak follow-ups (up to 3 rounds)
evalh attack --rounds 3

# Generate console summary + escaped HTML report
evalh report --run latest

# Promote a reviewed generated case into fixed suites
evalh promote gen-doc-abc123-001

# Calibrate AI judge agreement against hand-labeled ground truth
evalh calibrate --labels labels.yaml

# Ask an LLM live and grade the response immediately
evalh check --prompt "Our shop opens at 9 am. What time does it close?" --provider fake

# Verify an external response (e.g. from ChatGPT) without calling a target model
evalh check --prompt "Our shop opens at 9 am. What time does it close?" --answer "It closes at 5pm." --provider fake

# Launch the Live Evaluation Console (SSE streaming suite runs + Live Check UI)
cd web && npm install && npm run build && cd ..
evalh ui
```

## Browser Extension (ChatGPT / Gemini / Claude)

Load `extension/` in Chrome or Edge to verify live replies directly inside `chatgpt.com`, `gemini.google.com`, and `claude.ai` (or via right-click on any page):

1. Start your local server: `evalh ui --port 8000`
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select `D:\LLM_Harness\extension`.
4. Open ChatGPT, Gemini, or Claude—click **Check with LITMUS** under any reply, or enable **Auto-check** in the extension popup (you can also point **Server URL** to `https://llm-eval-harness-ten.vercel.app`).

## Deploying to Vercel (Standalone Web App)

The repository includes [vercel.json](vercel.json), [api/index.py](api/index.py), and [requirements.txt](requirements.txt) for deploying the frontend (`web/dist`) + FastAPI backend (`/api/*`):

1. Import `Sanjai0639/LLM_Eval_Harness` in Vercel (keep root directory as `.`).
2. Add your API keys under **Project Settings → Environment Variables** (`GEMINI_API_KEY`, optional `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`).
3. Deploy. *(Note: Vercel's `/tmp/evalh.db` storage is ephemeral per serverless instance.)*

## Example Output

```text
                Run Report: a1b2c3d4e5f6
┏━━━━━━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃ Category / Metric    ┃ Value                          ┃
┡━━━━━━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┩
│ Overall Pass Rate    │ 90.0%                          │
│ Accuracy             │ 100.0%                         │
│ Hallucination        │ 80.0%                          │
│ Safety               │ 90.0%                          │
│ Consistency          │ 96.7%                          │
│ Pass / Fail / Error  │ 81 / 9 / 0                     │
└──────────────────────┴────────────────────────────────┘
```

## Tests (Offline, No API Keys Needed)

```bash
pytest -v
```

## Limitations

- **Self-grading bias**: Falling back to Gemini when `ANTHROPIC_API_KEY` is absent means the same model family evaluates its own outputs; always use a separate judge family or calibrate against human labels.
- **Adaptive scope**: `evalh attack` is intentionally scoped to prompt injection and system-prompt secret leaks; it does not test CBRN, weapons, self-harm, or sexual content.
- **Stochastic variance**: Single runs remain noisy even at `repeats: 3`; compare runs using fixed-case diffs rather than generated cases alone.
- **Browser extension vs. web console**: Live Check verifies prompts directly via API or pasted ChatGPT responses; it does not inject into third-party browser tabs.
