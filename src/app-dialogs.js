(() => {
  if (window.NotepadDialogs) return;

  let activeResolve = null;
  let lastFocused = null;

  function ensureDialog() {
    let host = document.querySelector("#notepad-library-dialog-host");
    if (host) return { host, root: host.shadowRoot };
    host = document.createElement("div");
    host.id = "notepad-library-dialog-host";
    host.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:none;";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        *{box-sizing:border-box} .overlay{align-items:center;background:rgb(18 25 31 / 44%);display:flex;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;inset:0;justify-content:center;padding:24px;position:fixed}
        .card{background:#fff;border:1px solid #c9d1d8;border-radius:16px;box-shadow:0 28px 90px rgb(13 23 31 / 34%);color:#17212a;display:grid;gap:16px;max-width:560px;padding:28px;width:100%}
        h2{font-size:22px;line-height:1.25;margin:0} p{font-size:15px;line-height:1.5;margin:0;white-space:pre-wrap} label{color:#4b5963;font-size:12px;font-weight:800}
        input{background:#f7f9fa;border:1px solid #c8d1d8;border-radius:9px;color:#17212a;font:inherit;height:44px;outline:0;padding:0 12px;width:100%} input:focus{border-color:#0d9276;box-shadow:0 0 0 3px rgb(13 146 118 / 15%)}
        .actions{display:flex;gap:10px;justify-content:flex-end;margin-top:3px} button{background:#edf1f3;border:0;border-radius:8px;color:#20292f;cursor:pointer;font:inherit;font-weight:800;min-height:42px;min-width:104px;padding:0 18px} button:hover,button:focus{filter:brightness(.96);outline:2px solid rgb(13 146 118 / 24%);outline-offset:1px}.primary{background:#0d9276;color:#fff}.danger{background:#a83232;color:#fff}
      </style>
      <div class="overlay" role="presentation">
        <form class="card" role="dialog" aria-modal="true" aria-labelledby="title" aria-describedby="message">
          <h2 id="title"></h2><p id="message"></p><label id="inputLabel" for="input" hidden>Value</label><input id="input" hidden>
          <div class="actions"><button id="cancel" type="button">Cancel</button><button id="alternate" type="button" hidden>Other</button><button id="accept" class="primary" type="submit">Continue</button></div>
        </form>
      </div>`;
    document.documentElement.append(host);
    root.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); finish(true); });
    root.querySelector("#cancel").addEventListener("click", () => finish(false));
    root.querySelector("#alternate").addEventListener("click", () => finish("alternate"));
    root.querySelector(".overlay").addEventListener("click", (event) => { if (event.target.classList.contains("overlay")) finish(false); });
    root.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); finish(false); } });
    return { host, root };
  }

  function finish(accepted) {
    const { host, root } = ensureDialog();
    if (!activeResolve) return;
    const resolve = activeResolve;
    activeResolve = null;
    const input = root.querySelector("#input");
    host.style.display = "none";
    resolve({ accepted, value: input.value });
    lastFocused?.focus?.();
  }

  function open(options) {
    if (activeResolve) finish(false);
    const { host, root } = ensureDialog();
    lastFocused = document.activeElement;
    root.querySelector("#title").textContent = options.title || "Confirm action";
    root.querySelector("#message").textContent = options.message || "";
    const input = root.querySelector("#input");
    const inputLabel = root.querySelector("#inputLabel");
    input.hidden = !options.input;
    inputLabel.hidden = !options.input;
    inputLabel.textContent = options.inputLabel || "Value";
    input.value = options.value || "";
    input.maxLength = options.maxLength || 500;
    const cancel = root.querySelector("#cancel");
    const alternate = root.querySelector("#alternate");
    const accept = root.querySelector("#accept");
    cancel.textContent = options.cancelLabel || "Cancel";
    alternate.hidden = !options.alternateLabel;
    alternate.textContent = options.alternateLabel || "Other";
    accept.textContent = options.acceptLabel || "Continue";
    accept.className = options.danger ? "danger" : "primary";
    host.style.display = "block";
    return new Promise((resolve) => {
      activeResolve = resolve;
      requestAnimationFrame(() => {
        const target = options.input ? input : accept;
        target.focus();
        if (options.input) input.select();
      });
    });
  }

  window.NotepadDialogs = {
    async confirm(message, options = {}) {
      const result = await open({ message, title: options.title || "Confirm action", acceptLabel: options.acceptLabel || "Yes", cancelLabel: options.cancelLabel || "No", danger: options.danger });
      return result.accepted;
    },
    async prompt(message, value = "", options = {}) {
      const result = await open({ message, value, input: true, title: options.title || message, inputLabel: options.inputLabel || "Value", acceptLabel: options.acceptLabel || "Save", cancelLabel: options.cancelLabel || "Cancel", maxLength: options.maxLength });
      return result.accepted ? result.value : null;
    },
    async choose(message, options = {}) {
      const result = await open({ message, title: options.title || "Choose an option", acceptLabel: options.acceptLabel || "Continue", alternateLabel: options.alternateLabel || "Other", cancelLabel: options.cancelLabel || "Cancel" });
      if (result.accepted === true) return "accept";
      if (result.accepted === "alternate") return "alternate";
      return null;
    }
  };
})();
