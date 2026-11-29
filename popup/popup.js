const QQ_MUSIC_URL = "https://y.qq.com/";
const PLAYER_URL = "https://y.qq.com/n/ryqq_v2/player";

const emptyEl = document.getElementById("empty");
const playerEl = document.getElementById("player");
const statusEl = document.getElementById("status");
const searchEl = document.getElementById("search");
const resultsEl = document.getElementById("results");
const searchHintEl = document.getElementById("search-hint");
const coverEl = document.getElementById("cover");
const SEARCH_HINT_INITIAL = "输入关键字后点搜索，再点一首歌就会播放。";

let targetTabId = null;
let usingLocal = false;
let searchResults = [];
let searchToken = 0;
let statusTimer = 0;
let seeking = false;
let seekRatio = 0;
let knownDuration = 0;
let currentSong = null;
let favoriteBusy = false;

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
  if (state.mid || state.title) {
    currentSong = {
      mid: state.mid || "",
      id: state.id || 0,
      name: state.title || "",
      artist: state.artist || "",
      album: state.album || "",
      cover: state.cover || ""
    };
  }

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
    showEmpty("展开下面的歌单，点一首歌就会在这里播放。", false);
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
      showEmpty("展开下面的歌单，点一首歌就会在这里播放。", false);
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

function appendSongRow(host, song, playableClass, queue) {
  const li = document.createElement("li");
  li.className = "song-row";
  const button = document.createElement("button");
  button.type = "button";
  button.className = playableClass || "result";
  const title = document.createElement("strong");
  title.textContent = song.name || "未知歌曲";
  const artist = document.createElement("span");
  artist.textContent = song.artist || "未知歌手";
  button.append(title, artist);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    playResult(song, queue || null);
  });
  const fav = document.createElement("button");
  fav.type = "button";
  fav.className = "fav-mini";
  fav.textContent = "收藏";
  fav.setAttribute("aria-label", "收藏「" + (song.name || "这首歌") + "」");
  fav.addEventListener("click", (event) => {
    event.stopPropagation();
    favoriteSong(song);
  });
  li.append(button, fav);
  host.append(li);
}

function renderResults() {
  resultsEl.replaceChildren();
  searchResults.forEach((song) => appendSongRow(resultsEl, song, "result"));
}

async function favoriteSong(song) {
  if (favoriteBusy) return;
  const target = song || currentSong;
  if (!target || (!target.mid && !target.name)) {
    showStatus("还没有可收藏的歌曲。");
    return;
  }
  favoriteBusy = true;
  showStatus("正在收藏…");
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "FAVORITE_SONG", song: target });
  } catch (err) {
    showStatus("收藏没有完成。");
    favoriteBusy = false;
    return;
  }
  favoriteBusy = false;
  if (response && response.ok) {
    showStatus(response.message || "已收藏。", true);
    return;
  }
  showStatus((response && response.message) || "收藏没有完成。");
}

function clearSearch(event) {
  if (event) event.preventDefault();
  searchToken += 1;
  searchEl.value = "";
  searchResults = [];
  renderResults();
  searchHintEl.textContent = SEARCH_HINT_INITIAL;
}

async function runSearch(event) {
  if (event) event.preventDefault();
  const query = searchEl.value.trim();
  const token = ++searchToken;
  if (!query) {
    searchResults = [];
    renderResults();
    searchHintEl.textContent = SEARCH_HINT_INITIAL;
    return;
  }
  searchHintEl.textContent = "正在搜索…";
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "SEARCH", query });
  } catch (err) {
    if (token !== searchToken) return;
    searchHintEl.textContent = "搜索没有完成，请再试一次。";
    return;
  }
  if (token !== searchToken) return;
  searchResults = response && Array.isArray(response.songs) ? response.songs : [];
  renderResults();
  if (!response || response.ok === false) {
    searchHintEl.textContent = (response && response.message) || "搜索没有完成，请再试一次。";
    return;
  }
  searchHintEl.textContent = searchResults.length ? "找到 " + searchResults.length + " 首，点一首即可播放。" : "没有找到歌曲。";
}

async function playResult(song, queue) {
  const label = song.name || "这首歌";
  showStatus("正在播放「" + label + "」…");
  searchHintEl.textContent = "正在播放「" + label + "」…";
  const message = { type: "PLAY_SONG", song };
  if (queue && Array.isArray(queue.songs) && queue.songs.length) {
    message.queue = queue.songs;
    message.playlistId = queue.playlistId || "";
    message.playlistName = queue.playlistName || "";
  }
  let response;
  try {
    response = await chrome.runtime.sendMessage(message);
  } catch (err) {
    showStatus("这首歌没有播起来。");
    searchHintEl.textContent = "这首歌没有播起来。";
    return;
  }
  if (!response || !response.ok) {
    const fail = (response && response.message) || "这首歌没有播起来。";
    showStatus(fail);
    searchHintEl.textContent = fail;
    return;
  }
  if (response.state) {
    usingLocal = Boolean(response.state.local);
    render(response.state);
  }
  showStatus("正在播放「" + label + "」。", true);
  searchHintEl.textContent = "正在播放「" + label + "」。";
}

const guestEl = document.getElementById("login-guest");
const userEl = document.getElementById("login-user");
const qrEl = document.getElementById("login-qr");
const playlistsEl = document.getElementById("playlists");
const logoutEl = document.getElementById("logout");
const playlistRefreshEl = document.getElementById("playlist-refresh");
let qrTimer = 0;
let loginBusy = false;
let playlistRefreshBusy = false;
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
  playlistRefreshEl.hidden = true;
  playlistsEl.replaceChildren();
  const hint = guestEl.querySelector(".hint");
  if (hint && !loginBusy && hint.textContent.indexOf("正在获取") === 0) hint.textContent = guestHint;
}

function showQr(response) {
  guestEl.hidden = true;
  userEl.hidden = true;
  logoutEl.hidden = true;
  playlistRefreshEl.hidden = true;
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

const playlistSongsCache = new Map();
let expandedPlaylistId = "";

function renderPlaylistSongs(host, songs, playlist) {
  host.replaceChildren();
  if (!songs.length) {
    const empty = document.createElement("p");
    empty.className = "hint pl-songs-hint";
    empty.textContent = "这个歌单里暂时没有歌曲。";
    host.append(empty);
    return;
  }
  const queue = {
    songs,
    playlistId: playlist && playlist.id ? String(playlist.id) : "",
    playlistName: playlist && playlist.name ? String(playlist.name) : ""
  };
  const list = document.createElement("ul");
  list.className = "pl-songs";
  songs.forEach((song) => appendSongRow(list, song, "result pl-song", queue));
  host.append(list);
}

async function loadPlaylistSongs(item, panel, options) {
  const id = String(item.id);
  const force = Boolean(options && options.force);
  if (!force && playlistSongsCache.has(id)) {
    renderPlaylistSongs(panel, playlistSongsCache.get(id), item);
    return true;
  }

  panel.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "hint pl-songs-hint";
  loading.textContent = "正在读取歌曲…";
  panel.append(loading);

  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "PLAYLIST_SONGS", id: item.id });
  } catch (err) {
    if (expandedPlaylistId !== id) return false;
    loading.textContent = "歌单歌曲没有读出来。";
    return false;
  }
  if (expandedPlaylistId !== id) return false;
  if (!response || !response.ok) {
    loading.textContent = (response && response.message) || "歌单歌曲没有读出来。";
    return false;
  }
  const songs = Array.isArray(response.songs) ? response.songs : [];
  playlistSongsCache.set(id, songs);
  renderPlaylistSongs(panel, songs, item);
  return true;
}

async function togglePlaylist(item, row, panel, toggle) {
  const id = String(item.id);
  if (expandedPlaylistId === id) {
    expandedPlaylistId = "";
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    row.classList.remove("is-open");
    return;
  }
  const previous = playlistsEl.querySelector(".playlist-row.is-open");
  if (previous && previous !== row) {
    previous.classList.remove("is-open");
    const prevToggle = previous.querySelector(".playlist");
    const prevPanel = previous.querySelector(".pl-panel");
    if (prevToggle) prevToggle.setAttribute("aria-expanded", "false");
    if (prevPanel) prevPanel.hidden = true;
  }
  expandedPlaylistId = id;
  row.classList.add("is-open");
  toggle.setAttribute("aria-expanded", "true");
  panel.hidden = false;
  await loadPlaylistSongs(item, panel);
}

function renderPlaylists(lists) {
  playlistsEl.replaceChildren();
  playlistSongsCache.clear();
  expandedPlaylistId = "";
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
    li.className = "playlist-row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "playlist";
    button.dataset.id = item.id;
    button.setAttribute("aria-expanded", "false");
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
    detail.textContent = item.count ? item.count + " 首 · 点击展开" : "点击展开";
    meta.append(name, detail);
    const chevron = document.createElement("span");
    chevron.className = "pl-chevron";
    chevron.setAttribute("aria-hidden", "true");
    button.append(meta, chevron);
    const panel = document.createElement("div");
    panel.className = "pl-panel";
    panel.hidden = true;
    button.addEventListener("click", () => togglePlaylist(item, li, panel, button));
    li.append(button, panel);
    playlistsEl.append(li);
  });
}

function setPlaylistMeta(lists) {
  document.getElementById("login-meta").textContent = lists.length
    ? "共 " + lists.length + " 个歌单，点名称展开，再点歌曲播放"
    : "";
}

async function reopenPlaylist(lists, keepId) {
  if (!keepId) return;
  const item = lists.find((entry) => String(entry.id) === keepId);
  if (!item) return;
  let row = null;
  playlistsEl.querySelectorAll("button.playlist").forEach((button) => {
    if (!row && button.dataset.id === keepId) row = button;
  });
  if (!row) return;
  const li = row.closest(".playlist-row");
  const panel = li && li.querySelector(".pl-panel");
  if (!li || !panel) return;
  expandedPlaylistId = keepId;
  li.classList.add("is-open");
  row.setAttribute("aria-expanded", "true");
  panel.hidden = false;
  await loadPlaylistSongs(item, panel, { force: true });
}

async function applyPlaylistsResponse(response, options) {
  const keepId = options && options.keepId ? String(options.keepId) : "";
  if (!response || response.reason === "guest") {
    showGuest();
    return false;
  }
  if (!response.ok) {
    document.getElementById("login-meta").textContent = "登录态还不能读取歌单，请重新扫码。";
    playlistsEl.replaceChildren();
    return false;
  }
  const lists = Array.isArray(response.lists) ? response.lists : [];
  setPlaylistMeta(lists);
  renderPlaylists(lists);
  if (keepId) await reopenPlaylist(lists, keepId);
  return true;
}

async function refreshPlaylists() {
  if (playlistRefreshBusy || playlistRefreshEl.hidden) return;
  playlistRefreshBusy = true;
  playlistRefreshEl.disabled = true;
  const keepId = expandedPlaylistId;
  const metaEl = document.getElementById("login-meta");
  metaEl.textContent = "正在刷新歌单…";
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "PLAYLISTS" });
  } catch (err) {
    metaEl.textContent = "刷新失败，请稍后再试。";
    showStatus("刷新失败，请稍后再试。");
    playlistRefreshBusy = false;
    playlistRefreshEl.disabled = false;
    return;
  }
  if (!response) {
    metaEl.textContent = "刷新失败，请稍后再试。";
    showStatus("刷新失败，请稍后再试。");
    playlistRefreshBusy = false;
    playlistRefreshEl.disabled = false;
    return;
  }
  await applyPlaylistsResponse(response, { keepId });
  playlistRefreshBusy = false;
  playlistRefreshEl.disabled = false;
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
  playlistRefreshEl.hidden = false;
  document.getElementById("login-meta").textContent = "正在读取歌单…";
  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: "PLAYLISTS" });
  } catch (err) {
    document.getElementById("login-meta").textContent = "歌单没有加载出来。";
    playlistsEl.replaceChildren();
    return;
  }
  await applyPlaylistsResponse(response);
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

document.getElementById("login-qq").addEventListener("click", () => openLogin("qq"));
document.getElementById("login-wx").addEventListener("click", () => openLogin("weixin"));
playlistRefreshEl.addEventListener("click", () => {
  refreshPlaylists();
});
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
document.getElementById("favorite").addEventListener("click", () => favoriteSong(currentSong));
document.getElementById("search-form").addEventListener("submit", runSearch);
document.getElementById("search-clear").addEventListener("click", clearSearch);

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

refresh();
loadLibrary();
setInterval(refresh, 1000);
