(() => {
  const eventSelector = "[data-eventid]";
  const iconUrl = chrome.runtime.getURL("icons/icon-32.png");
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      :host { position: fixed; z-index: 2147483647; }
      div, button { background: #fff; color: #182329; font: 14px system-ui; }
      div { border: 1px solid #ccd9d7; border-radius: 10px; box-shadow: 0 5px 20px #0003; padding: 12px; width: min(300px, calc(100vw - 42px)); }
      p { white-space: pre-wrap; overflow-wrap: anywhere; margin: 7px 0 0; }
      header { display: flex; align-items: center; gap: 7px; }
      header img { width: 19px; height: 19px; }
      button { border: 1px solid #00796b; border-radius: 8px; color: #00695c; cursor: pointer; padding: 7px 11px; }
      button:focus-visible { outline: 2px solid #00695c; outline-offset: 2px; }
    </style>
    <div hidden><header><img alt="Notepad Library"><strong></strong></header><p></p></div>
    <button type="button" hidden></button>`;
  const preview = root.querySelector("div");
  preview.querySelector("img").src = iconUrl;
  const button = root.querySelector("button");
  document.body.append(host);
  let hovered;
  let clicked;
  let timer;
  const badges = new Map();
  let badgeTimer;
  let badgeGeneration = 0;

  async function refreshBadges() {
    const generation = ++badgeGeneration;
    const events = [...document.querySelectorAll(eventSelector)];
    const ids = [...new Set(events.map((element) => element.getAttribute("data-eventid")).filter(Boolean))];
    const requests = [];
    for (let i = 0; i < ids.length; i += 500) {
      requests.push(chrome.runtime.sendMessage({ calendarNote: "badges", ids: ids.slice(i, i + 500) }));
    }
    const results = await Promise.all(requests).catch(() => null);
    if (generation !== badgeGeneration || !results || results.some((result) => !Array.isArray(result))) return;
    const saved = new Set(results.flat());
    const marked = new Set(events.filter((element) => element.isConnected && saved.has(element.getAttribute("data-eventid"))));
    for (const [element, badge] of badges) {
      if (!marked.has(element) || badge.parentNode !== element) {
        badge.remove();
        element.classList.remove("notepad-calendar-badge-anchor");
        badges.delete(element);
      }
    }
    for (const element of marked) {
      if (badges.has(element)) continue;
      const badge = document.createElement("img");
      badge.dataset.notepadCalendarBadge = "";
      badge.setAttribute("aria-hidden", "true");
      badge.alt = "";
      badge.title = "Notepad Library · Saved event note";
      badge.src = iconUrl;
      if (getComputedStyle(element).position === "static") element.classList.add("notepad-calendar-badge-anchor");
      badges.set(element, badge);
      element.append(badge);
    }
  }

  function scheduleBadges() {
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(refreshBadges, 180);
  }
  new MutationObserver((changes) => {
    if (changes.some((change) => change.type === "attributes" ||
      [...change.addedNodes, ...change.removedNodes].some((node) =>
        node instanceof Element && !node.hasAttribute("data-notepad-calendar-badge")))) scheduleBadges();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-eventid"] });
  window.addEventListener("focus", scheduleBadges);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.notepadHistory) scheduleBadges();
  });
  scheduleBadges();

  const request = (action, event) => chrome.runtime.sendMessage({
    calendarNote: action, eventId: event.id, title: event.title
  });

  function eventAt(target) {
    const element = target instanceof Element ? target.closest(eventSelector) : null;
    const id = element?.getAttribute("data-eventid");
    if (!id) return null;
    return { element, id, title: (element.getAttribute("aria-label") || element.innerText || "").trim() };
  }

  function position(element, panel) {
    const rect = element.getBoundingClientRect();
    host.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8))}px`;
    host.style.top = `${rect.bottom + panel.offsetHeight + 14 <= innerHeight
      ? rect.bottom + 6 : Math.max(8, rect.top - panel.offsetHeight - 6)}px`;
  }

  function clearPreview() {
    clearTimeout(timer);
    hovered = null;
    preview.hidden = true;
  }

  document.addEventListener("pointerover", (event) => {
    const item = eventAt(event.target);
    if (hovered?.element === item?.element) return;
    clearPreview();
    if (!item || !button.hidden) return;
    hovered = item;
    timer = setTimeout(async () => {
      const note = await request("preview", item).catch(() => null);
      if (hovered !== item || !item.element.isConnected || !note || note.error) return;
      preview.querySelector("strong").textContent = note.title;
      const markup = document.createElement("template");
      if (note.rich) markup.innerHTML = note.content;
      const content = note.rich ? markup.content.textContent : note.content;
      preview.querySelector("p").textContent = content.trim().slice(0, 420) || "Empty note";
      preview.hidden = false;
      position(item.element, preview);
    }, 450);
  });
  document.addEventListener("pointerout", (event) => {
    if (hovered && !hovered.element.contains(event.relatedTarget)) clearPreview();
  });
  document.addEventListener("click", async (event) => {
    if (event.composedPath().includes(host)) return;
    clearPreview();
    button.hidden = true;
    const item = eventAt(event.target);
    clicked = item;
    if (!item) return;
    if (event.target.closest("[data-notepad-calendar-badge]")) {
      event.preventDefault();
      event.stopPropagation();
      await request("open", item).catch(() => null);
      return;
    }
    const note = await request("preview", item).catch(() => ({ error: true }));
    if (clicked !== item || !item.element.isConnected || note?.error) return;
    button.textContent = note ? "Open event note" : "Create event note";
    button.hidden = false;
    position(item.element, button);
  }, true);

  button.addEventListener("click", async () => {
    if (!clicked || button.disabled) return;
    const item = clicked;
    button.disabled = true;
    try {
      const result = await request("open", item);
      if (clicked === item) button.textContent = result?.opened ? "Open event note"
        : result?.choosing ? "Create event note" : "Try opening event note again";
    } catch {
      if (clicked === item) button.textContent = "Try opening event note again";
    } finally {
      button.disabled = false;
    }
  });

  function dismiss() {
    clearPreview();
    clicked = null;
    button.hidden = true;
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") dismiss();
  });
  window.addEventListener("scroll", dismiss, true);
  window.addEventListener("resize", dismiss);
})();
