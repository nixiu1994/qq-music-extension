/* 不显示的后台页：弹窗关闭后继续播歌，扫码时也继续查询结果。 */
const audio = new Audio();
let activeToken = 0;
let playbackVolume = 1;

function clampVolume(value) {
  const next = Number(value);
  if (!Number.isFinite(next)) return playbackVolume;
  return Math.max(0, Math.min(1, next));
}

function applyVolume(value) {
  playbackVolume = clampVolume(value);
  try {
    audio.volume = playbackVolume;
  } catch (err) {
    /* 个别环境下写 volume 失败时忽略。 */
  }
  return playbackVolume;
}

chrome.storage.local.get("volume").then((data) => {
  if (data && typeof data.volume === "number") applyVolume(data.volume);
}).catch(() => {});

function snapshot() {
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  return {
    token: activeToken,
    src: audio.currentSrc || "",
    currentTime: audio.currentTime || 0,
    duration,
    paused: audio.paused,
    ended: audio.ended,
    volume: playbackVolume
  };
}

function publish(extra) {
  const pending = chrome.runtime.sendMessage(Object.assign({ type: "OFFSCREEN_EVENT" }, snapshot(), extra || {}));
  if (pending && typeof pending.catch === "function") pending.catch(() => {});
}

let lastPush = 0;
audio.addEventListener("timeupdate", () => {
  const now = Date.now();
  if (now - lastPush < 500) return;
  lastPush = now;
  publish();
});
audio.addEventListener("play", () => publish());
audio.addEventListener("pause", () => publish());
audio.addEventListener("ended", () => publish({ ended: true }));
audio.addEventListener("error", () => publish({ error: true }));

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "OFFSCREEN_CMD") return;
  if (message.command === "play") {
    activeToken = message.token || 0;
    audio.loop = Boolean(message.loop);
    if (typeof message.volume === "number") applyVolume(message.volume);
    else applyVolume(playbackVolume);
    audio.src = message.url || "";
    audio.play().then(() => sendResponse({ ok: true })).catch((err) => {
      sendResponse({ ok: false, message: err && err.message ? err.message : "播放没有开始。" });
    });
    return true;
  }
  if (message.command === "volume") {
    sendResponse({ ok: true, volume: applyVolume(message.value) });
    return;
  }
  if (message.command === "pause") {
    audio.pause();
    sendResponse(Object.assign({ ok: true }, snapshot()));
    return;
  }
  if (message.command === "resume") {
    audio.play().then(() => sendResponse(Object.assign({ ok: true }, snapshot()))).catch((err) => {
      sendResponse({ ok: false, message: err && err.message ? err.message : "播放没有开始。" });
    });
    return true;
  }
  if (message.command === "seek") {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const requested = Number(message.seconds);
    if (!duration || !Number.isFinite(requested)) {
      sendResponse({ ok: false });
      return;
    }
    const limit = duration > 0.3 ? duration - 0.05 : duration;
    try {
      audio.currentTime = Math.max(0, Math.min(limit, requested));
    } catch (err) {
      sendResponse({ ok: false });
      return;
    }
    const finish = () => sendResponse(Object.assign({ ok: true }, snapshot()));
    if (!audio.paused) {
      finish();
      return;
    }
    audio.play().then(finish).catch(() => finish());
    return true;
  }
  if (message.command === "loop") {
    audio.loop = Boolean(message.on);
    sendResponse({ ok: true });
    return;
  }
  if (message.command === "stop") {
    activeToken = 0;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    sendResponse({ ok: true });
    return;
  }
  if (message.command === "state") {
    sendResponse(Object.assign({ ok: true }, snapshot()));
  }
});

setInterval(() => {
  const pending = chrome.runtime.sendMessage({ type: "QR_TICK" });
  if (pending && typeof pending.catch === "function") pending.catch(() => {});
}, 2000);
