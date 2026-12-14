const viewport = document.querySelector("#viewport");
const plane = document.querySelector("#plane");
const search = document.querySelector("#search");
const reset = document.querySelector("#reset");
const empty = document.querySelector("#empty");
let notes = [];
let x = 24;
let y = 24;
let scale = 1;
let drag;
let viewFrame = null;
const layoutKey = "notepadCanvasPositions";
const stickyKey = "notepadCanvasStickies";
let positions = {};
let stickies = [];

function saveStickies() {
  chrome.storage.local.set({ [stickyKey]: stickies }).catch(console.warn);
}

function renderSticky(sticky) {
  const pair = document.createElement("section");
  pair.className = "pair";
  pair.style.left = sticky.x + "px";
  pair.style.top = sticky.y + "px";
  const card = document.createElement("div");
  card.className = "card sticky-card";
  const colors = { yellow: "#fff1af", green: "#def4dc", pink: "#fce1ec", blue: "#deedff" };
  const color = document.createElement("select");
  color.setAttribute("aria-label", "Sticky note color");
  for (const name of Object.keys(colors)) color.add(new Option(name, name));
  color.value = Object.hasOwn(colors, sticky.color) ? sticky.color : "yellow";
  card.style.backgroundColor = colors[color.value];
  color.addEventListener("change", () => {
    sticky.color = color.value;
    card.style.backgroundColor = colors[color.value];
    saveStickies();
  });
  const text = document.createElement("textarea");
  text.setAttribute("aria-label", "Sticky note");
  text.placeholder = "Write a note…";
  text.value = sticky.text;
  text.style.width = (sticky.width || 176) + "px";
  text.style.height = (sticky.height || 84) + "px";
  text.addEventListener("input", () => { sticky.text = text.value; saveStickies(); });
  text.addEventListener("pointerup", () => {
    sticky.width = text.offsetWidth;
    sticky.height = text.offsetHeight;
    saveStickies();
  });
  card.append(color, text);
  pair.append(card);
  plane.append(pair);
  attachMovement(pair, sticky.id);
  return text;
}

function attachMovement(pair, id) {
  const cards = [...pair.querySelectorAll(".card")];
  const connector = pair.querySelector(".connector");
  function draw() {
    const offsets = cards.map((card, index) => {
      const offset = positions[id]?.[index] || [0, 0];
      card.style.transform = `translate(${offset[0]}px, ${offset[1]}px)`;
      return [offset[0] + (index ? 234 : 0) + card.offsetWidth / 2,
        offset[1] + card.offsetHeight / 2];
    });
    if (!connector) return;
    const [[ax, ay], [bx, by]] = offsets;
    connector.style.left = ax + "px";
    connector.style.top = ay + "px";
    connector.style.width = Math.hypot(bx - ax, by - ay) + "px";
    connector.style.transform = `rotate(${Math.atan2(by - ay, bx - ax)}rad)`;
  }

  cards.forEach((card, index) => {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "card-drag";
    handle.textContent = "⠿";
    handle.setAttribute("aria-label", index ? "Move source card" : "Move note card");
    card.prepend(handle);
    let movement;
    function move(dx, dy) {
      const offsets = positions[id] || [];
      const [left, top] = offsets[index] || [0, 0];
      offsets[index] = [left + dx, top + dy];
      positions[id] = offsets;
      draw();
    }
    const save = () => chrome.storage.local.set({ [layoutKey]: positions }).catch(console.warn);
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || movement) return;
      movement = { id: event.pointerId, x: event.clientX, y: event.clientY };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (movement?.id !== event.pointerId) return;
      move((event.clientX - movement.x) / scale, (event.clientY - movement.y) / scale);
      movement.x = event.clientX;
      movement.y = event.clientY;
    });
    handle.addEventListener("lostpointercapture", () => {
      movement = null;
      save();
    });
    handle.addEventListener("keydown", (event) => {
      const delta = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
      if (!delta) return;
      event.stopPropagation();
      event.preventDefault();
      move(...delta);
      save();
    });
  });
  draw();
}

function updateView() {
  if (viewFrame !== null) return;
  viewFrame = requestAnimationFrame(drawView);
}

function drawView() {
  viewFrame = null;
  plane.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  viewport.style.backgroundPosition = `${x}px ${y}px`;
  viewport.style.backgroundSize = `${24 * scale}px ${24 * scale}px`;
  reset.textContent = Math.round(scale * 100) + "%";
}

function zoom(factor, cx = viewport.clientWidth / 2, cy = viewport.clientHeight / 2) {
  const next = Math.max(.2, Math.min(3, scale * factor));
  x = cx - (cx - x) * next / scale;
  y = cy - (cy - y) * next / scale;
  scale = next;
  updateView();
}

function render() {
  const query = search.value.trim().toLocaleLowerCase();
  const matches = notes.filter((note) => [note.title, note.pageTitle, note.pageNoteUrl, note.url, note.selectedText]
    .some((value) => typeof value === "string" && value.toLocaleLowerCase().includes(query)));
  plane.replaceChildren();
  empty.hidden = matches.length > 0;
  empty.textContent = query ? "No matching notes." : "No notes yet.";
  const columns = Math.max(1, Math.floor((viewport.clientWidth - 48) / 470));
  matches.forEach((note, index) => {
    const pair = document.createElement("section");
    pair.className = "pair";
    pair.style.left = (index % columns) * 470 + "px";
    pair.style.top = Math.floor(index / columns) * 190 + "px";
    const online = !note.type || note.type === "notepad";
    const editor = note.type === "word" ? "word-editor.html" : "note-editor.html";
    const url = online ? webUrl(note.url) : `${editor}?id=${encodeURIComponent(note.id)}`;
    pair.append(card("Note", note.title || "Untitled note", url));

    const source = webUrl(note.pageNoteUrl || note.url);
    if (source || note.calendarEventId) {
      const connector = document.createElement("span");
      connector.className = "connector";
      connector.setAttribute("aria-hidden", "true");
      const kind = note.calendarEventId ? "Calendar event" : note.elementSource?.kind === "img" ? "Image" : note.elementSource ? "Page element"
        : note.selectedText ? "Selected text" : "Web page";
      const sourceCard = card(kind, note.pageTitle || (source ? new URL(source).hostname : note.title || "Linked event"), source);
      sourceCard.classList.add("source");
      const imageUrl = webUrl(note.elementSource?.imageUrl);
      if (kind === "Image" && imageUrl) {
        const sourceLink = sourceCard.querySelector("a, strong");
        const image = document.createElement("img");
        image.className = "source-image";
        image.alt = "Image attached to " + (note.pageTitle || note.title || "this note");
        image.referrerPolicy = "no-referrer";
        image.decoding = "async";
        image.addEventListener("load", () => {
          sourceLink.textContent = source ? "Open source page" : "Saved image";
        }, { once: true });
        image.addEventListener("error", () => { image.hidden = true; }, { once: true });
        sourceCard.insertBefore(image, sourceLink);
        image.src = imageUrl;
      }
      if (typeof note.selectedText === "string") {
        const quote = document.createElement("p");
        quote.className = "excerpt";
        quote.textContent = note.selectedText.slice(0, 240);
        sourceCard.append(quote);
      }
      pair.append(connector, sourceCard);
    }
    plane.append(pair);
    attachMovement(pair, note.id);
  });
  const matchingStickies = stickies.filter((sticky) => sticky.text.toLocaleLowerCase().includes(query));
  matchingStickies.forEach(renderSticky);
  if (matchingStickies.length) empty.hidden = true;
}

function webUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value) && URL.canParse(value) ? value : "";
}

function card(kind, title, href) {
  const node = document.createElement("div");
  node.className = "card";
  const label = document.createElement("span");
  label.className = "kind";
  label.textContent = kind;
  const name = document.createElement(href ? "a" : "strong");
  name.textContent = title.slice(0, 160);
  if (href) {
    name.href = href;
    name.target = "_blank";
    name.rel = "noopener noreferrer";
  }
  node.append(label, name);
  return node;
}

viewport.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || event.target.closest(".card")) return;
  drag = { id: event.pointerId, x: event.clientX - x, y: event.clientY - y };
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add("panning");
});
viewport.addEventListener("pointermove", (event) => {
  if (drag?.id !== event.pointerId) return;
  x = event.clientX - drag.x;
  y = event.clientY - drag.y;
  updateView();
});
viewport.addEventListener("lostpointercapture", () => {
  drag = null;
  viewport.classList.remove("panning");
});
viewport.addEventListener("wheel", (event) => {
  event.preventDefault();
  const bounds = viewport.getBoundingClientRect();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
  const delta = Math.max(-160, Math.min(160, event.deltaY * unit));
  zoom(Math.exp(-delta * (event.ctrlKey ? .012 : .007)), event.clientX - bounds.left, event.clientY - bounds.top);
}, { passive: false });
viewport.addEventListener("keydown", (event) => {
  const delta = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[event.key];
  if (!delta) return;
  event.preventDefault();
  x += delta[0];
  y += delta[1];
  updateView();
});

function resetView() {
  x = y = 24;
  scale = 1;
  updateView();
}

reset.addEventListener("click", resetView);
document.querySelector("#addSticky").addEventListener("click", () => {
  const sticky = { id: "sticky-" + crypto.randomUUID(), x: (32 - x) / scale,
    y: (32 - y) / scale, text: "", color: "yellow" };
  stickies.push(sticky);
  saveStickies();
  if (search.value) { search.value = ""; render(); }
  else { empty.hidden = true; renderSticky(sticky).focus(); }
});
document.querySelector("#zoomIn").addEventListener("click", () => zoom(1.5));
document.querySelector("#zoomOut").addEventListener("click", () => zoom(1 / 1.5));
search.addEventListener("input", () => { resetView(); render(); });
window.addEventListener("resize", render);
function setNotes(value) {
  notes = Array.isArray(value) ? value.filter((note) => note && typeof note.id === "string") : [];
  render();
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.notepadHistory) setNotes(changes.notepadHistory.newValue);
});
chrome.storage.local.get(["notepadHistory", layoutKey, stickyKey]).then((data) => {
  positions = Object.assign(Object.create(null), data[layoutKey]);
  stickies = Array.isArray(data[stickyKey]) ? data[stickyKey].filter((sticky) =>
    sticky && typeof sticky.text === "string" && typeof sticky.id === "string") : [];
  setNotes(data.notepadHistory);
});
updateView();
