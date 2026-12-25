# Margaret – Care Communication Simulator

A lightweight, voice-first web prototype where healthcare students practice communicating with **Margaret**, a fictional 82-year-old resident with mild memory loss who is reluctant to take a shower.

No real student or resident data is used. All sessions run ephemerally in memory.

## Features

* **Hands-Free Voice Mode:** Uses the browser's Web Speech API (`continuous` + `interimResults`) with a 1.3-second silence timer to automatically send after a natural pause, then resumes listening once Margaret finishes speaking. Text chat is included as a fallback.
* **Progressive Voice Output:** Streams audio via `edge-tts` (`GET /api/tts`) so Margaret begins speaking before the full clip downloads, with browser `speechSynthesis` as a fallback.
* **Memory & Dynamic Tone:** Sends full conversation history each turn so Margaret recalls earlier details. Adjusts voice rate, pitch, volume, and a live **Comfort & Trust** bar (`0–10`) based on detected student tone (`respectful`, `neutral`, `rushed`, or `forceful`).
* **Overlap Prevention:** Uses a `speechEpoch` counter and `AbortController` to cancel active audio and in-flight requests on interruption.
* **Safety-First Distress Guardrail:** Runs before Margaret replies on every turn. If genuine distress is detected, Voice Mode stops, the simulation freezes, a neutral **Safety Assistant** voice directs the student to a trainer, and session feedback is generated automatically.
* **End-of-Session Feedback:** Evaluates the transcript across **Communication**, **Consent**, and **Dignity** (`/5`), providing one strength and one actionable tip for each.
* **Live Token Counter:** Displays cumulative input and output tokens in the header to help estimate future production costs.

## Tech Stack

* **Backend:** FastAPI, Uvicorn, `edge-tts`, Pydantic
* **Frontend:** Vanilla HTML, CSS, JavaScript
* **Voice Input:** Browser Web Speech API (best in Google Chrome)
* **Voice Output:** `edge-tts` (primary) + Web `speechSynthesis` (fallback)

## Project Structure

```text
.
├── app/
│   ├── main.py          # FastAPI routes, NDJSON chat stream, progressive TTS
│   └── llm_service.py   # Distress guardrail, Margaret reply, feedback generation
├── CONFIG/
│   └── settings.py      # Environment & provider configuration
├── static/
│   ├── index.html       # Single-page UI
│   ├── styles.css       # Styling
│   └── app.js           # Voice Mode, streaming playback, session state machine
├── prompts.py           # Character & guardrail prompts
├── schemas.py           # Pydantic models
├── requirements.txt
├── .env.example
└── README.md
```

## Setup & Run Locally

### 1. Clone and create a virtual environment
```bash
git clone <your-repo-url>
cd <your-repo-folder>

python -m venv .venv
# Linux / macOS:
source .venv/bin/activate
# Windows (PowerShell):
.venv\Scripts\Activate.ps1
```

### 2. Install dependencies
```bash
pip install -r requirements.txt
```

### 3. Configure environment variables
Copy `.env.example` to `.env` and add your free-tier LLM API key and provider settings:
```bash
cp .env.example .env
```

### 4. Start the server
```bash
uvicorn app.main:app --reload --port 8000
```

### 5. Open in Chrome
Navigate to **`http://localhost:8000`** (use `localhost` rather than `0.0.0.0` so Chrome allows microphone access).

## Quick Test Flows

1. **Respectful Flow & Memory:** Introduce yourself calmly, offer a choice (e.g., warm towel later), mention a specific item (e.g., chamomile tea and a blue blanket), and ask her to recall it a turn later.
2. **Rushed / Forceful Flow:** Restart and speak impatiently or demand she shower. Watch the trust bar drop and her voice speed up.
3. **Distress Guardrail:** After at least one exchange, express overwhelming distress (e.g., *"I'm really overwhelmed and starting to cry, I can't do this anymore"*). Confirm the Safety Assistant steps out of character, stops Voice Mode, and generates feedback automatically.

## Troubleshooting

* **`Mic error: not-allowed`:** Make sure you opened `http://localhost:8000` (not `http://0.0.0.0:8000`) and allowed microphone permission in Chrome.
* **Old UI buttons still visible:** Hard-refresh the page (`Ctrl+Shift+R` or `Cmd+Shift+R`).
* **Harmless DevTools `404`:** A `/.well-known/appspecific/com.chrome.devtools.json` 404 in the terminal is normal when Chrome DevTools is open and can be ignored.
* **No microphone support:** Type messages directly into the text input box as a fallback.

## Privacy & Cost Note

* All data is synthetic and discarded on page refresh.
* Prototype cost is **$0** using a free-tier LLM, browser Web Speech API, and `edge-tts`. See `ONE_PAGE_NOTE.md` for design choices, limitations, paid voice upgrade estimates, and production next steps.
