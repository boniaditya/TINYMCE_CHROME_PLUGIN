const SETTINGS_KEY = "notepadSettings";
const DEFAULTS = { defaultEditor: "", wordDefaultZoom: 1, confirmDelete: true, showLinkHistory: true };
const controls = {
  defaultEditor: document.querySelector("#defaultEditor"),
  wordDefaultZoom: document.querySelector("#wordDefaultZoom"),
  confirmDelete: document.querySelector("#confirmDelete"),
  showLinkHistory: document.querySelector("#showLinkHistory")
};
const saveStatus = document.querySelector("#saveStatus");
const backupStatus = document.querySelector("#backupStatus");
const exportButton = document.querySelector("#exportBackupButton");
const restoreButton = document.querySelector("#restoreBackupButton");
const restoreInput = document.querySelector("#restoreBackupInput");
const driveKey = "notepadDriveBackup";
const driveButtons = {
  connect: document.querySelector("#driveConnect"),
  backup: document.querySelector("#driveBackupNow"),
  disconnect: document.querySelector("#driveDisconnect")
};
const driveStatus = document.querySelector("#driveStatus");
let driveBusy = false;

init();

async function init() {
  document.querySelector("#versionLabel").textContent = `v${chrome.runtime.getManifest().version}`;
  document.querySelector("#closeButton").addEventListener("click", () => window.close());
  document.querySelector("#resetButton").addEventListener("click", resetSettings);
  exportButton.addEventListener("click", exportFullBackup);
  restoreButton.addEventListener("click", () => restoreInput.click());
  restoreInput.addEventListener("change", restoreFullBackup);
  initTabs();
  for (const [action, button] of Object.entries(driveButtons)) {
    button.addEventListener("click", () => changeDriveBackup(action));
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[driveKey] && !driveBusy) renderDriveBackup();
  });
  await renderDriveBackup();
  Object.values(controls).forEach((control) => control.addEventListener("change", saveSettings));
  await loadSettings();
}

async function renderDriveBackup(error) {
  const { [driveKey]: settings } = await chrome.storage.local.get(driveKey);
  const configured = Boolean(chrome.runtime.getManifest().oauth2?.client_id);
  driveButtons.connect.disabled = driveBusy || !configured;
  driveButtons.backup.disabled = driveBusy || !settings?.enabled || !configured;
  driveButtons.disconnect.disabled = driveBusy || !settings?.enabled;
  driveButtons.connect.textContent = settings?.enabled ? "Reconnect Google Drive" : "Connect Google Drive";
  driveStatus.textContent = error || (!configured
    ? "Setup required. Register an OAuth client for this extension using the README instructions."
    : settings?.enabled
      ? `Automatic backup enabled. Last successful backup: ${new Date(settings.lastSuccess).toLocaleString()}.${settings.error ? " " + settings.error : ""}`
      : "Google Drive is disconnected.");
}

async function changeDriveBackup(action) {
  if (driveBusy) return;
  driveBusy = true;
  Object.values(driveButtons).forEach((button) => { button.disabled = true; });
  driveStatus.textContent = action === "disconnect" ? "Disconnecting…" : "Preparing Google Drive backup…";
  let error;
  try {
    const response = await chrome.runtime.sendMessage({ driveBackup: action });
    if (!response?.ok) error = response?.error || "Google Drive backup did not complete.";
  } catch {
    error = "Could not reach the backup service. Try reloading the extension.";
  } finally {
    driveBusy = false;
    await renderDriveBackup(error);
  }
}

function initTabs() {
  const tabs = [...document.querySelectorAll("[data-settings-tab]")];
  const selectTab = (selected) => {
    tabs.forEach((tab) => {
      const active = tab === selected;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      const panel = document.querySelector(`#${tab.dataset.settingsTab}`);
      panel.hidden = !active;
      panel.classList.toggle("is-active", active);
    });
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      let nextIndex = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[nextIndex].focus();
      selectTab(tabs[nextIndex]);
    });
  });
}

async function loadSettings() {
  const data = await chrome.storage.local.get(SETTINGS_KEY);
  const settings = { ...DEFAULTS, ...(data[SETTINGS_KEY] || {}) };
  controls.defaultEditor.value = settings.defaultEditor;
  controls.wordDefaultZoom.value = String(settings.wordDefaultZoom);
  controls.confirmDelete.checked = settings.confirmDelete;
  controls.showLinkHistory.checked = settings.showLinkHistory;
}

async function saveSettings() {
  await chrome.storage.local.set({ [SETTINGS_KEY]: {
    defaultEditor: controls.defaultEditor.value,
    wordDefaultZoom: Number(controls.wordDefaultZoom.value),
    confirmDelete: controls.confirmDelete.checked,
    showLinkHistory: controls.showLinkHistory.checked
  } });
  saveStatus.textContent = "Saved.";
  setTimeout(() => { saveStatus.textContent = "Settings are saved automatically."; }, 1400);
}

async function resetSettings() {
  if (!await NotepadDialogs.confirm("Reset preferences to their defaults? Your notes will not be changed.", { title: "Reset preferences", acceptLabel: "Reset", danger: true })) return;
  await chrome.storage.local.set({ [SETTINGS_KEY]: { ...DEFAULTS } });
  await loadSettings();
  saveStatus.textContent = "Settings reset.";
}

async function exportFullBackup() {
  setBusy(true); showBackup("Preparing backup…");
  try {
    const data = await chrome.storage.local.get(null);
    const serialized = JSON.stringify(data);
    const backup = {
      format: "notepad-library-backup", schemaVersion: 1,
      extensionVersion: chrome.runtime.getManifest().version,
      exportedAt: new Date().toISOString(), checksum: await sha256(serialized), data
    };
    download(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }), `notepad-library-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showBackup(`Backup saved with ${Array.isArray(data.notepadHistory) ? data.notepadHistory.length : 0} notes.`);
  } catch (error) { console.error(error); showBackup("The backup could not be created.", true); }
  finally { setBusy(false); }
}

async function restoreFullBackup() {
  const file = restoreInput.files?.[0]; restoreInput.value = "";
  if (!file) return;
  if (file.size > 100 * 1024 * 1024) return showBackup("This backup exceeds the 100 MB limit.", true);
  setBusy(true); showBackup("Checking backup…");
  try {
    const backup = JSON.parse(await file.text());
    if (backup?.format !== "notepad-library-backup" || backup.schemaVersion !== 1 || !backup.data || Array.isArray(backup.data)) throw new Error("invalid");
    if (backup.checksum && await sha256(JSON.stringify(backup.data)) !== backup.checksum) throw new Error("checksum");
    const notes = Array.isArray(backup.data.notepadHistory) ? backup.data.notepadHistory.length : 0;
    if (!await NotepadDialogs.confirm(`Restore ${notes} notes? This replaces all data currently stored in Notepad Library.`, { title: "Restore backup", acceptLabel: "Restore", danger: true })) return showBackup("Restore cancelled.");
    const safeData = Object.fromEntries(Object.entries(backup.data).filter(([key]) => !["__proto__", "prototype", "constructor"].includes(key)));
    await chrome.storage.local.clear();
    if (Object.keys(safeData).length) await chrome.storage.local.set(safeData);
    await loadSettings(); showBackup(`Restore complete: ${notes} notes recovered.`);
  } catch (error) { console.error(error); showBackup(error.message === "checksum" ? "The backup is damaged or was modified." : "This is not a valid Notepad Library backup.", true); }
  finally { setBusy(false); }
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function download(blob, filename) { const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500); }
function setBusy(value) { exportButton.disabled = value; restoreButton.disabled = value; }
function showBackup(message, error = false) { backupStatus.hidden = false; backupStatus.textContent = message; backupStatus.classList.toggle("error", error); }
