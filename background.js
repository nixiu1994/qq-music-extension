/* Service Worker：只转发命令和弹窗请求，不把播放状态留在内存里。 */

chrome.commands.onCommand.addListener((command) => {
  forwardCommand(command).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return;

  if (message.type === "PLAYBACK") return;

  if (message.type === "POPUP_STATUS") {
    popupStatus()
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "error", tab: null, state: null }));
    return true;
  }

  if (message.type === "POPUP_COMMAND") {
    forwardCommand(message.command)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "error" }));
    return true;
  }

  if (message.type === "POPUP_EXPORT") {
    exportQueue()
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "error", tracks: [] }));
    return true;
  }
});

async function findQqMusicTab() {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: "https://y.qq.com/*" });
  } catch (err) {
    return null;
  }
  if (!tabs.length) return null;

  const audible = tabs.filter((tab) => tab.audible);
  const pool = audible.length ? audible : tabs;
  pool.sort((a, b) => {
    const recent = (b.lastAccessed || 0) - (a.lastAccessed || 0);
    if (recent) return recent;
    return (b.id || 0) - (a.id || 0);
  });
  return pool[0];
}

async function forwardCommand(command) {
  const tab = await findQqMusicTab();
  if (!tab) return { ok: false, reason: "no-tab" };
  try {
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "COMMAND",
      command
    });
    return Object.assign({ ok: true, tabId: tab.id }, response || {});
  } catch (err) {
    return {
      ok: false,
      reason: "unreachable",
      tabId: tab.id,
      message: "QQ 音乐页面还不能接收指令，请刷新该标签页。"
    };
  }
}

async function popupStatus() {
  const tab = await findQqMusicTab();
  let stored = null;
  try {
    const data = await chrome.storage.local.get("playback");
    stored = data.playback || null;
  } catch (err) {
    stored = null;
  }
  if (!tab) return { ok: true, tab: null, state: null, stored };

  const summary = {
    id: tab.id,
    url: tab.url || "",
    audible: Boolean(tab.audible)
  };
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "GET_STATE" });
    return {
      ok: true,
      tab: summary,
      state: response && response.state ? response.state : null,
      stored
    };
  } catch (err) {
    return {
      ok: false,
      reason: "unreachable",
      tab: summary,
      state: null,
      stored,
      message: "已打开 QQ 音乐，但页面需要刷新后才能控制。"
    };
  }
}

async function exportQueue() {
  const tab = await findQqMusicTab();
  if (!tab) return { ok: false, reason: "no-tab", tracks: [], source: "" };
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "EXPORT_QUEUE" });
    return {
      ok: true,
      source: (response && response.source) || "",
      tracks: (response && response.tracks) || []
    };
  } catch (err) {
    return {
      ok: false,
      reason: "unreachable",
      tracks: [],
      source: "",
      message: "无法读取列表，请刷新 QQ 音乐页面。"
    };
  }
}
