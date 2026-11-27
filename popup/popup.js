const QQ_MUSIC_URL = "https://y.qq.com/";
const PLAYER_URL = "https://y.qq.com/n/ryqq_v2/player";

const emptyEl = document.getElementById("empty");
const playerEl = document.getElementById("player");
const statusEl = document.getElementById("status");
const searchEl = document.getElementById("search");
const historyEl = document.getElementById("history");
const coverEl = document.getElementById("cover");

let targetTabId = null;
let historyItems = [];
let statusTimer = 0;

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const remain = whole % 60;
  return minutes + ":" + String(remain).padStart(2, "0");
}

function showStatus(text, ok) {
  statusEl.textContent = text || "";
  statusEl.classList.toggle("ok", Boolean(ok) && Boolean(text));
  if (statusTimer) clearTimeout(statusTimer);
  if (text) statusTimer = setTimeout(() => {
    statusEl.textContent = "";
    statusEl.classList.remove("ok");
  }, 4000);
}

function render(state) {
  const visible = Boolean(state && (state.hasPlayer || state.title));
  emptyEl.hidden = visible;
  playerEl.hidden = !visible;
  if (!state) return;

  document.getElementById("title").textContent = state.title || "尚未开始播放";
  document.getElementById("artist").textContent = state.artist || "";
  const albumEl = document.getElementById("album");
  albumEl.textContent = state.album || "";
  albumEl.hidden = !state.album;

  const progress = Math.max(0, Math.min(1, Number(state.progress) || 0));
  document.getElementById("bar").style.width = (progress * 100).toFixed(1) + "%";
  document.getElementById("current").textContent = formatTime(Number(state.currentTime));
  document.getElementById("duration").textContent = formatTime(Number(state.duration));

  const playing = Boolean(state.playing);
  document.getElementById("icon-play").hidden = playing;
  document.getElementById("icon-pause").hidden = !playing;
  document.getElementById("toggle").setAttribute("aria-label", playing ? "暂停" : "播放");

  if (state.cover) {
    coverEl.hidden = false;
    document.getElementById("cover-fallback").hidden = true;
    if (coverEl.getAttribute("src") !== state.cover) coverEl.src = state.cover;
  } else {
    coverEl.hidden = true;
    coverEl.removeAttribute("src");
    document.getElementById("cover-fallback").hidden = false;
  }
}

function showEmpty(text, showPlayerButton) {
  emptyEl.hidden = false;
  playerEl.hidden = true;
  document.getElementById("empty-text").textContent = text;
  document.getElementById("open-player").hidden = !showPlayerButton;
}

async function refresh() {
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "POPUP_STATUS" });
  } catch (err) {
    showEmpty("暂时连不上扩展后台。", false);
    return;
  }

  targetTabId = response && response.tab ? response.tab.id : null;
  if (!response || !response.tab) {
    showEmpty("还没有打开 QQ 音乐。打开后即可在这里控制播放。", false);
    return;
  }
  if (response.reason === "unreachable") {
    showEmpty(response.message || "已打开 QQ 音乐，请刷新该标签页后再试。", false);
    return;
  }
  if (!response.state || !response.state.hasPlayer) {
    showEmpty("当前标签页不在播放器里。可以打开播放器进行控制，或在歌单页直接导出曲目。", true);
    return;
  }
  render(response.state);
}

async function sendCommand(command) {
  try {
    const response = await chrome.runtime.sendMessage({ type: "POPUP_COMMAND", command });
    if (!response || response.ok) {
      setTimeout(refresh, 400);
      return;
    }
    if (response.reason === "no-tab") {
      showEmpty("还没有打开 QQ 音乐。打开后即可在这里控制播放。", false);
      return;
    }
    if (response.reason === "no-control") {
      showStatus("这个页面上没有找到播放按钮。");
      return;
    }
    showStatus(response.message || "控制失败，请刷新 QQ 音乐页面。");
  } catch (err) {
    showStatus("控制失败，请刷新 QQ 音乐页面。");
  }
}

function renderHistory() {
  const query = searchEl.value.trim().toLowerCase();
  const matched = historyItems.filter((item) => {
    if (!query) return true;
    return [item.title, item.artist, item.album].join("\n").toLowerCase().indexOf(query) !== -1;
  });
  const countEl = document.getElementById("history-count");
  if (!historyItems.length) {
    countEl.textContent = "还没有听歌记录。开始播放后会自动记在这台浏览器里。";
  } else if (query) {
    countEl.textContent = "找到 " + matched.length + " 条";
  } else {
    countEl.textContent = "共 " + historyItems.length + " 条，最多保留 500 条";
  }

  historyEl.replaceChildren();
  matched.slice(0, 80).forEach((item) => {
    const li = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = item.title || "未知歌曲";
    const detail = document.createElement("span");
    const when = item.playedAt
      ? new Date(item.playedAt).toLocaleString("zh-CN", { hour12: false })
      : "";
    detail.textContent = [item.artist, item.album, when].filter(Boolean).join(" · ");
    li.append(title, detail);
    historyEl.append(li);
  });
}

async function loadHistory() {
  try {
    const data = await chrome.storage.local.get("history");
    historyItems = Array.isArray(data.history) ? data.history : [];
  } catch (err) {
    historyItems = [];
  }
  renderHistory();
}

async function loadSettings() {
  try {
    const data = await chrome.storage.sync.get("settings");
    document.getElementById("declutter").checked = Boolean(data.settings && data.settings.declutter);
  } catch (err) {
    document.getElementById("declutter").checked = false;
  }
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  if (/[",\n\r]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

function download(filename, mime, text) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function stamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return (
    now.getFullYear() +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    "-" +
    pad(now.getHours()) +
    pad(now.getMinutes())
  );
}

async function exportAs(format) {
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "POPUP_EXPORT" });
  } catch (err) {
    showStatus("导出失败，请刷新 QQ 音乐页面。");
    return;
  }
  if (!response || response.reason === "no-tab") {
    showStatus("请先打开 QQ 音乐。");
    return;
  }
  if (response.reason === "unreachable") {
    showStatus(response.message || "无法读取列表，请刷新页面。");
    return;
  }
  const tracks = Array.isArray(response.tracks) ? response.tracks : [];
  if (!tracks.length) {
    showStatus("没有可导出的播放队列或歌单。");
    return;
  }

  const sourceName = response.source === "playlist" ? "歌单" : "播放队列";
  const base = "qqmusic-" + (response.source || "list") + "-" + stamp();
  if (format === "json") {
    download(base + ".json", "application/json;charset=utf-8", JSON.stringify(tracks, null, 2));
  } else if (format === "csv") {
    const lines = ["歌曲,歌手,专辑"];
    tracks.forEach((track) => {
      lines.push([csvCell(track.title), csvCell(track.artist), csvCell(track.album)].join(","));
    });
    download(base + ".csv", "text/csv;charset=utf-8", "\uFEFF" + lines.join("\r\n"));
  } else {
    const lines = tracks.map((track) => [track.title, track.artist, track.album].filter(Boolean).join(" - "));
    download(base + ".txt", "text/plain;charset=utf-8", lines.join("\n"));
  }
  showStatus("已导出" + sourceName + " " + tracks.length + " 首。", true);
}

document.getElementById("open-music").addEventListener("click", () => {
  chrome.tabs.create({ url: QQ_MUSIC_URL });
});

document.getElementById("open-player").addEventListener("click", () => {
  chrome.tabs.create({ url: PLAYER_URL });
});

document.getElementById("prev").addEventListener("click", () => sendCommand("prev-track"));
document.getElementById("next").addEventListener("click", () => sendCommand("next-track"));
document.getElementById("toggle").addEventListener("click", () => sendCommand("play-pause"));
searchEl.addEventListener("input", renderHistory);

document.getElementById("declutter").addEventListener("change", async (event) => {
  const declutter = event.target.checked;
  try {
    const data = await chrome.storage.sync.get("settings");
    const settings = Object.assign({}, data.settings, { declutter });
    await chrome.storage.sync.set({ settings });
    showStatus(declutter ? "已开启界面精简。" : "已关闭界面精简。", true);
  } catch (err) {
    event.target.checked = !declutter;
    showStatus("设置没能保存。");
  }
});

document.querySelectorAll("[data-format]").forEach((button) => {
  button.addEventListener("click", () => exportAs(button.getAttribute("data-format")));
});

coverEl.addEventListener("error", () => {
  coverEl.hidden = true;
  document.getElementById("cover-fallback").hidden = false;
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== "PLAYBACK" || !message.state) return;
  if (!sender.tab || sender.tab.id !== targetTabId) return;
  if (message.state.hasPlayer || message.state.title) render(message.state);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.history) {
    historyItems = Array.isArray(changes.history.newValue) ? changes.history.newValue : [];
    renderHistory();
  }
  if (area === "sync" && changes.settings) {
    const next = changes.settings.newValue;
    document.getElementById("declutter").checked = Boolean(next && next.declutter);
  }
});

refresh();
loadHistory();
loadSettings();
