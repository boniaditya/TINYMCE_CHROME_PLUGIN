importScripts("drive-backup.js");

const selectionMenuId = "notepad-add-selection";
const elementMenuId = "notepad-add-element";
const imageMenuId = "notepad-add-image";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.remove(imageMenuId, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: imageMenuId, title: "Add note to this image",
      contexts: ["image"],
      documentUrlPatterns: ["http://*/*", "https://*/*"]
    });
  });
  chrome.contextMenus.remove(elementMenuId, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: elementMenuId, title: "Select element and add note",
      contexts: ["page", "link", "image", "video", "audio"],
      documentUrlPatterns: ["http://*/*", "https://*/*"]
    });
  });
  chrome.contextMenus.remove(selectionMenuId, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: selectionMenuId,
      title: "Add note from selection",
      contexts: ["selection"],
      documentUrlPatterns: ["http://*/*", "https://*/*"]
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const pickingElement = info.menuItemId === elementMenuId;
  const notingImage = info.menuItemId === imageMenuId;
  if (!pickingElement && !notingImage && (info.menuItemId !== selectionMenuId || !info.selectionText?.trim())) return;
  try {
    const url = new URL(info.pageUrl || tab?.url);
    if (!["https:", "http:"].includes(url.protocol)) return;
    url.username = "";
    url.password = "";
    let elementSource;
    if (notingImage) {
      const imageUrl = /^https?:\/\//i.test(info.srcUrl || "") ? info.srcUrl : "";
      elementSource = { kind: "img", text: "", imageUrl };
    }
    if (pickingElement) {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [info.frameId || 0] }, func: pickNoteElement
      });
      elementSource = result?.result;
      if (!elementSource) return;
    }
    const picker = await chrome.tabs.create({ url: "about:blank" });
    const key = "selectionDraft:" + picker.id;
    await chrome.storage.session.set({ [key]: {
      pageNoteUrl: url.href,
      pageTitle: tab?.title?.trim() || url.hostname,
      selectedText: elementSource ? elementSource.text : info.selectionText,
      ...(elementSource ? { elementSource } : {})
    } });
    await chrome.tabs.update(picker.id, { url: chrome.runtime.getURL("src/notes.html?selectionNote=1") });
  } catch (error) {
    console.warn("Could not open the selection note picker.", error);
  }
});

function pickNoteElement() {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const { signal } = controller;
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #00796b;background:#00796b22;box-sizing:border-box";
    const hint = document.createElement("div");
    hint.textContent = "Click an element to add a note · Esc to cancel";
    hint.style.cssText = "position:fixed;top:12px;left:12px;pointer-events:none;z-index:2147483647;background:#173832;color:white;padding:10px;border-radius:6px;font:14px system-ui";
    document.body.append(overlay, hint);
    const timer = setTimeout(() => finish(null), 60000);
    function finish(result) {
      clearTimeout(timer);
      controller.abort();
      overlay.remove();
      hint.remove();
      resolve(result);
    }
    window.addEventListener("pointermove", (event) => {
      const rect = event.target.getBoundingClientRect();
      Object.assign(overlay.style, { left: rect.left + "px", top: rect.top + "px",
        width: rect.width + "px", height: rect.height + "px" });
    }, { capture: true, signal });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(null);
      }
    }, { capture: true, signal });
    window.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const element = event.target;
      const kind = element.localName;
      const text = (element.innerText?.trim() || element.getAttribute("aria-label") ||
        element.getAttribute("alt") || element.getAttribute("title") || "").slice(0, 8000);
      const path = [];
      for (let node = element; node && node !== document.body; node = node.parentElement) {
        const index = [...(node.parentElement?.children || [])].indexOf(node) + 1;
        path.unshift(CSS.escape(node.localName) + ":nth-child(" + index + ")");
      }
      finish({ kind, text, selector: ["body", ...path].join(" > ") });
    }, { capture: true, signal });
  });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove("selectionDraft:" + tabId).catch(console.warn);
});

let calendarNoteWrites = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const { calendarNote: action, type } = message || {};
  const picker = sender.url?.startsWith(chrome.runtime.getURL("src/notes.html") + "?calendarNote=");
  if (sender.frameId !== 0 || (picker ? action !== "create" :
    !sender.url?.startsWith("https://calendar.google.com/calendar/") || !["preview", "open", "badges"].includes(action))) return;

  async function findNote() {
    let { eventId, title } = message;
    let draftKey;
    if (picker) {
      if (!["word", "ckeditor", "tinymce", "tiptap", "milkdown", "markdown", "plain"].includes(type)) throw new Error("Unsupported editor");
      draftKey = "calendarDraft:" + new URL(sender.url).searchParams.get("calendarNote");
      const { [draftKey]: draft } = await chrome.storage.session.get(draftKey);
      if (!draft || draft.tabId !== sender.tab?.id) throw new Error("Expired picker");
      ({ eventId, title } = draft);
    }
    const { notepadHistory } = await chrome.storage.local.get("notepadHistory");
    const notes = Array.isArray(notepadHistory) ? notepadHistory : [];
    if (action === "badges") {
      if (!Array.isArray(message.ids) || message.ids.length > 500) return [];
      const ids = new Set(message.ids);
      return [...new Set(notes.map((note) => note?.calendarEventId).filter((id) => typeof id === "string" && ids.has(id)))];
    }
    if (typeof eventId !== "string" || !eventId || eventId.length > 1024) throw new Error("Invalid event");
    const note = notes.find((entry) => entry?.calendarEventId === eventId);
    if (action === "preview") return note ? {
      title: note.title,
      content: String(note.type === "word"
        ? note.documentTabs?.find((tab) => tab.id === note.activeDocumentTabId)?.content ?? note.content ?? ""
        : note.content || "").slice(0, 4000),
      rich: !["plain", "markdown", "milkdown"].includes(note.type)
    } : null;

    if (!note && !picker) {
      const token = crypto.randomUUID();
      const tab = await chrome.tabs.create({ url: "about:blank" });
      await chrome.storage.session.set({ ["calendarDraft:" + token]: { eventId, title, tabId: tab.id } });
      await chrome.tabs.update(tab.id, { url: chrome.runtime.getURL("src/notes.html?calendarNote=" + token) });
      return { choosing: true };
    }

    const record = note || {
      id: crypto.randomUUID(),
      type,
      title: typeof title === "string" && title.trim() ? title.trim().slice(0, 160) : "Calendar event note",
      content: "",
      calendarEventId: eventId,
      createdAt: Date.now()
    };
    if (!note) await chrome.storage.local.set({ notepadHistory: [record, ...notes] });
    const page = record.type === "word" ? "word-editor.html" : "note-editor.html";
    const url = chrome.runtime.getURL(`src/${page}?id=${encodeURIComponent(record.id)}`);
    if (picker) {
      await chrome.tabs.update(sender.tab.id, { url });
      await chrome.storage.session.remove(draftKey);
    } else await chrome.tabs.create({ url });
    return { opened: true };
  }

  const writes = action === "open" || action === "create";
  const operation = writes ? calendarNoteWrites.then(findNote) : findNote();
  if (writes) calendarNoteWrites = operation.catch(() => {});
  operation.then(respond, () => respond({ error: "Could not access the event note." }));
  return true;
});

// Editor types that have been removed from the extension. Notes created with
// them are purged from history so they never appear again.
const PURGED_NOTE_TYPES = ["aloha", "jce", "jck"];
const LINK_HISTORY_KEY = "notepadLinkHistory";
const LINK_HISTORY_LIMIT = 100;
const DIRECT_TRANSITIONS = new Set(["typed", "auto_bookmark"]);

chrome.runtime.onInstalled.addListener(cleanStoredHistory);
chrome.runtime.onStartup.addListener(cleanStoredHistory);

if (chrome.webNavigation?.onCommitted) {
  chrome.webNavigation.onCommitted.addListener(trackDirectNavigation, {
    url: [{ schemes: ["http", "https"] }]
  });
}

async function cleanStoredHistory() {
  await purgeRemovedEditorNotes();
  await purgeUnsupportedLinkHistory();
}

async function purgeRemovedEditorNotes() {
  const { notepadHistory } = await chrome.storage.local.get("notepadHistory");
  if (!Array.isArray(notepadHistory)) {
    return;
  }
  const cleaned = notepadHistory.filter((note) => !PURGED_NOTE_TYPES.includes(note?.type));
  if (cleaned.length !== notepadHistory.length) {
    await chrome.storage.local.set({ notepadHistory: cleaned });
  }
}

async function purgeUnsupportedLinkHistory() {
  const data = await chrome.storage.local.get(LINK_HISTORY_KEY);
  const history = Array.isArray(data[LINK_HISTORY_KEY]) ? data[LINK_HISTORY_KEY] : [];
  const cleaned = filterSupportedLinkHistory(history);
  if (cleaned.length !== history.length) {
    await chrome.storage.local.set({ [LINK_HISTORY_KEY]: cleaned });
  }
}

async function trackDirectNavigation(details) {
  if (details.frameId !== 0 || !DIRECT_TRANSITIONS.has(details.transitionType)) {
    return;
  }

  const entry = createHistoryEntry(details.url);
  if (!entry) {
    return;
  }

  const data = await chrome.storage.local.get(LINK_HISTORY_KEY);
  const history = filterSupportedLinkHistory(data[LINK_HISTORY_KEY]);
  const previous = history.find((item) => item.url === entry.url);
  const nextEntry = {
    ...previous,
    ...entry,
    openedAt: Date.now(),
    openCount: (previous?.openCount || 0) + 1
  };
  const nextHistory = [
    nextEntry,
    ...history.filter((item) => item.url !== entry.url)
  ].slice(0, LINK_HISTORY_LIMIT);

  await chrome.storage.local.set({ [LINK_HISTORY_KEY]: nextHistory });
}

function createHistoryEntry(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    return null;
  }

  if (!onlineNotepadHost(url.hostname)) {
    return null;
  }

  return {
    id: historyId(url.href),
    type: "notepad-link",
    url: url.href,
    host: url.hostname,
    title: titleFromUrl(url)
  };
}

function filterSupportedLinkHistory(history) {
  return (Array.isArray(history) ? history : []).filter((item) => {
    try {
      return item?.url && onlineNotepadHost(new URL(item.url).hostname);
    } catch {
      return false;
    }
  });
}

function onlineNotepadHost(hostname) {
  return hostname === "notepad.pw" || hostname === "notepad.cc";
}

function titleFromUrl(url) {
  const slug = decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, ""));
  if (onlineNotepadHost(url.hostname)) {
    return slug ? `${url.hostname}/${slug}` : url.hostname;
  }
  return url.pathname && url.pathname !== "/"
    ? `${url.hostname}${url.pathname}`
    : url.hostname;
}

function historyId(url) {
  let hash = 0;
  for (let index = 0; index < url.length; index += 1) {
    hash = ((hash << 5) - hash + url.charCodeAt(index)) | 0;
  }
  return `history-${Math.abs(hash)}`;
}
