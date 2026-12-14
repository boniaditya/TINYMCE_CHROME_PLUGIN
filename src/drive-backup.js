(() => {
  const key = "notepadDriveBackup";
  const alarm = "notepad-drive-backup";
  const scope = "https://www.googleapis.com/auth/drive.file";
  const endpoint = "https://www.googleapis.com/upload/drive/v3/files";
  let pending;

  async function configureAlarm() {
    const { [key]: settings } = await chrome.storage.local.get(key);
    if (!settings?.enabled || !chrome.runtime.getManifest().oauth2?.client_id) {
      await chrome.alarms.clear(alarm);
    } else if (!await chrome.alarms.get(alarm)) {
      await chrome.alarms.create(alarm, { periodInMinutes: 1440 });
    }
  }

  async function token(interactive) {
    if (!chrome.runtime.getManifest().oauth2?.client_id) throw new Error("Google Drive sign-in needs an OAuth client configured for this extension.");
    try {
      const result = await chrome.identity.getAuthToken({ interactive, scopes: [scope] });
      if (result.token) return result.token;
    } catch {
      // Chrome controls the account chooser and consent screen.
    }
    throw new Error("Connect Google Drive again to authorize backups.");
  }

  async function upload(settings, accessToken) {
    const data = await chrome.storage.local.get(null);
    delete data[key];
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data)));
    const checksum = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const exportedAt = new Date().toISOString();
    const payload = JSON.stringify({
      format: "notepad-library-backup", schemaVersion: 1,
      extensionVersion: chrome.runtime.getManifest().version, exportedAt, checksum, data
    });
    const boundary = crypto.randomUUID();
    const metadata = JSON.stringify({ name: "Notepad Library automatic backup.json", mimeType: "application/json" });
    const request = (fileId) => fetch(fileId
      ? `${endpoint}/${encodeURIComponent(fileId)}?uploadType=media&fields=id`
      : `${endpoint}?uploadType=multipart&fields=id`, {
      method: fileId ? "PATCH" : "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": fileId ? "application/json" : `multipart/related; boundary=${boundary}`
      },
      body: fileId ? payload : new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n`, payload, `\r\n--${boundary}--\r\n`
      ]),
      signal: AbortSignal.timeout(25000)
    });
    let response = await request(settings.fileId);
    if (settings.fileId && response.status === 404) response = await request();
    if (response.status === 401) {
      await chrome.identity.removeCachedAuthToken({ token: accessToken });
      throw new Error("Google Drive authorization expired. Try again or reconnect.");
    }
    if (!response.ok) throw new Error(`Google Drive rejected the backup (HTTP ${response.status}).`);
    const { id } = await response.json();
    if (!id) throw new Error("Google Drive did not return a backup file ID.");
    return { enabled: true, fileId: id, lastSuccess: exportedAt };
  }

  async function run(action) {
    const { [key]: settings = {} } = await chrome.storage.local.get(key);
    if (action === "disconnect") {
      await chrome.storage.local.remove(key);
      await configureAlarm();
      await chrome.identity.clearAllCachedAuthTokens();
      return;
    }
    if (action !== "connect" && !settings.enabled) return;
    try {
      const result = await upload(settings, await token(action === "connect"));
      await chrome.storage.local.set({ [key]: result });
      await configureAlarm();
    } catch (error) {
      if (settings.enabled) await chrome.storage.local.set({ [key]: { ...settings, error: error.message } });
      throw error;
    }
  }

  function start(action) {
    if (pending) return Promise.reject(new Error("A Drive backup operation is already running."));
    pending = run(action).finally(() => { pending = null; });
    return pending;
  }

  chrome.runtime.onInstalled.addListener(configureAlarm);
  chrome.runtime.onStartup.addListener(configureAlarm);
  chrome.alarms.onAlarm.addListener((event) => {
    if (event.name === alarm && !pending) start("backup").catch(console.warn);
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.url !== chrome.runtime.getURL("src/settings.html") ||
        !["connect", "disconnect", "backup"].includes(message?.driveBackup)) return;
    start(message.driveBackup).then(() => respond({ ok: true }), (error) => respond({ error: error.message }));
    return true;
  });
})();
