// Niural MultiLogin - Background Service Worker

/**
 * Build a URL from a cookie object for use with chrome.cookies.set / chrome.cookies.remove.
 * Domains with a leading dot (e.g. ".example.com") are treated as host-only cookies
 * on the bare hostname.
 */
function buildCookieUrl(cookie) {
  const scheme = cookie.secure ? "https" : "http";
  const host = cookie.domain.startsWith(".")
    ? cookie.domain.slice(1)
    : cookie.domain;
  const path = cookie.path || "/";
  return `${scheme}://${host}${path}`;
}

/**
 * Map a stored sameSite string back to a value accepted by chrome.cookies.set.
 * MV3 chrome.cookies.SameSiteStatus values: "unspecified", "no_restriction", "lax", "strict"
 * chrome.cookies.set only accepts: "unspecified", "no_restriction", "lax", "strict"
 * Cookies retrieved as "no_restriction" (SameSite=None) must be sent back as-is.
 */
function normalizeSameSite(sameSite) {
  if (!sameSite) return "unspecified";
  switch (sameSite) {
    case "no_restriction":
      return "no_restriction";
    case "lax":
      return "lax";
    case "strict":
      return "strict";
    case "unspecified":
    default:
      return "unspecified";
  }
}

/**
 * Set a single cookie using the chrome.cookies API.
 * Returns a promise that resolves when the cookie is set (or rejects on error).
 */
function setCookie(cookie) {
  const url = buildCookieUrl(cookie);

  const details = {
    url,
    name: cookie.name,
    value: cookie.value,
    path: cookie.path || "/",
    secure: cookie.secure || false,
    httpOnly: cookie.httpOnly || false,
    sameSite: normalizeSameSite(cookie.sameSite),
    storeId: cookie.storeId,
  };

  // Only set domain for non-host-only cookies (i.e. those with a leading dot)
  if (cookie.domain && cookie.domain.startsWith(".")) {
    details.domain = cookie.domain;
  }

  // Only set expirationDate if the cookie is not a session cookie
  if (!cookie.session && typeof cookie.expirationDate === "number") {
    details.expirationDate = cookie.expirationDate;
  }

  return new Promise((resolve, reject) => {
    chrome.cookies.set(details, (result) => {
      if (chrome.runtime.lastError) {
        // Log but don't hard-fail — some cookies may be restricted
        console.warn(
          `[MultiLogin] Could not set cookie "${cookie.name}" on ${url}:`,
          chrome.runtime.lastError.message
        );
        resolve(null);
      } else {
        resolve(result);
      }
    });
  });
}

/**
 * Remove all cookies for a given domain (and its leading-dot variant).
 */
async function clearCookiesForDomain(domain) {
  const domains = [domain, `.${domain}`];
  for (const d of domains) {
    const cookies = await chrome.cookies.getAll({ domain: d });
    for (const cookie of cookies) {
      const url = buildCookieUrl(cookie);
      await new Promise((resolve) => {
        chrome.cookies.remove({ url, name: cookie.name }, resolve);
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const { type } = message;

  if (type === "GET_COOKIES") {
    const { domain } = message;
    // Retrieve cookies for both "example.com" and ".example.com"
    Promise.all([
      chrome.cookies.getAll({ domain }),
      chrome.cookies.getAll({ domain: `.${domain}` }),
    ])
      .then(([a, b]) => {
        // Deduplicate by name + domain + path
        const seen = new Set();
        const merged = [];
        for (const c of [...a, ...b]) {
          const key = `${c.name}|${c.domain}|${c.path}`;
          if (!seen.has(key)) {
            seen.add(key);
            merged.push(c);
          }
        }
        sendResponse({ success: true, cookies: merged });
      })
      .catch((err) => {
        console.error("[MultiLogin] GET_COOKIES error:", err);
        sendResponse({ success: false, error: err.message });
      });

    return true; // Keep message channel open for async response
  }

  if (type === "SWITCH_ACCOUNT") {
    const { tabId, domain, cookies } = message;

    (async () => {
      try {
        // 1. Clear existing cookies for the domain
        await clearCookiesForDomain(domain);

        // 2. Set the saved cookies
        for (const cookie of cookies) {
          await setCookie(cookie);
        }

        // 3. Reload the tab
        await chrome.tabs.reload(tabId);

        sendResponse({ success: true });
      } catch (err) {
        console.error("[MultiLogin] SWITCH_ACCOUNT error:", err);
        sendResponse({ success: false, error: err.message });
      }
    })();

    return true; // Keep message channel open for async response
  }

  // Unknown message type — no async work needed
  return false;
});
