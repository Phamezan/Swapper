const TEXT_INPUT_TYPES = new Set([
  "",
  "text",
  "search",
  "url",
  "email",
  "password",
  "tel",
  "number",
]);

/** Returns true for elements where the native cut/copy/paste menu is useful. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const element =
    target && typeof target === "object" && "nodeType" in target
      ? (target as Node).nodeType === 3
        ? (target as Node).parentElement
        : (target as Element)
      : null;
  if (!element || typeof element.tagName !== "string") return false;
  const tag = element.tagName.toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = (element.getAttribute("type") ?? "").toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  return (element as HTMLElement).isContentEditable === true;
}

/** Suppresses the default WebView2 browser context menu outside editable text fields. */
export function disableDefaultContextMenu(): void {
  if (typeof document === "undefined") return;
  document.addEventListener("contextmenu", (event) => {
    if (event.defaultPrevented || isEditableTarget(event.target)) return;
    event.preventDefault();
  });
}
