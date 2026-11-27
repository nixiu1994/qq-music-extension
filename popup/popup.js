const QQ_MUSIC_URL = "https://y.qq.com/";
const PLAYER_URL = "https://y.qq.com/n/ryqq_v2/player";

const emptyEl = document.getElementById("empty");
const playerEl = document.getElementById("player");
const statusEl = document.getElementById("status");
const searchEl = document.getElementById("search");
const historyEl = document.getElementById("history");
const coverEl = document.getElementById("cover");

let targetTabId = null;
let usingLocal = false;
let historyItems = [];
let statusTimer = 0;
let seeking = false;
let seekRatio = 0;
let knownDuration = 0;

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

  knownDuration = Number(state.duration) || 0;
  if (!seeking) {
    const progress = Math.max(0, Math.min(1, Number(state.progress) || 0));
    paintProgress(progress, Number(state.currentTime) || 0);
  }
  document.getElementById("duration").textContent = formatTime(knownDuration);

  const playing = Boolean(state.playing);
  const toggle = document.getElementById("toggle");
  toggle.classList.toggle("is-playing", playing);
  toggle.setAttribute("aria-label", playing ? "暂停" : "播放");
  applyMode(state.mode);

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

function paintProgress(ratio, seconds) {
  const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
  document.getElementById("bar").style.width = (clamped * 100).toFixed(1) + "%";
  document.getElementById("current").textContent = formatTime(Number(seconds) || 0);
  const seek = document.getElementById("seek");
  seek.setAttribute("aria-valuenow", String(Math.round(clamped * 100)));
  seek.setAttribute("aria-valuetext", formatTime(Number(seconds) || 0));
}

function ratioFromPointer(event) {
  const rect = document.getElementById("seek").getBoundingClientRect();
  if (!rect.width) return 0;
  return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
}

async function commitSeek(seconds) {
  try {
    const response = await chrome.runtime.sendMessage({
      type: "POPUP_COMMAND",
      command: "seek",
      seconds
    });
    if (response && response.state) render(response.state);
    if (!response || response.ok) return;
    showStatus(response.message || "进度没有跳过去。");
  } catch (err) {
    showStatus("进度没有跳过去。");
  }
}

function applyMode(mode) {
  const button = document.getElementById("mode");
  const labels = { order: "顺序播放", shuffle: "随机播放", single: "单曲循环" };
  const next = labels[mode] ? mode : "order";
  button.dataset.mode = next;
  button.textContent = labels[next];
  button.setAttribute("aria-label", labels[next]);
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
  usingLocal = Boolean(response && response.state && response.state.local);
  if (usingLocal) {
    render(response.state);
    return;
  }
  if (!response || !response.tab) {
    showEmpty("选择下面的歌单，就会在这里播放。", false);
    document.getElementById("open-music").hidden = true;
    return;
  }
  document.getElementById("open-music").hidden = false;
  if (response.reason === "unreachable") {
    showEmpty(response.message || "已打开 QQ 音乐，请刷新该标签页后再试。", false);
    return;
  }
  if (!response.state || !response.state.hasPlayer) {
    showEmpty("当前标签页不在播放器里。打开播放器后即可在这里控制。", true);
    return;
  }
  render(response.state);
}

async function sendCommand(command) {
  try {
    const response = await chrome.runtime.sendMessage({ type: "POPUP_COMMAND", command });
    if (!response || response.ok) {
      if (response && response.state) render(response.state);
      if (command === "cycle-mode" && response && response.message) showStatus("已切换为" + response.message + "。", true);
      setTimeout(refresh, 400);
      return;
    }
    if (response.reason === "no-tab") {
      showEmpty("选择下面的歌单，就会在这里播放。", false);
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

const guestEl = document.getElementById("login-guest");
const userEl = document.getElementById("login-user");
const qrEl = document.getElementById("login-qr");
const playlistsEl = document.getElementById("playlists");
const logoutEl = document.getElementById("logout");
let qrTimer = 0;
let loginBusy = false;
const guestHint = "二维码显示在这里。用手机 QQ 或微信扫码，确认后会直接回到歌单。";

function hideQr() {
  qrEl.hidden = true;
  if (qrTimer) {
    clearInterval(qrTimer);
    qrTimer = 0;
  }
}

function showGuest() {
  hideQr();
  guestEl.hidden = false;
  userEl.hidden = true;
  logoutEl.hidden = true;
  playlistsEl.replaceChildren();
  const hint = guestEl.querySelector(".hint");
  if (hint && !loginBusy && hint.textContent.indexOf("正在获取") === 0) hint.textContent = guestHint;
}

function showQr(response) {
  guestEl.hidden = true;
  userEl.hidden = true;
  logoutEl.hidden = true;
  qrEl.hidden = false;
  if (response && response.image) document.getElementById("qr-image").src = response.image;
  if (response && response.message) document.getElementById("qr-text").textContent = response.message;
  if (!qrTimer) {
    qrTimer = setInterval(() => {
      const pending = chrome.runtime.sendMessage({ type: "QR_TICK" });
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    }, 2000);
  }
}

function renderPlaylists(lists) {
  playlistsEl.replaceChildren();
  if (!lists.length) {
    const li = document.createElement("li");
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "这个账号还没有可播放的歌单。";
    li.append(hint);
    playlistsEl.append(li);
    return;
  }
  lists.forEach((item) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "playlist";
    button.dataset.id = item.id;
    if (item.cover) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = item.cover;
      img.addEventListener("error", () => {
        const fallback = document.createElement("span");
        fallback.className = "pl-fallback";
        img.replaceWith(fallback);
      });
      button.append(img);
    } else {
      const fallback = document.createElement("span");
      fallback.className = "pl-fallback";
      button.append(fallback);
    }
    const meta = document.createElement("span");
    meta.className = "pl-meta";
    const name = document.createElement("strong");
    name.textContent = item.name;
    const detail = document.createElement("span");
    detail.textContent = item.count ? item.count + " 首" : "点击播放";
    meta.append(name, detail);
    button.append(meta);
    button.addEventListener("click", () => playPlaylist(item));
    li.append(button);
    playlistsEl.append(li);
  });
}

async function loadLibrary() {
  let login;
  try {
    const response = await chrome.runtime.sendMessage({ type: "LOGIN_STATUS" });
    login = response && response.login;
  } catch (err) {
    showGuest();
    return;
  }
  if (!login || !login.loggedIn) {
    let qr = null;
    try {
      qr = await chrome.runtime.sendMessage({ type: "QR_STATE" });
    } catch (err) {
      qr = null;
    }
    if (qr && qr.active && qr.image) showQr(qr);
    else showGuest();
    return;
  }
  hideQr();
  guestEl.hidden = true;
  userEl.hidden = false;
  logoutEl.hidden = false;
  document.getElementById("login-meta").textContent = "正在读取歌单…";
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "PLAYLISTS" });
  } catch (err) {
    document.getElementById("login-meta").textContent = "歌单没有加载出来。";
    playlistsEl.replaceChildren();
    return;
  }
  if (!response || response.reason === "guest") {
    showGuest();
    return;
  }
  if (!response.ok) {
    document.getElementById("login-meta").textContent = "登录态还不能读取歌单，请重新扫码。";
    playlistsEl.replaceChildren();
    return;
  }
  const lists = Array.isArray(response.lists) ? response.lists : [];
  document.getElementById("login-meta").textContent = lists.length
    ? "共 " + lists.length + " 个歌单，点击即可播放"
    : "";
  renderPlaylists(lists);
}

async function openLogin(kind) {
  const hint = guestEl.querySelector(".hint");
  const buttons = guestEl.querySelectorAll("button");
  loginBusy = true;
  hint.textContent = kind === "weixin" ? "正在获取微信二维码…" : "正在获取 QQ 二维码…";
  buttons.forEach((button) => {
    button.disabled = true;
  });
  try {
    const response = await chrome.runtime.sendMessage({ type: "LOGIN_OPEN", kind });
    if (!response || !response.ok || !response.image) {
      hint.textContent = (response && response.message) || "二维码没有准备好，请再点一次。";
      return;
    }
    showQr(response);
  } catch (err) {
    hint.textContent = "二维码没有准备好，请再点一次。";
  } finally {
    loginBusy = false;
    buttons.forEach((button) => {
      button.disabled = false;
    });
  }
}

async function playPlaylist(item) {
  showStatus("正在播放「" + item.name + "」…");
  try {
    const response = await chrome.runtime.sendMessage({
      type: "PLAY_PLAYLIST",
      id: item.id,
      name: item.name
    });
    if (response && response.state) {
      usingLocal = true;
      render(response.state);
    }
    if (response && response.ok) {
      showStatus("已开始播放「" + item.name + "」。", true);
      return;
    }
    showStatus((response && response.message) || "没有开始播放，请再点一次这个歌单。");
  } catch (err) {
    showStatus("没有开始播放。");
  }
}

document.getElementById("login-qq").addEventListener("click", () => openLogin("qq"));
document.getElementById("login-wx").addEventListener("click", () => openLogin("weixin"));
document.getElementById("qr-cancel").addEventListener("click", async () => {
  try {
    await chrome.runtime.sendMessage({ type: "LOGIN_CANCEL" });
  } catch (err) {
    /* 取消失败时也先回到扫码入口。 */
  }
  showGuest();
});
logoutEl.addEventListener("click", async () => {
  try {
    await chrome.runtime.sendMessage({ type: "LOGIN_LOGOUT" });
    showGuest();
    usingLocal = false;
    refresh();
    showStatus("已退出登录。", true);
  } catch (err) {
    showStatus("退出没有完成。");
  }
});

document.getElementById("open-music").addEventListener("click", () => {
  chrome.tabs.create({ url: QQ_MUSIC_URL });
});

document.getElementById("open-player").addEventListener("click", () => {
  chrome.tabs.create({ url: PLAYER_URL });
});

const seekEl = document.getElementById("seek");

function previewSeek(event) {
  if (!knownDuration) return;
  seekRatio = ratioFromPointer(event);
  paintProgress(seekRatio, seekRatio * knownDuration);
}

seekEl.addEventListener("pointerdown", (event) => {
  if (!knownDuration || event.button !== 0) {
    if (!knownDuration) showStatus("还没有可跳转的进度。");
    return;
  }
  seeking = true;
  seekEl.classList.add("is-seeking");
  try { seekEl.setPointerCapture(event.pointerId); } catch (err) { /* 捕获失败时仍按指针移动预览。 */ }
  previewSeek(event);
  event.preventDefault();
});

seekEl.addEventListener("pointermove", (event) => {
  if (!seeking) return;
  previewSeek(event);
});

function finishSeek(event) {
  if (!seeking) return;
  seeking = false;
  seekEl.classList.remove("is-seeking");
  if (knownDuration) previewSeek(event);
  const seconds = seekRatio * knownDuration;
  commitSeek(seconds);
}

seekEl.addEventListener("pointerup", finishSeek);
seekEl.addEventListener("pointercancel", finishSeek);

document.getElementById("prev").addEventListener("click", () => sendCommand("prev-track"));
document.getElementById("next").addEventListener("click", () => sendCommand("next-track"));
document.getElementById("toggle").addEventListener("click", () => sendCommand("play-pause"));
document.getElementById("mode").addEventListener("click", () => sendCommand("cycle-mode"));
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

coverEl.addEventListener("error", () => {
  coverEl.hidden = true;
  document.getElementById("cover-fallback").hidden = false;
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || typeof message.type !== "string") return;
  if (message.type === "QR_STATUS") {
    if (message.done) {
      hideQr();
      showStatus("登录成功。", true);
      loadLibrary();
      return;
    }
    if (message.active) showQr(message);
    return;
  }
  if (message.type === "LOGIN_CHANGED") {
    if (loginBusy || !qrEl.hidden) return;
    if (message.login && message.login.loggedIn) {
      hideQr();
      loadLibrary();
    } else if (qrEl.hidden) {
      showGuest();
    }
    return;
  }
  if (message.type !== "PLAYBACK" || !message.state) return;
  if (message.local || message.state.local) {
    usingLocal = true;
    render(message.state);
    return;
  }
  if (usingLocal || !sender.tab || sender.tab.id !== targetTabId) return;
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
loadLibrary();
setInterval(refresh, 1000);
