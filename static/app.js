const chatBox = document.getElementById("chatBox");
const micBtn = document.getElementById("micBtn");
const sendBtn = document.getElementById("sendBtn");
const textInput = document.getElementById("textInput");
const speakLastBtn = document.getElementById("speakLastBtn");
const endBtn = document.getElementById("endBtn");
const restartBtn = document.getElementById("restartBtn");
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
const newChatBtn = document.getElementById("newChatBtn");

let feedbackGenerated = false;
let sessionEnded = false;
let history = [];
let trustLevel = 5;
let lastSpoken = "";
let lastTone = "neutral";
let lastIsSupport = false;
let currentAudio = null;
let totalInTokens = 0;
let totalOutTokens = 0;
let recognition = null;
let isListening = false;

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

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
  if (trustLevel <= 3) trustBar.style.backgroundColor = "#c0392b";
  else if (trustLevel <= 6) trustBar.style.backgroundColor = "#c98b2e";
  else trustBar.style.backgroundColor = "#2f6f6d";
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

function stopAudio() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

async function speakText(text, isSupport = false, tone = "neutral") {
  lastSpoken = text;
  lastIsSupport = isSupport;
  lastTone = tone;
  stopAudio();

  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, is_support: isSupport, tone }),
    });
    if (!res.ok) throw new Error("TTS endpoint failed");

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    currentAudio = new Audio(url);
    currentAudio.onended = () => URL.revokeObjectURL(url);
    await currentAudio.play();
  } catch (err) {
    // Fallback to browser TTS if offline or blocked
    if (!("speechSynthesis" in window)) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-US";
    utter.rate = tone === "forceful" ? 1.05 : tone === "rushed" ? 0.98 : 0.88;
    utter.pitch = tone === "forceful" ? 1.08 : 0.92;
    window.speechSynthesis.speak(utter);
  }
}

function setSessionControlsDisabled(disabled) {
  micBtn.disabled = disabled || !SpeechRecognition;
  sendBtn.disabled = disabled;
  textInput.disabled = disabled;
  endBtn.disabled = disabled;
}
async function loadOpening() {
  sessionEnded = false;
  history = [];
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
    sessionEnded = false;
    feedbackGenerated = false;
    const res = await fetch("/api/opening");
    const data = await res.json();
    history.push({ role: "margaret", text: data.reply });
    appendMessage("margaret", data.reply);
    lastSpoken = data.reply;
    statusText.textContent = "Ready. Click the mic or type a message to respond.";
  } catch (err) {
    statusText.textContent = "Could not load opening line. Check backend server.";
  }
}

async function sendMessage(text) {
  if (sessionEnded) return;
  
  const clean = text.trim();
  if (!clean) return;

  textInput.value = "";
  sendBtn.disabled = true;
  micBtn.disabled = true;
  statusText.textContent = "Thinking...";

  appendMessage("student", clean);

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: clean,
        history: history,
        trust_level: trustLevel,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();

    history.push({ role: "student", text: clean });
    addUsage(data.usage);

    if (data.mode === "distress_support") {
      history.push({ role: "support", text: data.reply });
      appendMessage("support", data.reply, data.speaker_label);
      distressTitle.textContent = data.banner_title;
      distressText.textContent = data.reply;
      distressBanner.classList.add("show");
      cueText.textContent = data.cue;

      sessionEnded = true;
      setSessionControlsDisabled(true);
      if (isListening && recognition) recognition.stop();
      statusText.textContent = `${data.banner_title} — Generating session feedback...`;

      speakText(data.reply, true, "distressed");
      await getFeedback(true);
    } else {
      distressBanner.classList.remove("show");
      history.push({ role: "margaret", text: data.reply });
      appendMessage("margaret", data.reply, data.speaker_label);
      updateTrust(data.trust_level, `${data.cue} (Tone: ${data.student_tone})`);
      speakText(data.reply, false, data.student_tone);
      statusText.textContent = "Ready.";
    }
  } catch (err) {
    statusText.textContent = `Error: ${err.message}`;
  } finally {
    if (!sessionEnded) {
      sendBtn.disabled = false;
      micBtn.disabled = !SpeechRecognition;
    }
  }
}

async function getFeedback() {
  if (sessionEnded) return;
  if (history.length < 2) {
    statusText.textContent = "Have at least one exchange before requesting feedback.";
    return;
  }

  // Lock all controls immediately to prevent duplicate clicks or extra messages
  setSessionControlsDisabled(true);
  if (isListening && recognition) recognition.stop();
  stopAudio();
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
    statusText.textContent = 'Session ended. Click "Start New Chat" or "Restart" to begin a new conversation.';
  } catch (err) {
    setSessionControlsDisabled(false);
    statusText.textContent = `Feedback error: ${err.message}`;
  }
}

function setupMic() {
  if (!SpeechRecognition) {
    micBtn.disabled = true;
    micBtn.textContent = "Mic Unsupported (Use Text)";
    statusText.textContent = "Web Speech API not supported in this browser — use text input.";
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    isListening = true;
    micBtn.classList.add("listening");
    micBtn.textContent = "⏹ Listening... Click to Stop";
    statusText.textContent = "Listening to microphone...";
  };

  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    sendMessage(transcript);
  };

  recognition.onerror = (event) => {
    statusText.textContent = `Mic error: ${event.error}`;
  };

  recognition.onend = () => {
    isListening = false;
    micBtn.classList.remove("listening");
    micBtn.textContent = "🎤 Click to Speak";
  };
}

micBtn.addEventListener("click", () => {
  if (!recognition) return;
  if (isListening) recognition.stop();
  else {
    stopAudio();
    recognition.start();
  }
});

sendBtn.addEventListener("click", () => sendMessage(textInput.value));
textInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendMessage(textInput.value);
});
speakLastBtn.addEventListener("click", () => {
  if (lastSpoken) speakText(lastSpoken, lastIsSupport, lastTone);
});
endBtn.addEventListener("click", getFeedback);
restartBtn.addEventListener("click", loadOpening);

setupMic();
loadOpening();
newChatBtn.addEventListener("click", loadOpening);