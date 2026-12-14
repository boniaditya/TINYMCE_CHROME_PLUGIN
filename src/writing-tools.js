(() => {
  const editor = document.querySelector("textarea.note__plain");
  if (!editor) return;
  const tools = document.createElement("section");
  tools.className = "writing-tools";
  tools.hidden = true;
  tools.innerHTML = `
    <output></output>
    <button type="button" data-tool="privacy" aria-pressed="false">Hide text</button>
    <button type="button" data-tool="focus" aria-pressed="false">Focus mode</button>
    <details><summary>Emoji</summary><div data-keys="emoji"></div></details>
    <details><summary>Symbols</summary><div data-keys="symbols"></div></details>
    <details><summary>Keyboard</summary><div data-keys="keyboard"></div></details>`;
  editor.before(tools);
  let privateView = false;
  let focusMode = false;
  const output = tools.querySelector("output");
  function updateCounts() {
    const value = editor.value;
    output.textContent = privateView ? "Text hidden on screen" :
      `${Array.from(value).length} characters · ${value.trim().split(/\s+/).filter(Boolean).length} words · ${value ? value.split("\n").length : 0} lines`;
  }
  function setPrivacy(enabled) {
    privateView = enabled;
    editor.classList.toggle("writing-private", enabled);
    editor.inert = enabled;
    const button = tools.querySelector('[data-tool="privacy"]');
    button.setAttribute("aria-pressed", String(enabled));
    button.textContent = enabled ? "Show text" : "Hide text";
    updateCounts();
  }
  for (const [name, keys] of Object.entries({
    emoji: ["😀", "❤️", "👍", "🎉", "📌", "💡", "✅", "🍒"],
    symbols: ["→", "•", "★", "✓", "©", "°", "±", "∞", "₹", "€", "—"],
    keyboard: [..."1234567890qwertyuiopasdfghjklzxcvbnm", " ", "\n"]
  })) {
    const panel = tools.querySelector(`[data-keys="${name}"]`);
    for (const key of keys) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = key === " " ? "Space" : key === "\n" ? "Enter" : key;
      button.addEventListener("click", () => {
        if (privateView) return;
        editor.setRangeText(key, editor.selectionStart, editor.selectionEnd, "end");
        editor.dispatchEvent(new Event("input", { bubbles: true }));
        editor.focus();
      });
      panel.append(button);
    }
  }
  tools.querySelector('[data-tool="privacy"]').addEventListener("click", () => setPrivacy(!privateView));
  function setFocus(enabled) {
    focusMode = enabled;
    document.body.classList.toggle("writing-focus", enabled);
    const button = tools.querySelector('[data-tool="focus"]');
    button.setAttribute("aria-pressed", String(enabled));
    button.textContent = enabled ? "Exit focus mode" : "Focus mode";
  }
  tools.querySelector('[data-tool="focus"]').addEventListener("click", () => setFocus(!focusMode));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && focusMode) setFocus(false);
  });
  editor.addEventListener("input", updateCounts);
  function refresh() {
    tools.hidden = editor.hidden;
    updateCounts();
  }
  new MutationObserver(refresh).observe(editor, { attributes: true, attributeFilter: ["hidden"] });
  refresh();
})();
