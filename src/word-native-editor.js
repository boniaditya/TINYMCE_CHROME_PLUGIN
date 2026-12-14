const STORAGE_KEY = "notepadHistory";

const titleInput = document.querySelector("#documentTitle");
const fileInput = document.querySelector("#fileInput");
const openButton = document.querySelector("#openButton");
const printButton = document.querySelector("#printButton");
const zoomSelect = document.querySelector("#zoomSelect");
const settingsButton = document.querySelector("#settingsButton");
const tabsToggleButton = document.querySelector("#tabsToggleButton");
const wordWorkspace = document.querySelector("#wordWorkspace");
const documentTabsPanel = document.querySelector("#documentTabsPanel");
const documentTabsList = document.querySelector("#documentTabsList");
const addTabButton = document.querySelector("#addTabButton");
const moveTabsButton = document.querySelector("#moveTabsButton");
const collapseTabsButton = document.querySelector("#collapseTabsButton");
const tabContextMenu = document.querySelector("#tabContextMenu");
const renameTabDialog = document.querySelector("#renameTabDialog");
const renameTabForm = document.querySelector("#renameTabForm");
const renameTabInput = document.querySelector("#renameTabInput");
const exportButton = document.querySelector("#exportButton");
const exportMenu = document.querySelector("#exportMenu");
const saveState = document.querySelector("#saveState");
const notice = document.querySelector("#notice");
const editorElement = document.querySelector("#editor");
const formatToolbar = document.querySelector("#formatToolbar");
const fontSizeSelect = document.querySelector("#fontSizeSelect");
const textColor = document.querySelector("#textColor");
const highlightColor = document.querySelector("#highlightColor");
const numberedMenuButton = document.querySelector("#numberedMenuButton");
const numberedMenu = document.querySelector("#numberedMenu");
const checklistMenuButton = document.querySelector("#checklistMenuButton");
const checklistMenu = document.querySelector("#checklistMenu");
const imageTools = document.querySelector("#imageTools");
const imageResizeHandle = document.querySelector("#imageResizeHandle");
const cropDialog = document.querySelector("#cropDialog");
const cropCanvas = document.querySelector("#cropCanvas");
const cropFrame = document.querySelector("#cropFrame");
const applyCropButton = document.querySelector("#applyCropButton");
const cropInputs = ["cropLeft", "cropRight", "cropTop", "cropBottom"].map((id) => document.querySelector(`#${id}`));

const state = {
  id: new URLSearchParams(location.search).get("id"),
  record: null,
  editor: null,
  saveTimer: 0,
  sourceFormat: "docx",
  sourceName: "Untitled.docx",
  zoom: 1,
  savedRange: null,
  selectedImage: null,
  cropImage: null,
  documentTabs: [],
  activeDocumentTabId: null,
  tabsPanelOpen: true,
  tabsPanelSide: "left",
  contextTabId: null,
  renameTabId: null
};

init();

async function init() {
  const requiredElements = {
    titleInput, fileInput, openButton, printButton, zoomSelect, settingsButton, tabsToggleButton,
    wordWorkspace, documentTabsPanel, documentTabsList, addTabButton, moveTabsButton,
    collapseTabsButton, tabContextMenu, renameTabDialog, renameTabForm, renameTabInput, exportButton,
    exportMenu, saveState, notice, editorElement, formatToolbar,
    fontSizeSelect, textColor, highlightColor, numberedMenuButton, numberedMenu, checklistMenuButton, checklistMenu, imageTools, imageResizeHandle,
    cropDialog, cropCanvas, cropFrame, applyCropButton, ...cropInputs
  };
  const missingElements = Object.entries(requiredElements).filter(([, element]) => !element).map(([name]) => name);
  if (missingElements.length) {
    console.error(`Word editor UI mismatch: missing ${missingElements.join(", ")}`);
    return;
  }
  if (!state.id) return showNotice("This Word document is missing its library id.", true);
  state.record = await getRecord();
  if (!state.record) return showNotice("This Word document could not be found in the library.", true);

  titleInput.value = state.record.title || "Untitled document";
  state.sourceFormat = state.record.sourceFormat || "docx";
  state.sourceName = state.record.sourceName || `${safeFilename(titleInput.value)}.${state.sourceFormat}`;
  initializeDocumentTabs();
  const settingsData = await chrome.storage.local.get("notepadSettings");
  const defaultZoom = Number(settingsData.notepadSettings?.wordDefaultZoom) || 1;
  state.zoom = Number(state.record.viewZoom) || defaultZoom;
  zoomSelect.value = String(state.zoom);
  applyZoom();

  try {
    state.editor = await createEditor(activeDocumentTab().content);
  } catch (error) {
    console.error(error);
    showNotice("The local Word editor could not start. Reload the extension and try again.", true);
    return;
  }

  titleInput.addEventListener("input", scheduleSave);
  editorElement.addEventListener("input", scheduleSave);
  editorElement.addEventListener("change", (event) => {
    if (event.target.matches('.word-checklist input[type="checkbox"]')) {
      event.target.toggleAttribute("checked", event.target.checked);
      scheduleSave();
    }
  });
  editorElement.addEventListener("keydown", handleChecklistKeydown);
  installFormattingToolbar();
  installImageEditing();
  openButton.addEventListener("click", () => fileInput.click());
  printButton.addEventListener("click", () => window.print());
  settingsButton.addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("src/settings.html"), active: true }));
  tabsToggleButton.addEventListener("click", toggleTabsPanel);
  moveTabsButton.addEventListener("click", moveTabsPanel);
  collapseTabsButton.addEventListener("click", collapseTabsPanel);
  addTabButton.addEventListener("click", addDocumentTab);
  tabContextMenu.addEventListener("click", handleTabContextAction);
  renameTabForm.addEventListener("submit", submitTabRename);
  renameTabDialog.addEventListener("click", (event) => {
    if (event.target.closest("[data-rename-cancel]")) closeRenameTabDialog();
  });
  document.addEventListener("click", closeTabContextMenu);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!renameTabDialog.hidden) closeRenameTabDialog();
    else closeTabContextMenu();
  });
  renderDocumentTabs();
  zoomSelect.addEventListener("change", changeZoom);
  fileInput.addEventListener("change", importSelectedFile);
  exportButton.addEventListener("click", toggleExportMenu);
  exportMenu.addEventListener("click", exportSelectedFormat);
  document.addEventListener("click", closeExportMenuFromOutside);
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".word-checklist-menu")) closeChecklistMenu();
    if (!event.target.closest(".word-numbered-menu")) closeNumberedMenu();
  });
  window.addEventListener("resize", positionChecklistMenu);
  window.addEventListener("scroll", positionChecklistMenu, true);
  window.addEventListener("resize", positionNumberedMenu);
  window.addEventListener("scroll", positionNumberedMenu, true);
  window.addEventListener("beforeunload", saveNow);
  state.editor.focus();
}

function initializeDocumentTabs() {
  const fallbackContent = state.record.content || "<p>Start writing, or open a local Word document.</p>";
  const storedTabs = Array.isArray(state.record.documentTabs) ? state.record.documentTabs : [];
  state.documentTabs = storedTabs
    .filter((tab) => tab && typeof tab === "object")
    .map((tab, index) => ({
      id: String(tab.id || makeTabId()),
      title: String(tab.title || `Tab ${index + 1}`),
      content: typeof tab.content === "string" ? tab.content : "<p></p>"
    }));
  if (!state.documentTabs.length) {
    state.documentTabs = [{ id: makeTabId(), title: "Tab 1", content: fallbackContent }];
  }
  state.activeDocumentTabId = state.documentTabs.some((tab) => tab.id === state.record.activeDocumentTabId)
    ? state.record.activeDocumentTabId
    : state.documentTabs[0].id;
  state.tabsPanelOpen = state.record.tabsPanelOpen !== false;
  state.tabsPanelSide = state.record.tabsPanelSide === "right" ? "right" : "left";
  applyTabsPanelVisibility();
}

function makeTabId() {
  return `tab-${crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
}

function activeDocumentTab() {
  return state.documentTabs.find((tab) => tab.id === state.activeDocumentTabId) || state.documentTabs[0];
}

function captureActiveTabContent() {
  const tab = activeDocumentTab();
  if (tab && state.editor) tab.content = state.editor.getData();
}

function toggleTabsPanel() {
  state.tabsPanelOpen = !state.tabsPanelOpen;
  applyTabsPanelVisibility();
  scheduleSave();
}

function collapseTabsPanel() {
  state.tabsPanelOpen = false;
  applyTabsPanelVisibility();
  scheduleSave();
  tabsToggleButton.focus();
}

function moveTabsPanel() {
  state.tabsPanelSide = state.tabsPanelSide === "left" ? "right" : "left";
  applyTabsPanelPosition();
  scheduleSave();
}

function applyTabsPanelVisibility() {
  documentTabsPanel.hidden = !state.tabsPanelOpen;
  tabsToggleButton.setAttribute("aria-expanded", String(state.tabsPanelOpen));
  tabsToggleButton.classList.toggle("is-active", state.tabsPanelOpen);
  applyTabsPanelPosition();
}

function applyTabsPanelPosition() {
  const isRight = state.tabsPanelSide === "right";
  wordWorkspace.dataset.tabsSide = state.tabsPanelSide;
  moveTabsButton.textContent = isRight ? "⇤" : "⇥";
  moveTabsButton.title = `Move tabs panel to the ${isRight ? "left" : "right"}`;
  moveTabsButton.setAttribute("aria-label", moveTabsButton.title);
  collapseTabsButton.textContent = isRight ? "›" : "‹";
}

function renderDocumentTabs() {
  closeTabContextMenu();
  documentTabsList.replaceChildren();
  for (const tab of state.documentTabs) {
    const row = document.createElement("div");
    row.className = `document-tab${tab.id === state.activeDocumentTabId ? " is-active" : ""}`;
    row.dataset.tabId = tab.id;
    row.setAttribute("role", "tab");
    row.setAttribute("aria-selected", String(tab.id === state.activeDocumentTabId));
    row.setAttribute("aria-label", `${tab.title}. Right-click for actions.`);
    row.tabIndex = tab.id === state.activeDocumentTabId ? 0 : -1;
    row.textContent = tab.title;
    row.addEventListener("click", () => switchDocumentTab(tab.id));
    row.addEventListener("contextmenu", (event) => openTabContextMenu(event, tab.id));
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); switchDocumentTab(tab.id); }
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        const rect = row.getBoundingClientRect();
        openTabContextMenu({ preventDefault() {}, clientX: rect.left + 18, clientY: rect.bottom - 2 }, tab.id);
      }
    });
    documentTabsList.append(row);
  }
}

function openTabContextMenu(event, tabId) {
  event.preventDefault();
  state.contextTabId = tabId;
  tabContextMenu.hidden = false;
  const width = tabContextMenu.offsetWidth || 150;
  const height = tabContextMenu.offsetHeight || 112;
  tabContextMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, event.clientX))}px`;
  tabContextMenu.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, event.clientY))}px`;
  tabContextMenu.querySelector("button")?.focus();
}

function closeTabContextMenu(event) {
  if (event?.target?.closest?.("#tabContextMenu")) return;
  tabContextMenu.hidden = true;
  state.contextTabId = null;
}

async function handleTabContextAction(event) {
  const action = event.target.closest("[data-tab-menu-action]")?.dataset.tabMenuAction;
  const tabId = state.contextTabId;
  if (!action || !tabId) return;
  tabContextMenu.hidden = true;
  state.contextTabId = null;
  if (action === "rename") await renameDocumentTab(tabId);
  if (action === "duplicate") await duplicateDocumentTab(tabId);
  if (action === "delete") await deleteDocumentTab(tabId);
}

async function switchDocumentTab(id) {
  if (id === state.activeDocumentTabId) return;
  captureActiveTabContent();
  state.activeDocumentTabId = id;
  state.editor.setData(activeDocumentTab().content);
  clearImageSelection();
  renderDocumentTabs();
  await saveNow();
  state.editor.focus();
}

async function addDocumentTab() {
  captureActiveTabContent();
  const tab = { id: makeTabId(), title: `Tab ${state.documentTabs.length + 1}`, content: "<p></p>" };
  state.documentTabs.push(tab);
  state.activeDocumentTabId = tab.id;
  state.editor.setData(tab.content);
  renderDocumentTabs();
  await saveNow();
  state.editor.focus();
}

function renameDocumentTab(id) {
  const tab = state.documentTabs.find((item) => item.id === id);
  if (!tab) return;
  state.renameTabId = id;
  renameTabInput.value = tab.title;
  renameTabDialog.hidden = false;
  window.requestAnimationFrame(() => {
    renameTabInput.focus();
    renameTabInput.select();
  });
}

function closeRenameTabDialog() {
  renameTabDialog.hidden = true;
  state.renameTabId = null;
}

async function submitTabRename(event) {
  event.preventDefault();
  const tab = state.documentTabs.find((item) => item.id === state.renameTabId);
  const title = renameTabInput.value.trim();
  if (!tab || !title) return;
  tab.title = title;
  closeRenameTabDialog();
  renderDocumentTabs();
  await saveNow();
}

async function duplicateDocumentTab(id) {
  captureActiveTabContent();
  const source = state.documentTabs.find((item) => item.id === id);
  if (!source) return;
  const copy = { id: makeTabId(), title: `${source.title} copy`, content: source.content };
  const index = state.documentTabs.indexOf(source);
  state.documentTabs.splice(index + 1, 0, copy);
  state.activeDocumentTabId = copy.id;
  state.editor.setData(copy.content);
  renderDocumentTabs();
  await saveNow();
}

async function deleteDocumentTab(id) {
  if (state.documentTabs.length === 1) return showNotice("A document must keep at least one tab.", true);
  const tab = state.documentTabs.find((item) => item.id === id);
  if (!tab || !await NotepadDialogs.confirm(`Delete “${tab.title}”?`, { title: "Delete document tab", acceptLabel: "Delete", danger: true })) return;
  const index = state.documentTabs.indexOf(tab);
  state.documentTabs.splice(index, 1);
  if (state.activeDocumentTabId === id) {
    const next = state.documentTabs[Math.min(index, state.documentTabs.length - 1)];
    state.activeDocumentTabId = next.id;
    state.editor.setData(next.content);
  }
  renderDocumentTabs();
  await saveNow();
}

function installImageEditing() {
  editorElement.addEventListener("click", (event) => {
    const image = event.target.closest("img");
    if (image && editorElement.contains(image)) {
      event.preventDefault();
      selectImage(image);
    } else {
      clearImageSelection();
    }
  });
  imageTools.addEventListener("click", handleImageToolClick);
  imageResizeHandle.addEventListener("pointerdown", startImageResize);
  cropInputs.forEach((input) => input.addEventListener("input", updateCropPreview));
  cropDialog.addEventListener("click", (event) => {
    if (event.target.closest("[data-crop-close]")) closeCropDialog();
  });
  applyCropButton.addEventListener("click", applyImageCrop);
  window.addEventListener("scroll", positionImageControls, true);
  window.addEventListener("resize", positionImageControls);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!cropDialog.hidden) closeCropDialog();
      else clearImageSelection();
    }
  });
}

function selectImage(image) {
  clearImageSelection();
  state.selectedImage = image;
  image.classList.add("is-selected-image");
  imageTools.hidden = false;
  imageResizeHandle.hidden = false;
  positionImageControls();
}

function clearImageSelection() {
  state.selectedImage?.classList.remove("is-selected-image");
  state.selectedImage = null;
  imageTools.hidden = true;
  imageResizeHandle.hidden = true;
}

function positionImageControls() {
  const image = state.selectedImage;
  if (!image?.isConnected) return clearImageSelection();
  const rect = image.getBoundingClientRect();
  const toolbarWidth = imageTools.offsetWidth || 340;
  imageTools.style.left = `${Math.max(8, Math.min(window.innerWidth - toolbarWidth - 8, rect.left))}px`;
  imageTools.style.top = `${Math.max(8, rect.top - imageTools.offsetHeight - 9)}px`;
  imageResizeHandle.style.left = `${rect.right - 8}px`;
  imageResizeHandle.style.top = `${rect.bottom - 8}px`;
}

async function handleImageToolClick(event) {
  const action = event.target.closest("[data-image-action]")?.dataset.imageAction;
  const image = state.selectedImage;
  if (!action || !image) return;
  if (["small", "medium", "large"].includes(action)) {
    image.style.width = ({ small: "25%", medium: "50%", large: "100%" })[action];
    image.style.height = "auto";
    positionImageControls();
    scheduleSave();
  } else if (action === "crop") {
    openCropDialog(image);
  } else if (action === "alt") {
    const value = await NotepadDialogs.prompt("Describe this image", image.alt || "", { title: "Image description", inputLabel: "Alternative text", acceptLabel: "Save" });
    if (value !== null) { image.alt = value.trim(); scheduleSave(); }
  } else if (action === "remove") {
    image.remove();
    clearImageSelection();
    scheduleSave();
  }
}

function startImageResize(event) {
  const image = state.selectedImage;
  if (!image) return;
  event.preventDefault();
  imageResizeHandle.setPointerCapture(event.pointerId);
  const startX = event.clientX;
  const startWidth = image.getBoundingClientRect().width;
  const maxWidth = editorElement.getBoundingClientRect().width - 20;
  const move = (moveEvent) => {
    const width = Math.max(60, Math.min(maxWidth, startWidth + moveEvent.clientX - startX));
    image.style.width = `${Math.round(width)}px`;
    image.style.height = "auto";
    positionImageControls();
  };
  const end = () => {
    imageResizeHandle.removeEventListener("pointermove", move);
    imageResizeHandle.removeEventListener("pointerup", end);
    imageResizeHandle.removeEventListener("pointercancel", end);
    scheduleSave();
  };
  imageResizeHandle.addEventListener("pointermove", move);
  imageResizeHandle.addEventListener("pointerup", end);
  imageResizeHandle.addEventListener("pointercancel", end);
}

async function openCropDialog(image) {
  try {
    const source = await loadImage(image.src);
    state.cropImage = source;
    cropCanvas.width = source.naturalWidth;
    cropCanvas.height = source.naturalHeight;
    cropCanvas.getContext("2d").drawImage(source, 0, 0);
    cropInputs.forEach((input) => { input.value = "0"; });
    cropDialog.hidden = false;
    updateCropPreview();
  } catch (error) {
    console.error(error);
    showNotice("This image could not be prepared for cropping.", true);
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function updateCropPreview() {
  if (cropDialog.hidden || !state.cropImage) return;
  cropInputs.forEach((input) => { input.nextElementSibling.textContent = `${input.value}%`; });
  const [left, right, top, bottom] = cropInputs.map((input) => Number(input.value));
  const canvasRect = cropCanvas.getBoundingClientRect();
  cropFrame.style.left = `${cropCanvas.offsetLeft + canvasRect.width * left / 100}px`;
  cropFrame.style.top = `${cropCanvas.offsetTop + canvasRect.height * top / 100}px`;
  cropFrame.style.width = `${canvasRect.width * (100 - left - right) / 100}px`;
  cropFrame.style.height = `${canvasRect.height * (100 - top - bottom) / 100}px`;
}

function applyImageCrop() {
  const target = state.selectedImage;
  const source = state.cropImage;
  if (!target || !source) return closeCropDialog();
  const [left, right, top, bottom] = cropInputs.map((input) => Number(input.value) / 100);
  const sourceX = Math.round(source.naturalWidth * left);
  const sourceY = Math.round(source.naturalHeight * top);
  const sourceWidth = Math.max(1, Math.round(source.naturalWidth * (1 - left - right)));
  const sourceHeight = Math.max(1, Math.round(source.naturalHeight * (1 - top - bottom)));
  const output = document.createElement("canvas");
  output.width = sourceWidth;
  output.height = sourceHeight;
  output.getContext("2d").drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
  target.src = output.toDataURL("image/png");
  target.style.height = "auto";
  closeCropDialog();
  positionImageControls();
  scheduleSave();
}

function closeCropDialog() {
  cropDialog.hidden = true;
  state.cropImage = null;
}

async function createEditor(content) {
  editorElement.innerHTML = sanitizeImportedHtml(content);
  return {
    getData: serializeEditorContent,
    setData: (html) => { editorElement.innerHTML = sanitizeImportedHtml(html); },
    focus: () => editorElement.focus()
  };
}

function serializeEditorContent() {
  const clone = editorElement.cloneNode(true);
  clone.querySelectorAll(".is-selected-image").forEach((image) => image.classList.remove("is-selected-image"));
  return clone.innerHTML;
}

function installFormattingToolbar() {
  document.execCommand("styleWithCSS", false, true);
  formatToolbar.addEventListener("mousedown", (event) => {
    if (!event.target.closest("input[type=color], select")) event.preventDefault();
    rememberSelection();
  });
  formatToolbar.addEventListener("click", handleToolbarClick);
  formatToolbar.addEventListener("change", handleToolbarChange);
  editorElement.addEventListener("keyup", rememberSelection);
  editorElement.addEventListener("mouseup", rememberSelection);
  document.addEventListener("selectionchange", updateToolbarState);
}

function handleToolbarClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  restoreSelection();
  if (button.dataset.numberedStyle) {
    insertNumberedList(button.dataset.numberedStyle);
    closeNumberedMenu();
  } else if (button.dataset.checklistIcon) {
    insertWordChecklist(button.dataset.checklistIcon, button.dataset.checklistCompletion || "strike");
    closeChecklistMenu();
  } else if (button.dataset.command) {
    document.execCommand(button.dataset.command, false, null);
  } else {
    runToolbarAction(button.dataset.action);
  }
  editorElement.focus();
  rememberSelection();
  scheduleSave();
  updateToolbarState();
}

function handleToolbarChange(event) {
  const select = event.target.closest("select[data-command]");
  if (select) {
    restoreSelection();
    document.execCommand(select.dataset.command, false, select.value);
    editorElement.focus();
    scheduleSave();
  }
}

async function runToolbarAction(action) {
  if (action === "numbered-menu") {
    const opening = numberedMenu.hidden;
    closeChecklistMenu();
    numberedMenu.hidden = !opening;
    numberedMenuButton.setAttribute("aria-expanded", String(opening));
    if (opening) {
      positionNumberedMenu();
      numberedMenu.querySelector("[data-numbered-style]")?.focus({ preventScroll: true });
    }
  } else if (action === "checklist-menu") {
    const opening = checklistMenu.hidden;
    closeNumberedMenu();
    checklistMenu.hidden = !opening;
    checklistMenuButton.setAttribute("aria-expanded", String(opening));
    if (opening) {
      positionChecklistMenu();
      checklistMenu.querySelector("[data-checklist-icon]")?.focus({ preventScroll: true });
    }
  } else if (action === "link") {
    const url = await NotepadDialogs.prompt("Enter the destination for this link.", "https://", { title: "Insert link", inputLabel: "Link URL", acceptLabel: "Insert" });
    if (url?.trim()) {
      restoreSelection();
      document.execCommand("createLink", false, url.trim());
    }
  } else if (action === "table") {
    insertHtmlAtSelection(makeTableHtml(3, 3));
  } else if (action === "image") {
    chooseInlineImage();
  } else if (action === "rule") {
    document.execCommand("insertHorizontalRule", false, null);
  } else if (action === "page-break") {
    insertHtmlAtSelection('<span class="page-break" contenteditable="false" aria-label="Page break"></span><p><br></p>');
  } else if (action === "clear") {
    document.execCommand("removeFormat", false, null);
    document.execCommand("unlink", false, null);
  }
}

function closeNumberedMenu() {
  numberedMenu.hidden = true;
  numberedMenuButton.setAttribute("aria-expanded", "false");
}

function positionNumberedMenu() {
  positionToolbarPopup(numberedMenu, numberedMenuButton, 286, 210);
}

function closeChecklistMenu() {
  checklistMenu.hidden = true;
  checklistMenuButton.setAttribute("aria-expanded", "false");
}

function positionChecklistMenu() {
  positionToolbarPopup(checklistMenu, checklistMenuButton, 292, 260);
}

function positionToolbarPopup(menu, button, fallbackWidth, fallbackHeight) {
  if (menu.hidden) return;
  const buttonRect = button.getBoundingClientRect();
  const menuWidth = menu.offsetWidth || fallbackWidth;
  const menuHeight = menu.offsetHeight || fallbackHeight;
  const gap = 7;
  const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, buttonRect.left));
  const below = buttonRect.bottom + gap;
  const top = below + menuHeight <= window.innerHeight - 8
    ? below
    : Math.max(8, buttonRect.top - menuHeight - gap);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function insertNumberedList(style) {
  const supportedStyles = new Set(["decimal", "decimal-leading-zero", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]);
  const safeStyle = supportedStyles.has(style) ? style : "decimal";
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const selectedLists = range
    ? Array.from(editorElement.querySelectorAll("ol")).filter((list) => {
      try { return range.intersectsNode(list); } catch { return false; }
    })
    : [];
  const anchorNode = selection?.anchorNode;
  const anchorElement = anchorNode?.nodeType === Node.ELEMENT_NODE ? anchorNode : anchorNode?.parentElement;
  const currentList = anchorElement?.closest("ol");
  if (currentList && editorElement.contains(currentList) && !selectedLists.includes(currentList)) selectedLists.push(currentList);
  if (selectedLists.length) {
    selectedLists.forEach((list) => {
      list.style.listStyleType = safeStyle;
      list.dataset.numberedStyle = safeStyle;
    });
    scheduleSave();
    rememberSelection();
    return;
  }
  const selectedText = selection?.rangeCount ? selection.toString().trim() : "";
  const items = selectedText
    ? selectedText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    : ["List item"];
  const marker = `numbered-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const itemHtml = items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  insertHtmlAtSelection(`<ol style="list-style-type:${safeStyle}" data-numbered-style="${safeStyle}" data-new-numbered="${marker}">${itemHtml}</ol><p><br></p>`);
  const list = editorElement.querySelector(`[data-new-numbered="${marker}"]`);
  list?.removeAttribute("data-new-numbered");
  const firstItem = list?.querySelector("li");
  if (firstItem) {
    const itemRange = document.createRange();
    itemRange.selectNodeContents(firstItem);
    if (selectedText) itemRange.collapse(false);
    selection?.removeAllRanges();
    selection?.addRange(itemRange);
    rememberSelection();
  }
}

function insertWordChecklist(icon, completion) {
  const supportedIcons = new Set(["check", "square", "circle", "diamond", "star", "arrow"]);
  const safeIcon = supportedIcons.has(icon) ? icon : "check";
  const className = completion === "plain" ? "word-checklist" : "word-checklist word-checklist--strike";
  const selection = window.getSelection();
  const selectedText = selection?.rangeCount ? selection.toString().trim() : "";
  const items = selectedText
    ? selectedText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    : ["Checklist item"];
  const marker = `checklist-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const itemHtml = items.map((item) => `<li><label><input type="checkbox" contenteditable="false"><span>${escapeHtml(item)}</span></label></li>`).join("");
  insertHtmlAtSelection(`<ul class="${className}" data-checklist-icon="${safeIcon}" data-new-checklist="${marker}">${itemHtml}</ul><p><br></p>`);
  const checklist = editorElement.querySelector(`[data-new-checklist="${marker}"]`);
  checklist?.removeAttribute("data-new-checklist");
  const firstText = checklist?.querySelector("li span");
  if (firstText) {
    const range = document.createRange();
    range.selectNodeContents(firstText);
    if (selectedText) range.collapse(false);
    selection?.removeAllRanges();
    selection?.addRange(range);
    rememberSelection();
  }
}

function handleChecklistKeydown(event) {
  const anchor = window.getSelection()?.anchorNode;
  const anchorElement = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
  const item = anchorElement?.closest(".word-checklist li");
  if (!item || event.shiftKey || event.key !== "Enter") return;
  event.preventDefault();
  const checklist = item.closest(".word-checklist");
  const text = item.querySelector("span")?.textContent.trim() || "";

  if (!text) {
    const paragraph = document.createElement("p");
    paragraph.append(document.createElement("br"));
    checklist.after(paragraph);
    item.remove();
    if (!checklist.children.length) checklist.remove();
    placeCaretAtStart(paragraph);
  } else {
    const nextItem = document.createElement("li");
    nextItem.innerHTML = '<label><input type="checkbox" contenteditable="false"><span><br></span></label>';
    item.after(nextItem);
    placeCaretAtStart(nextItem.querySelector("span"));
  }
  rememberSelection();
  scheduleSave();
}

function placeCaretAtStart(element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  editorElement.focus();
}

function makeTableHtml(rows, columns) {
  let html = "<table><tbody>";
  for (let row = 0; row < rows; row += 1) {
    html += "<tr>";
    for (let column = 0; column < columns; column += 1) html += "<td><br></td>";
    html += "</tr>";
  }
  return `${html}</tbody></table><p><br></p>`;
}

function chooseInlineImage() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/gif,image/webp";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      restoreSelection();
      insertHtmlAtSelection(`<img src="${reader.result}" alt="${escapeHtml(file.name)}"><p><br></p>`);
      scheduleSave();
    });
    reader.readAsDataURL(file);
  });
  input.click();
}

function insertHtmlAtSelection(html) {
  restoreSelection();
  document.execCommand("insertHTML", false, html);
}

function rememberSelection() {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (editorElement.contains(range.commonAncestorContainer)) state.savedRange = range.cloneRange();
}

function restoreSelection() {
  if (!state.savedRange) return editorElement.focus();
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(state.savedRange);
}

function updateToolbarState() {
  if (!document.activeElement || (!editorElement.contains(document.activeElement) && document.activeElement !== editorElement)) return;
  for (const command of ["bold", "italic", "underline", "strikeThrough", "justifyLeft", "justifyCenter", "justifyRight", "justifyFull", "insertOrderedList", "insertUnorderedList"]) {
    formatToolbar.querySelector(`[data-command="${command}"]`)?.classList.toggle("is-active", document.queryCommandState(command));
  }
}

fontSizeSelect?.addEventListener("change", () => {
  restoreSelection();
  document.execCommand("fontSize", false, "7");
  editorElement.querySelectorAll('font[size="7"]').forEach((node) => {
    node.removeAttribute("size");
    node.style.fontSize = `${fontSizeSelect.value}pt`;
  });
  scheduleSave();
});

textColor?.addEventListener("input", () => {
  restoreSelection();
  document.execCommand("foreColor", false, textColor.value);
  scheduleSave();
});

highlightColor?.addEventListener("input", () => {
  restoreSelection();
  document.execCommand("hiliteColor", false, highlightColor.value);
  scheduleSave();
});

async function importSelectedFile() {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension !== "doc" && extension !== "docx") {
    return showNotice("Choose a .doc or .docx file.", true);
  }

  setBusy(true, `Opening ${file.name}…`);
  try {
    let html;
    if (extension === "docx") {
      if (!window.docshift?.toHtml) throw new Error("docx-importer-unavailable");
      html = await window.docshift.toHtml(file);
    } else {
      if (typeof window.docToText?.html !== "function") throw new Error("doc-importer-unavailable");
      html = window.docToText.html(await file.arrayBuffer());
      if (!html) throw new Error("unsupported-doc");
      html = typeof html === "string" ? html : html.body;
    }

    state.sourceFormat = extension;
    state.sourceName = file.name;
    titleInput.value = file.name.replace(/\.(docx?|DOCX?)$/, "") || "Untitled document";
    const importedHtml = sanitizeImportedHtml(html || "");
    state.editor.setData(importedHtml);
    const activeTab = activeDocumentTab();
    activeTab.content = importedHtml;
    if (state.documentTabs.length === 1 && /^Tab 1$/i.test(activeTab.title)) activeTab.title = titleInput.value;
    renderDocumentTabs();
    await saveNow();
    showNotice(`${file.name} opened locally. Complex page layout may be simplified during editing.`);
  } catch (error) {
    console.error(error);
    showNotice(extension === "doc"
      ? "This legacy .doc file is encrypted, damaged, or uses an unsupported pre-Word-97 format."
      : "This .docx file could not be converted for editing.", true);
  } finally {
    setBusy(false);
  }
}

function sanitizeImportedHtml(html) {
  const parsed = new DOMParser().parseFromString(String(html), "text/html");
  parsed.querySelectorAll("script, style, iframe, object, embed, form, button, meta, link").forEach((node) => node.remove());
  parsed.querySelectorAll("input").forEach((input) => {
    if (input.type !== "checkbox" || !input.closest(".word-checklist")) input.remove();
    else {
      const checked = input.checked || input.hasAttribute("checked");
      [...input.attributes].forEach((attribute) => input.removeAttribute(attribute.name));
      input.type = "checkbox";
      if (checked) input.setAttribute("checked", "");
      input.setAttribute("contenteditable", "false");
    }
  });
  parsed.querySelectorAll("*").forEach((node) => {
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim().toLowerCase();
      if (name.startsWith("on") || ((name === "href" || name === "src") && value.startsWith("javascript:"))) {
        node.removeAttribute(attribute.name);
      }
    }
  });
  return parsed.body.innerHTML;
}

function scheduleSave() {
  saveState.textContent = "Saving…";
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveNow, 500);
}

async function saveNow() {
  clearTimeout(state.saveTimer);
  if (!state.editor || !state.record) return;
  captureActiveTabContent();
  const notes = await getNotes();
  const index = notes.findIndex((note) => note.id === state.id);
  if (index < 0) return;
  notes[index] = {
    ...notes[index],
    type: "word",
    title: titleInput.value.trim() || "Untitled document",
    content: activeDocumentTab().content,
    documentTabs: state.documentTabs.map((tab) => ({ ...tab })),
    activeDocumentTabId: state.activeDocumentTabId,
    tabsPanelOpen: state.tabsPanelOpen,
    tabsPanelSide: state.tabsPanelSide,
    sourceFormat: state.sourceFormat,
    sourceName: state.sourceName,
    viewZoom: state.zoom,
    updatedAt: Date.now()
  };
  state.record = notes[index];
  await chrome.storage.local.set({ [STORAGE_KEY]: notes });
  saveState.textContent = "Saved locally";
}

function changeZoom() {
  state.zoom = Number(zoomSelect.value) || 1;
  applyZoom();
  scheduleSave();
}

function applyZoom() {
  document.documentElement.style.setProperty("--word-zoom", String(state.zoom));
}

function toggleExportMenu() {
  exportMenu.hidden = !exportMenu.hidden;
  exportButton.setAttribute("aria-expanded", String(!exportMenu.hidden));
}

function closeExportMenuFromOutside(event) {
  if (!event.target.closest(".word__export")) closeExportMenu();
}

function closeExportMenu() {
  exportMenu.hidden = true;
  exportButton.setAttribute("aria-expanded", "false");
}

async function exportSelectedFormat(event) {
  const format = event.target.closest("[data-format]")?.dataset.format;
  if (!format) return;
  closeExportMenu();
  try {
    await saveNow();
    const scope = await NotepadDialogs.choose("Should this export include every document tab or only the tab currently open?", {
      title: "Choose tabs to export",
      acceptLabel: "All tabs",
      alternateLabel: "Current tab",
      cancelLabel: "Cancel"
    });
    if (!scope) return;
    setBusy(true, `Preparing .${format}…`);
    captureActiveTabContent();
    const html = buildExportHtml(scope === "accept");
    const name = safeFilename(titleInput.value || "Untitled document");
    if (format === "docx") {
      if (!window.docshift?.toDocx) throw new Error("docx-exporter-unavailable");
      downloadBlob(await window.docshift.toDocx(html), `${name}.docx`);
    } else if (format === "doc") {
      if (typeof window.textToDoc !== "function") throw new Error("doc-exporter-unavailable");
      downloadBlob(new Blob([window.textToDoc(htmlToLegacyModel(html))], { type: "application/msword" }), `${name}.doc`);
    } else if (format === "html") {
      const documentHtml = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(titleInput.value)}</title></head><body>${html}</body></html>`;
      downloadBlob(new Blob([documentHtml], { type: "text/html;charset=utf-8" }), `${name}.html`);
    } else if (format === "pdf") {
      await openPdfPrintDialog(html, titleInput.value || "Untitled document");
      showNotice("PDF export is ready. Choose “Save as PDF” in the print dialog.");
      return;
    }
    showNotice(`Exported ${name}.${format}`);
  } catch (error) {
    console.error(error);
    showNotice(`Could not export this document as .${format}.`, true);
  } finally {
    setBusy(false);
  }
}

function buildExportHtml(includeAllTabs) {
  if (!includeAllTabs) return activeDocumentTab().content;
  return state.documentTabs.map((tab, index) => `
    <section class="exported-tab${index ? " exported-tab--break" : ""}">
      <h1 class="exported-tab__title">${escapeHtml(tab.title)}</h1>
      ${tab.content || "<p></p>"}
    </section>
  `).join("");
}

async function openPdfPrintDialog(html, title) {
  const frame = document.createElement("iframe");
  frame.className = "pdf-print-frame";
  frame.setAttribute("aria-hidden", "true");
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    @page { size: A4; margin: 18mm; }
    * { box-sizing: border-box; }
    body { color: #111; font-family: Calibri, Arial, sans-serif; font-size: 11pt; line-height: 1.5; margin: 0; }
    h1, h2, h3, h4, h5, h6 { break-after: avoid; line-height: 1.2; }
    .exported-tab--break { break-before: page; }
    .exported-tab__title { border-bottom: 1px solid #ccd3d9; font-size: 20pt; margin: 0 0 18pt; padding-bottom: 8pt; }
    img { height: auto; max-width: 100%; }
    table { border-collapse: collapse; max-width: 100%; width: 100%; }
    th, td { border: 1px solid #777; padding: 5pt; vertical-align: top; }
    .page-break { break-after: page; display: block; }
    .word-checklist { list-style: none; padding-left: 0; }
    .word-checklist label { align-items: flex-start; display: flex; gap: 6pt; }
    .word-checklist input { margin-top: 3pt; }
    .word-checklist--strike input:checked + span { color: #666; text-decoration: line-through; }
  </style></head><body>${html}</body></html>`;
  document.body.append(frame);
  await loaded;
  const printDocument = frame.contentDocument;
  await Promise.all(Array.from(printDocument.images).map((image) => image.complete
    ? Promise.resolve()
    : new Promise((resolve) => { image.addEventListener("load", resolve, { once: true }); image.addEventListener("error", resolve, { once: true }); })));
  frame.contentWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
  frame.contentWindow.focus();
  frame.contentWindow.print();
  window.setTimeout(() => frame.remove(), 120000);
}

function htmlToLegacyModel(html) {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const output = [];
  const blocks = parsed.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, table");
  for (const block of blocks) {
    if (block.closest("table") && block.tagName !== "TABLE") continue;
    if (block.tagName === "TABLE") {
      for (const row of block.rows) {
        for (const cell of row.cells) output.push({ kind: "cell", runs: inlineRuns(cell) });
        output.push({ kind: "rowEnd", runs: [] });
      }
      continue;
    }
    const list = block.tagName === "LI" ? block.closest("ol") || block.closest("ul") : null;
    output.push({
      kind: "p",
      runs: inlineRuns(block),
      list: list ? { kind: list.tagName === "OL" ? "number" : "bullet", ilvl: nestedListDepth(block) } : null,
      align: paragraphAlignment(block)
    });
  }
  return output.length ? output : [{ kind: "p", runs: [{ text: parsed.body.textContent || "" }] }];
}

function inlineRuns(root) {
  const runs = [];
  const visit = (node, style) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) runs.push({ text: node.nodeValue, ...style });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName;
    const next = {
      ...style,
      b: style.b || tag === "STRONG" || tag === "B",
      i: style.i || tag === "EM" || tag === "I",
      u: style.u || tag === "U",
      strike: style.strike || tag === "S" || tag === "STRIKE" || tag === "DEL",
      ...inlineStyle(node)
    };
    if (tag === "BR") runs.push({ text: "\n", ...next });
    else [...node.childNodes].forEach((child) => visit(child, next));
  };
  [...root.childNodes].forEach((node) => visit(node, {}));
  return runs;
}

function inlineStyle(node) {
  const style = node.style;
  const run = {};
  if (node.tagName === "A" && node.href) run.url = node.href;
  if (style?.fontFamily) run.font = style.fontFamily.split(",")[0].replace(/["']/g, "").trim();
  if (style?.fontSize) run.size = cssSizeToPoints(style.fontSize);
  if (/^(H1|H2|H3|H4|H5|H6)$/.test(node.tagName)) {
    run.b = true;
    run.size = ({ H1: 24, H2: 20, H3: 16, H4: 14, H5: 12, H6: 11 })[node.tagName];
  }
  const color = cssColorToColorRef(style?.color);
  const highlight = cssColorToColorRef(style?.backgroundColor);
  if (color != null) run.color = color;
  if (highlight != null) run.highlight = highlight;
  return run;
}

function paragraphAlignment(element) {
  const value = element.style?.textAlign || "";
  return ({ center: 1, right: 2, justify: 3 })[value] || 0;
}

function cssSizeToPoints(value) {
  const number = parseFloat(value);
  if (!Number.isFinite(number)) return null;
  if (value.endsWith("px")) return Math.round(number * 0.75 * 2) / 2;
  return number;
}

function cssColorToColorRef(value) {
  if (!value || value === "transparent") return null;
  let red; let green; let blue;
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1].length === 3 ? [...hex[1]].map((part) => part + part).join("") : hex[1];
    red = parseInt(raw.slice(0, 2), 16); green = parseInt(raw.slice(2, 4), 16); blue = parseInt(raw.slice(4, 6), 16);
  } else {
    const rgb = value.match(/rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/i);
    if (!rgb) return null;
    red = Number(rgb[1]); green = Number(rgb[2]); blue = Number(rgb[3]);
  }
  return red | (green << 8) | (blue << 16);
}

function nestedListDepth(item) {
  let depth = 0;
  let parent = item.parentElement;
  while (parent) {
    if (parent.tagName === "UL" || parent.tagName === "OL") depth += 1;
    parent = parent.parentElement;
  }
  return Math.max(0, depth - 1);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function setBusy(busy, message) {
  openButton.disabled = busy;
  exportButton.disabled = busy;
  if (busy) saveState.textContent = message;
  else if (saveState.textContent !== "Saving…") saveState.textContent = "Saved locally";
}

function showNotice(message, error = false) {
  notice.textContent = message;
  notice.hidden = false;
  notice.style.background = error ? "#fff0f0" : "#fff8dc";
  notice.style.color = error ? "#8b2525" : "#63531f";
}

async function getNotes() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  return Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
}

async function getRecord() {
  return (await getNotes()).find((note) => note.id === state.id) || null;
}

function safeFilename(value) {
  return String(value || "Untitled document").replace(/[\\/:*?"<>|]+/g, "-").trim() || "Untitled document";
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
