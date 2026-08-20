export const EVENT_KINDS = new Set([
  "session.started",
  "session.ended",
  "window.changed",
  "mouse.click",
  "mouse.context_menu",
  "mouse.drag",
  "keyboard.text_input",
  "keyboard.submit",
  "keyboard.shortcut",
  "terminal.value_changed",
  "selection.changed",
  "debug.error",
]);

export function validateEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    throw new TypeError("Event must be an object.");
  }
  if (!EVENT_KINDS.has(event.kind)) {
    throw new TypeError(`Unsupported event kind: ${event.kind}`);
  }
  for (const field of [
    "app",
    "window",
    "mouse",
    "keyboard",
    "selection",
    "ax",
    "diagnostic",
  ]) {
    if (
      event[field] !== undefined &&
      (event[field] === null ||
        typeof event[field] !== "object" ||
        Array.isArray(event[field]))
    ) {
      throw new TypeError(`${field} must be an object when present.`);
    }
  }
}

export function compactEvent(event) {
  return Object.fromEntries(
    Object.entries(event).filter(([, value]) => value !== undefined),
  );
}
