/* 注入 https://y.qq.com/* ：控制真实播放器，并把状态写入 chrome.storage。 */
(function () {
  const sel = (typeof globalThis !== "undefined" && globalThis.QQMusicSelectors) || {};
  const HISTORY_LIMIT = 500;
  const HISTORY_KEY = "history";
  const PLAYBACK_KEY = "playback";
  const SETTINGS_KEY = "settings";

  let playerObserver = null;
  let playerObserverTarget = null;
  let boundAudio = null;
  let readTimer = 0;
  let pollTimer = 0;
  let lastSnapshot = "";
  let lastIdentity = "";
  let lastMeta = "";
  let lastPlaying = false;
  let lastAudioAt = 0;
  let historyQueue = Promise.resolve();

  function q(selector, root) {
    if (!selector) return null;
    try {
      return (root || document).querySelector(selector);
    } catch (err) {
      return null;
    }
  }

  function qa(selector, root) {
    if (!selector) return [];
    try {
      return Array.from((root || document).querySelectorAll(selector));
    } catch (err) {
      return [];
    }
  }

  function clean(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function usableImage(url) {
    const value = clean(url);
    if (!value || value === "null") return "";
    if (value.indexOf("data:") === 0) return "";
    if (value.indexOf("album_300.png") !== -1) return "";
    if (value.indexOf("player_cover.png") !== -1) return "";
    return value;
  }

  function parseClock(text) {
    const parts = String(text || "").split(":");
    if (parts.length < 2) return 0;
    const minutes = Number(parts[0]);
    const seconds = Number(parts[1]);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return 0;
    return minutes * 60 + seconds;
  }

  function joinNames(nodes) {
    const names = [];
    nodes.forEach((node) => {
      const name = clean(node.getAttribute("title") || node.textContent);
      if (name && names.indexOf(name) === -1) names.push(name);
    });
    return names.join(" / ");
  }

  function readTitle() {
    const primary = q(sel.titleLink);
    const primaryText = clean(primary && primary.textContent);
    if (primaryText) return primaryText;

    const fallback = q(sel.titleFallback);
    const fallbackText = clean(fallback && fallback.textContent);
    if (fallbackText) return fallbackText;

    const playing = q(sel.playingTitle);
    if (!playing) return "";
    const attr = clean(playing.getAttribute("title"));
    const text = clean(playing.textContent);
    if (attr && attr !== "Back at One") return attr;
    return text;
  }

  function readArtist() {
    const primary = qa(sel.artist);
    if (primary.length) return joinNames(primary);
    const fallback = qa(sel.artistFallback);
    if (fallback.length) return joinNames(fallback);
    return joinNames(qa(sel.playingArtist));
  }

  function readAlbum() {
    const link = q(sel.album);
    if (link) return clean(link.getAttribute("title") || link.textContent);
    const playing = q(sel.playingAlbum);
    if (!playing) return "";
    return clean(playing.getAttribute("title") || playing.textContent);
  }

  function readCover() {
    const images = qa(sel.cover + ", " + sel.playingCover);
    for (let i = 0; i < images.length; i += 1) {
      const img = images[i];
      const url = usableImage(img.currentSrc || img.getAttribute("src") || img.src);
      if (url) return url;
    }
    const bg = q(sel.coverBackground);
    if (!bg) return "";
    const matched = /url\(["']?([^"')]+)["']?\)/.exec(bg.style.backgroundImage || "");
    return matched ? usableImage(matched[1]) : "";
  }

  function findAudio() {
    const nodes = qa(sel.audio);
    for (let i = 0; i < nodes.length; i += 1) {
      if (nodes[i].src) return nodes[i];
    }
    return nodes.length ? nodes[nodes.length - 1] : null;
  }

  function readPlayingFromButton() {
    const button = q(sel.playButton);
    if (!button) return null;
    if (sel.playingClass && button.classList.contains(sel.playingClass)) return true;
    const label = q(sel.playLabel, button);
    const text = clean(label && label.textContent);
    if (text.indexOf("暂停") !== -1) return true;
    if (text.indexOf("播放") !== -1) return false;
    return null;
  }

  function readProgress(playingHint) {
    const audio = findAudio();
    if (audio && audio.src && Number.isFinite(audio.duration) && audio.duration > 0) {
      const duration = audio.duration;
      const currentTime = audio.currentTime || 0;
      return {
        currentTime,
        duration,
        progress: Math.max(0, Math.min(1, currentTime / duration)),
        playing: !audio.paused
      };
    }

    const timeNode = q(sel.time);
    if (timeNode) {
      const matched = /(\d+:\d+)\s*\/\s*(\d+:\d+)/.exec(timeNode.textContent || "");
      if (matched) {
        const currentTime = parseClock(matched[1]);
        const duration = parseClock(matched[2]);
        return {
          currentTime,
          duration,
          progress: duration ? Math.max(0, Math.min(1, currentTime / duration)) : 0,
          playing: playingHint
        };
      }
    }

    return {
      currentTime: 0,
      duration: 0,
      progress: 0,
      playing: playingHint
    };
  }

  function readState() {
    const buttonPlaying = readPlayingFromButton();
    const progress = readProgress(buttonPlaying === null ? false : buttonPlaying);
    const audio = findAudio();
    let playing = progress.playing;
    if (buttonPlaying !== null && !(audio && audio.src)) playing = buttonPlaying;

    return {
      title: readTitle(),
      artist: readArtist(),
      album: readAlbum(),
      cover: readCover(),
      currentTime: progress.currentTime || 0,
      duration: progress.duration || 0,
      progress: progress.progress || 0,
      playing: Boolean(playing),
      hasPlayer: Boolean(q(sel.playerRoot) || q(sel.playButton)),
      pageUrl: location.href,
      updatedAt: Date.now()
    };
  }

  function listRoot() {
    const queue = q(sel.queueList);
    if (queue && q(sel.track, queue)) return { root: queue, source: "queue" };
    const page = q(sel.pageList);
    if (page && q(sel.track, page)) {
      const inPlayer = Boolean(page.closest && page.closest(sel.playerRoot));
      return { root: page, source: inPlayer ? "queue" : "playlist" };
    }
    return { root: null, source: "" };
  }

  function readTrackTitle(item) {
    const node = q(sel.trackTitle, item);
    if (!node) return "";
    const attr = clean(node.getAttribute("title"));
    const text = clean(node.textContent);
    if (attr && attr !== "Back at One") return attr;
    return text || attr;
  }

  function readTracks() {
    const found = listRoot();
    if (!found.root) return { source: "", tracks: [] };
    const nowAlbum = readAlbum();
    const tracks = [];
    qa(sel.track, found.root).forEach((item) => {
      const title = readTrackTitle(item);
      if (!title) return;
      const artistNodes = qa(sel.trackArtist, item);
      let artist = artistNodes.length ? joinNames(artistNodes) : "";
      if (!artist) artist = clean(q(sel.trackArtistBox, item) && q(sel.trackArtistBox, item).textContent);
      const albumNode = q(sel.trackAlbum, item);
      let album = albumNode ? clean(albumNode.getAttribute("title") || albumNode.textContent) : "";
      const playing = item.classList.contains("songlist__item--playing");
      if (playing && !album && nowAlbum) album = nowAlbum;
      tracks.push({ title, artist, album });
    });
    return { source: found.source, tracks };
  }

  function snapshotKey(state) {
    return [
      state.title,
      state.artist,
      state.album,
      state.cover,
      state.playing ? "1" : "0",
      state.hasPlayer ? "1" : "0",
      String(Math.round((state.progress || 0) * 100))
    ].join("\u0001");
  }

  function notify(state) {
    try {
      const pending = chrome.runtime.sendMessage({ type: "PLAYBACK", state });
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch (err) {
      /* 弹窗没打开时没有接收方，忽略。 */
    }
  }

  async function recordHistory(state) {
    const data = await chrome.storage.local.get(HISTORY_KEY);
    const history = Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
    const top = history[0];
    if (top && top.title === state.title && top.artist === state.artist) return;
    history.unshift({
      title: state.title,
      artist: state.artist || "",
      album: state.album || "",
      cover: state.cover || "",
      playedAt: Date.now()
    });
    await chrome.storage.local.set({ [HISTORY_KEY]: history.slice(0, HISTORY_LIMIT) });
  }

  async function fillHistoryMeta(state) {
    if (!state.album && !state.cover) return;
    const data = await chrome.storage.local.get(HISTORY_KEY);
    const history = Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
    const top = history[0];
    if (!top || top.title !== state.title || top.artist !== state.artist) return;
    let dirty = false;
    if (state.album && top.album !== state.album) {
      top.album = state.album;
      dirty = true;
    }
    if (state.cover && top.cover !== state.cover) {
      top.cover = state.cover;
      dirty = true;
    }
    if (dirty) await chrome.storage.local.set({ [HISTORY_KEY]: history });
  }

  function readAndPublish() {
    const state = readState();
    const key = snapshotKey(state);
    if (key === lastSnapshot) return;
    lastSnapshot = key;
    lastPlaying = state.playing;
    if (!state.title && !state.playing) return;

    const identity = state.title + "\n" + state.artist;
    const changed = Boolean(state.title) && identity !== lastIdentity;
    if (state.title) lastIdentity = identity;
    const meta = (state.album || "") + "\n" + (state.cover || "");

    const pendingWrite = chrome.storage.local.set({ [PLAYBACK_KEY]: state });
    if (pendingWrite && typeof pendingWrite.catch === "function") pendingWrite.catch(() => {});
    if (changed) {
      lastMeta = meta;
      historyQueue = historyQueue.then(() => recordHistory(state)).catch(() => {});
    } else if (meta !== lastMeta) {
      lastMeta = meta;
      historyQueue = historyQueue.then(() => fillHistoryMeta(state)).catch(() => {});
    }
    notify(state);
  }

  function scheduleRead() {
    if (readTimer) return;
    readTimer = setTimeout(() => {
      readTimer = 0;
      try {
        bindAudio();
        bindPlayerObserver();
        readAndPublish();
      } catch (err) {
        /* 页面结构缺失时保持安静。 */
      }
    }, 200);
  }

  function onAudioEvent() {
    const now = Date.now();
    const audio = boundAudio;
    const playingNow = audio ? !audio.paused : lastPlaying;
    const playingChanged = playingNow !== lastPlaying;
    if (!playingChanged && now - lastAudioAt < 1000) return;
    lastAudioAt = now;
    scheduleRead();
  }

  function bindAudio() {
    const audio = findAudio();
    if (audio === boundAudio) return;
    if (boundAudio) {
      boundAudio.removeEventListener("play", onAudioEvent);
      boundAudio.removeEventListener("pause", onAudioEvent);
      boundAudio.removeEventListener("timeupdate", onAudioEvent);
      boundAudio.removeEventListener("ended", onAudioEvent);
    }
    boundAudio = audio;
    if (!audio) return;
    audio.addEventListener("play", onAudioEvent);
    audio.addEventListener("pause", onAudioEvent);
    audio.addEventListener("timeupdate", onAudioEvent);
    audio.addEventListener("ended", onAudioEvent);
  }

  function bindPlayerObserver() {
    const player = q(sel.playerRoot);
    if (!player) {
      if (playerObserver) playerObserver.disconnect();
      playerObserver = null;
      playerObserverTarget = null;
      return;
    }
    if (playerObserver && playerObserverTarget === player) return;
    if (playerObserver) playerObserver.disconnect();
    playerObserverTarget = player;
    playerObserver = new MutationObserver(() => scheduleRead());
    try {
      playerObserver.observe(player, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["class", "src"]
      });
    } catch (err) {
      playerObserver = null;
      playerObserverTarget = null;
    }
  }

  function clickControl(selector) {
    const el = q(selector);
    if (!el || typeof el.click !== "function") return false;
    el.click();
    return true;
  }

  function handleCommand(command) {
    let done = false;
    if (command === "prev-track") done = clickControl(sel.prevButton);
    else if (command === "next-track") done = clickControl(sel.nextButton);
    else if (command === "play-pause") {
      done = clickControl(sel.playButton);
      if (!done) {
        const audio = findAudio();
        if (audio) {
          if (audio.paused) {
            const pending = audio.play();
            if (pending && typeof pending.catch === "function") pending.catch(() => {});
          } else audio.pause();
          done = true;
        }
      }
    }
    scheduleRead();
    if (!done) return { ok: false, reason: "no-control" };
    return { ok: true };
  }

  function applyDeclutter(settings) {
    const on = Boolean(settings && settings.declutter);
    document.documentElement.classList.toggle(sel.declutterClass || "qqm-declutter", on);
  }

  function loadSettings() {
    chrome.storage.sync.get(SETTINGS_KEY).then((data) => {
      applyDeclutter(data[SETTINGS_KEY]);
    }).catch(() => {});
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[SETTINGS_KEY]) applyDeclutter(changes[SETTINGS_KEY].newValue);
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return;
    try {
      if (message.type === "COMMAND") {
        sendResponse(handleCommand(message.command));
        return;
      }
      if (message.type === "GET_STATE") {
        sendResponse({ ok: true, state: readState() });
        return;
      }
      if (message.type === "EXPORT_QUEUE") {
        sendResponse(Object.assign({ ok: true }, readTracks()));
        return;
      }
    } catch (err) {
      sendResponse({ ok: false, reason: "error" });
    }
  });

  function start() {
    try {
      loadSettings();
      bindPlayerObserver();
      bindAudio();
      readAndPublish();
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(() => {
        try {
          bindPlayerObserver();
          bindAudio();
          if (q(sel.playerRoot) || findAudio()) readAndPublish();
        } catch (err) {
          /* 轮询只作兜底，失败时不打断页面。 */
        }
      }, 2000);
    } catch (err) {
      /* 启动失败时不向页面控制台刷错误。 */
    }
  }

  window.addEventListener("pagehide", () => {
    if (playerObserver) playerObserver.disconnect();
    if (readTimer) clearTimeout(readTimer);
    if (pollTimer) clearInterval(pollTimer);
    if (boundAudio) {
      boundAudio.removeEventListener("play", onAudioEvent);
      boundAudio.removeEventListener("pause", onAudioEvent);
      boundAudio.removeEventListener("timeupdate", onAudioEvent);
      boundAudio.removeEventListener("ended", onAudioEvent);
    }
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) start();
  });
})();
