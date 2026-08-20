const SENSITIVE_KEYS = new Set([
  "token",
  "secret",
  "password",
  "api-key",
  "apikey",
  "authorization",
]);

const REDACTIONS = [
  {
    pattern: /\b(?:\d[ -]*?){13,19}\b/gu,
    replacement: "[REDACTED_CREDIT_CARD]",
  },
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/gu,
    replacement: "[REDACTED_AWS_ACCESS_KEY]",
  },
  {
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]+\b/giu,
    replacement: "[REDACTED_BEARER_TOKEN]",
  },
  {
    pattern: /\b(?:sk|api)[-_][A-Za-z0-9_-]{16,}\b/giu,
    replacement: "[REDACTED_API_KEY]",
  },
];

export const DEFAULT_EXCLUDED_APPLICATIONS = new Set([
  "com.apple.WindowManager",
  "com.apple.controlcenter",
  "com.apple.notificationcenterui",
  "com.apple.LocalAuthentication.UIAgent",
]);

const PRIVATE_BROWSER_MARKERS = new Map([
  [
    "com.brave.Browser",
    [/\bincognito\b/iu, /\bprivate\b/iu, /\binkognito\b/iu],
  ],
  ["com.microsoft.edgemac", [/\bInPrivate\b/iu]],
  [
    "com.apple.Safari",
    [/\bprivate\b/iu, /\bprivat/iu, /\bprivado\b/iu, /\bprivato\b/iu],
  ],
  [
    "com.apple.SafariTechnologyPreview",
    [/\bprivate\b/iu, /\bprivat/iu, /\bprivado\b/iu, /\bprivato\b/iu],
  ],
  [
    "org.mozilla.firefox",
    [/\bprivate\b/iu, /\bprivat/iu, /\bincognito\b/iu],
  ],
  [
    "org.mozilla.nightly",
    [/\bprivate\b/iu, /\bprivat/iu, /\bincognito\b/iu],
  ],
  ["com.duckduckgo.macos.browser", [/\bFire Window\b/iu]],
]);

export class PrivacyFilter {
  constructor({
    isURLBlocked = () => false,
    excludedApplications = DEFAULT_EXCLUDED_APPLICATIONS,
    isPrivateBrowserWindow = defaultPrivateBrowserWindow,
    observePrivateBrowsing = false,
  } = {}) {
    this.isURLBlocked = isURLBlocked;
    this.excludedApplications = excludedApplications;
    this.isPrivateBrowserWindow = isPrivateBrowserWindow;
    this.observePrivateBrowsing = observePrivateBrowsing;
  }

  classify(event) {
    const bundleIdentifier = event.app?.bundleIdentifier;
    if (bundleIdentifier && this.excludedApplications.has(bundleIdentifier)) {
      return { channel: "suppressed", event: redact(event) };
    }
    if (
      !this.observePrivateBrowsing &&
      this.isPrivateBrowserWindow(
        bundleIdentifier,
        event.window?.title,
      )
    ) {
      return { channel: "suppressed", event: redact(event) };
    }
    if (event.app?.secureInput === true) {
      return {
        channel: "suppressed",
        event: redactSecureInput(redact(event)),
      };
    }
    if (event.window?.url && this.isURLBlocked(event.window.url)) {
      return { channel: "suppressed", event: redact(event) };
    }
    return { channel: "events", event: redact(event) };
  }
}

export function defaultPrivateBrowserWindow(bundleIdentifier, title) {
  if (!bundleIdentifier || !title) return false;
  const markers = PRIVATE_BROWSER_MARKERS.get(bundleIdentifier);
  return markers?.some((pattern) => pattern.test(title)) ?? false;
}

function redactSecureInput(event) {
  return {
    ...event,
    keyboard: event.keyboard
      ? {
          ...event.keyboard,
          text:
            event.keyboard.text === undefined
              ? undefined
              : "[REDACTED_SECRET]",
        }
      : undefined,
    selection: event.selection
      ? {
          ...event.selection,
          selectedText:
            event.selection.selectedText === undefined
              ? undefined
              : "[REDACTED_SECRET]",
        }
      : undefined,
    ax: event.ax
      ? {
          ...event.ax,
          text: "[REDACTED_SECRET]",
        }
      : undefined,
  };
}

export function redact(value, key = "") {
  if (typeof value === "string") {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) return "[REDACTED_SECRET]";
    return REDACTIONS.reduce(
      (result, rule) => result.replace(rule.pattern, rule.replacement),
      value,
    );
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, key));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([childKey, childValue]) => [
      childKey,
      redact(childValue, childKey),
    ]),
  );
}
