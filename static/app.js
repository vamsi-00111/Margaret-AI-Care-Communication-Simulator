// --- DOM Elements ---
const chatBox = document.getElementById("chatBox");
const voiceModeBtn = document.getElementById("voiceModeBtn");
const sendBtn = document.getElementById("sendBtn");
const textInput = document.getElementById("textInput");
const speakLastBtn = document.getElementById("speakLastBtn");
const endBtn = document.getElementById("endBtn");
const restartBtn = document.getElementById("restartBtn");
const newChatBtn = document.getElementById("newChatBtn");
const statusText = document.getElementById("statusText");
const trustValue = document.getElementById("trustValue");
const trustBar = document.getElementById("trustBar");
const cueText = document.getElementById("cueText");
const distressBanner = document.getElementById("distressBanner");
const distressTitle = document.getElementById("distressTitle");
const distressText = document.getElementById("distressText");
const feedbackPanel = document.getElementById("feedbackPanel");
const overallSummary = document.getElementById("overallSummary");
const feedbackGrid = document.getElementById("feedbackGrid");
const tokenBadge = document.getElementById("tokenBadge");

// --- Session & Audio State ---
let history = [];
let trustLevel = 5;
let sessionEnded = false;
let feedbackGenerated = false;
let totalInTokens = 0;
let silenceTimer = null;
let finalTranscript = "";
let interimTranscript = "";
const SILENCE_DELAY_MS = 1300; // pause after last word before sending
let totalOutTokens = 0;

let lastSpoken = "";
let lastTone = "neutral";
let lastIsSupport = false;

let currentAudio = null;
let currentChatAbort = null;
let isSpeaking = false;
let speechEpoch = 0;

let recognition = null;
let isListening = false;
let voiceModeActive = false;
let isWaitingForReply = false;

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

// --- UI Helpers ---
function addUsage(usage) {
  if (!usage) return;
  totalInTokens += usage.input_tokens || 0;
  totalOutTokens += usage.output_tokens || 0;
  tokenBadge.textContent = `Tokens: ${totalInTokens} in / ${totalOutTokens} out`;
}

function updateTrust(level, cue) {
  trustLevel = Math.max(0, Math.min(10, level));
  trustValue.textContent = `${trustLevel} / 10`;
  trustBar.style.width = `${trustLevel * 10}%`;
  trustBar.style.backgroundColor =
    trustLevel <= 3 ? "#c0392b" : trustLevel <= 6 ? "#c98b2e" : "#2f6f6d";
  if (cue) cueText.textContent = cue;
}

function appendMessage(role, text, speakerLabel = null) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  const label = speakerLabel || (role === "student" ? "Student" : "Margaret");
  div.innerHTML = `<div class="role"></div><div></div>`;
  div.firstChild.textContent = label;
  div.lastChild.textContent = text;
  chatBox.appendChild(div);
  chatBox.scrollTop = chatBox.scrollHeight;
}

function setSessionControlsDisabled(disabled) {
  if (voiceModeBtn) voiceModeBtn.disabled = disabled || !SpeechRecognition;
  sendBtn.disabled = disabled;
  textInput.disabled = disabled;
  endBtn.disabled = disabled;
}

// --- Progressive Audio Playback ---
function stopAudio() {
  speechEpoch += 1;
  isSpeaking = false;

  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speakWithBrowserFallback(text, tone, epoch) {
  if (!("speechSynthesis" in window) || epoch !== speechEpoch) {
    if (epoch === speechEpoch) isSpeaking = false;
    return;
  }

  const done = () => {
    if (epoch === speechEpoch) {
      isSpeaking = false;
      if (voiceModeActive && !sessionEnded) {
        statusText.textContent = "Voice mode active — listening...";
        setTimeout(startListeningSafely, 250);
      }
    }
  };

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "en-US";
  utter.rate = tone === "forceful" ? 1.05 : tone === "rushed" ? 0.98 : 0.88;
  utter.pitch = tone === "forceful" ? 1.08 : 0.92;
  utter.onend = done;
  utter.onerror = done;
  window.speechSynthesis.speak(utter);
}

function speakText(text, isSupport = false, tone = "neutral") {
  const clean = (text || "").trim();
  if (!clean) return;

  lastSpoken = clean;
  lastIsSupport = isSupport;
  lastTone = tone;

  stopAudio();
  const myEpoch = speechEpoch;
  isSpeaking = true;

  const params = new URLSearchParams({
    text: clean,
    tone,
    is_support: String(isSupport),
  });

  const audio = new Audio();
  audio.preload = "auto";
  audio.src = `/api/tts?${params.toString()}`;
  currentAudio = audio;

  const finish = () => {
    if (currentAudio === audio) currentAudio = null;
    if (myEpoch === speechEpoch) {
      isSpeaking = false;
      if (voiceModeActive && !sessionEnded) {
        statusText.textContent = "Voice mode active — listening...";
        setTimeout(startListeningSafely, 250);
      }
    }
  };

  audio.onended = finish;
  audio.onerror = () => {
    if (currentAudio === audio) currentAudio = null;
    speakWithBrowserFallback(clean, tone, myEpoch);
  };

  audio.play().catch(() => {
    if (currentAudio === audio) currentAudio = null;
    if (myEpoch === speechEpoch) isSpeaking = false;
  });
}

// --- Session Flow ---
async function loadOpening() {
  stopVoiceMode();
  isWaitingForReply = false;
  stopAudio();
  if (currentChatAbort) {
    currentChatAbort.abort();
    currentChatAbort = null;
  }

  history = [];
  sessionEnded = false;
  feedbackGenerated = false;
  lastSpoken = "";
  lastTone = "neutral";
  lastIsSupport = false;
  totalInTokens = 0;
  totalOutTokens = 0;

  tokenBadge.textContent = "Tokens: 0 in / 0 out";
  chatBox.innerHTML = "";
  distressBanner.classList.remove("show");
  distressTitle.textContent = "";
  distressText.textContent = "";
  feedbackPanel.classList.remove("show");
  setSessionControlsDisabled(false);
  updateTrust(5, "Start by introducing yourself calmly and asking how she is feeling.");

  try {
    const res = await fetch("/api/opening");
    const data = await res.json();
    history.push({ role: "margaret", text: data.reply });
    appendMessage("margaret", data.reply);
    lastSpoken = data.reply;
    statusText.textContent = "Ready. Click Start Voice Mode or type a message to respond.";
  } catch (err) {
    statusText.textContent = "Could not load opening line. Check backend server.";
  }
}

async function sendMessage(text) {
  if (sessionEnded) return;
  const clean = text.trim();
  if (!clean) return;

  const wasInterrupted = isSpeaking;
  stopAudio();
  if (currentChatAbort) {
    currentChatAbort.abort();
    currentChatAbort = null;
  }

  textInput.value = "";
  sendBtn.disabled = true;
  if (voiceModeBtn) voiceModeBtn.disabled = true;
  isWaitingForReply = true;
  statusText.textContent = wasInterrupted ? "Interrupted — thinking..." : "Thinking...";

  appendMessage("student", clean);

  // Placeholder bubble for progressive text streaming
  const msgDiv = document.createElement("div");
  msgDiv.className = "msg margaret";
  msgDiv.innerHTML = `<div class="role">Margaret</div><div></div>`;
  const textNode = msgDiv.lastChild;
  let appended = false;
  let fullReply = "";

  const controller = new AbortController();
  currentChatAbort = controller;

  try {
    const res = await fetch("/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: clean,
        history,
        trust_level: trustLevel,
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(await res.text());

    history.push({ role: "student", text: clean });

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
        if (!line.trim()) continue;
        const evt = JSON.parse(line);

        if (evt.type === "error") {
          throw new Error(evt.detail);
        }

        if (evt.type === "distress") {
          addUsage(evt.usage);
          history.push({ role: "support", text: evt.reply });
          appendMessage("support", evt.reply, evt.speaker_label);
          distressTitle.textContent = evt.banner_title;
          distressText.textContent = evt.reply;
          distressBanner.classList.add("show");
          cueText.textContent = evt.cue;

          sessionEnded = true;
          stopVoiceMode();
          setSessionControlsDisabled(true);

          speakText(evt.reply, true, "distressed");
          await getFeedback(true);
          return;
        }

        if (evt.type === "delta") {
          if (!appended) {
            chatBox.appendChild(msgDiv);
            appended = true;
          }
          fullReply += evt.text;
          textNode.textContent = fullReply;
          chatBox.scrollTop = chatBox.scrollHeight;
        }

        if (evt.type === "done") {
          addUsage(evt.usage);
          distressBanner.classList.remove("show");
          history.push({ role: "margaret", text: evt.reply });
          updateTrust(evt.trust_level, `${evt.cue} (Tone: ${evt.student_tone})`);

          // Single continuous progressive stream — no pauses between sentences
          speakText(evt.reply, false, evt.student_tone);
          statusText.textContent = voiceModeActive ? "Speaking..." : "Ready.";
        }
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      statusText.textContent = `Error: ${err.message}`;
    }
  } finally {
    isWaitingForReply = false;
    if (currentChatAbort === controller) currentChatAbort = null;
    if (!sessionEnded) {
      sendBtn.disabled = false;
      if (voiceModeBtn) voiceModeBtn.disabled = !SpeechRecognition;
    }
  }
}

async function getFeedback(fromGuardrail = false) {
  if (feedbackGenerated) return;
  if (history.length < 2) {
    statusText.textContent = "Have at least one exchange before requesting feedback.";
    return;
  }

  feedbackGenerated = true;
  stopVoiceMode();
  setSessionControlsDisabled(true);
  if (!fromGuardrail) {
    stopAudio();
  }
  statusText.textContent = "Generating feedback...";

  try {
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ history }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    addUsage(data.usage);

    const fb = data.feedback;
    overallSummary.textContent = fb.overall_summary;
    const pillars = [
      ["Communication", fb.communication],
      ["Consent", fb.consent],
      ["Dignity", fb.dignity],
    ];
    feedbackGrid.innerHTML = pillars
      .map(
        ([name, p]) => `
        <div class="pillar">
          <h3><span>${name}</span><span>${p.score}/5</span></h3>
          <p><strong>Strength:</strong> ${p.strength}</p>
          <p><strong>Next tip:</strong> ${p.tip}</p>
        </div>`
      )
      .join("");

    sessionEnded = true;
    feedbackPanel.classList.add("show");
    feedbackPanel.scrollIntoView({ behavior: "smooth" });
    statusText.textContent = fromGuardrail
      ? 'Simulation paused — feedback ready. Click "Start New Chat" or "Restart" to begin a new session.'
      : 'Session ended. Click "Start New Chat" or "Restart" to begin a new conversation.';
  } catch (err) {
    feedbackGenerated = false;
    if (!fromGuardrail) setSessionControlsDisabled(false);
    statusText.textContent = `Feedback error: ${err.message}`;
  }
}
// --- Hands-Free Voice Mode (with pause/silence auto-send) ---
function clearSilenceTimer() {
  if (silenceTimer) {
    clearTimeout(silenceTimer);
    silenceTimer = null;
  }
}

function flushVoiceTranscript() {
  clearSilenceTimer();
  const combined = `${finalTranscript} ${interimTranscript}`.trim();
  finalTranscript = "";
  interimTranscript = "";

  if (!combined) return;

  // Stop listening while waiting for Margaret's reply
  isWaitingForReply = true;
  if (recognition && isListening) {
    try {
      recognition.stop();
    } catch (_) {}
  }

  sendMessage(combined);
}

function startListeningSafely() {
  if (!recognition || isListening || sessionEnded || isSpeaking || isWaitingForReply) return;
  finalTranscript = "";
  interimTranscript = "";
  clearSilenceTimer();
  try {
    recognition.start();
  } catch (err) {
    // Browser may throw InvalidStateError if recognition is still stopping
  }
}

function stopVoiceMode() {
  voiceModeActive = false;
  clearSilenceTimer();
  finalTranscript = "";
  interimTranscript = "";

  if (voiceModeBtn) {
    voiceModeBtn.textContent = "🎙 Start Voice Mode";
    voiceModeBtn.classList.remove("listening");
  }
  if (isListening && recognition) {
    try {
      recognition.stop();
    } catch (_) {}
  }
}

function toggleVoiceMode() {
  if (!recognition || sessionEnded) return;

  if (voiceModeActive) {
    stopVoiceMode();
    statusText.textContent = "Voice mode paused.";
    return;
  }

  voiceModeActive = true;
  if (voiceModeBtn) {
    voiceModeBtn.textContent = "⏹ Stop Voice Mode";
    voiceModeBtn.classList.add("listening");
  }
  stopAudio();
  statusText.textContent = "Voice mode active — listening...";
  startListeningSafely();
}

// --- Voice Input (Web Speech API) ---
function setupMic() {
  if (!SpeechRecognition) {
    if (voiceModeBtn) {
      voiceModeBtn.disabled = true;
      voiceModeBtn.textContent = "Voice Mode Unsupported (Use Text)";
    }
    statusText.textContent = "Web Speech API not supported in this browser — use text input.";
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    isListening = true;
    statusText.textContent = "Voice mode active — listening...";
  };

  recognition.onresult = (event) => {
    if (!voiceModeActive || sessionEnded || isWaitingForReply) return;

    interimTranscript = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) {
        finalTranscript += result[0].transcript + " ";
      } else {
        interimTranscript += result[0].transcript;
      }
    }

    const preview = `${finalTranscript} ${interimTranscript}`.trim();
    if (preview) {
      statusText.textContent = `Listening: "${preview}"`;
      // Reset pause timer on every new word
      clearSilenceTimer();
      silenceTimer = setTimeout(flushVoiceTranscript, SILENCE_DELAY_MS);
    }
  };

  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      stopVoiceMode();
      statusText.textContent = "Mic blocked — open http://localhost:8000 and allow microphone access.";
      return;
    }
    if (event.error === "no-speech" || event.error === "aborted") {
      return;
    }
    statusText.textContent = `Mic error: ${event.error}`;
  };

  recognition.onend = () => {
    isListening = false;
    clearSilenceTimer();

    // If anything was captured right as recognition ended, send it
    const leftover = `${finalTranscript} ${interimTranscript}`.trim();
    if (leftover && voiceModeActive && !sessionEnded && !isWaitingForReply) {
      finalTranscript = "";
      interimTranscript = "";
      isWaitingForReply = true;
      sendMessage(leftover);
      return;
    }

    if (voiceModeActive && !sessionEnded && !isSpeaking && !isWaitingForReply) {
      setTimeout(startListeningSafely, 300);
    }
  };
}
// --- Event Listeners & Init ---
if (voiceModeBtn) voiceModeBtn.addEventListener("click", toggleVoiceMode);
sendBtn.addEventListener("click", () => sendMessage(textInput.value));
textInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendMessage(textInput.value);
});
speakLastBtn.addEventListener("click", () => {
  if (lastSpoken) speakText(lastSpoken, lastIsSupport, lastTone);
});
endBtn.addEventListener("click", () => getFeedback(false));
restartBtn.addEventListener("click", loadOpening);
if (newChatBtn) newChatBtn.addEventListener("click", loadOpening);

setupMic();
loadOpening();