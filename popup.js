// Niural MultiLogin — popup.js

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/**
 * Escape HTML special characters to prevent XSS when building innerHTML.
 */
function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Derive up to two initials from a display name.
 * "Alice Smith" → "AS", "Bob" → "B", "" → "?"
 */
function getInitials(name) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Generate a deterministic HSL background color from a string seed.
 */
function seedColor(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 60%, 48%)`;
}

/**
 * Generate a random ID (simple UUID-like string).
 */
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/**
 * Show a temporary message banner (type: "success" | "error").
 * Auto-clears after 3 seconds.
 */
let messageTimer = null;
function showMessage(text, type = "success") {
  const el = document.getElementById("message");
  el.textContent = text;
  el.className = `message ${type}`;

  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => {
    el.className = "message hidden";
  }, 3000);
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let currentTab = null;
let currentDomain = null;
let storageData = { accounts: {}, activeSession: {} };

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

function loadStorage() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["accounts", "activeSession"], (result) => {
      storageData.accounts = result.accounts || {};
      storageData.activeSession = result.activeSession || {};
      resolve(storageData);
    });
  });
}

function saveStorage() {
  return new Promise((resolve) => {
    chrome.storage.local.set(
      {
        accounts: storageData.accounts,
        activeSession: storageData.activeSession,
      },
      resolve
    );
  });
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function renderAccounts() {
  const listEl = document.getElementById("accounts-list");
  const emptyEl = document.getElementById("empty-state");

  // Filter to current domain
  const all = Object.values(storageData.accounts);
  const domainAccounts = all
    .filter((a) => a.domain === currentDomain)
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));

  listEl.innerHTML = "";

  if (domainAccounts.length === 0) {
    emptyEl.classList.remove("hidden");
    return;
  }

  emptyEl.classList.add("hidden");

  const activeId = storageData.activeSession[currentDomain] || null;

  domainAccounts.forEach((account) => {
    const isActive = account.id === activeId;
    const initials = getInitials(account.name);
    const avatarColor = seedColor(account.id);

    const card = document.createElement("div");
    card.className = `account-card${isActive ? " active" : ""}`;
    card.dataset.id = account.id;

    card.innerHTML = `
      <div class="avatar" style="background:${escapeHtml(avatarColor)}" aria-hidden="true">
        ${escapeHtml(initials)}
      </div>
      <div class="account-info">
        <div class="account-name" title="${escapeHtml(account.name)}">${escapeHtml(account.name)}</div>
        ${
          account.email
            ? `<div class="account-email" title="${escapeHtml(account.email)}">${escapeHtml(account.email)}</div>`
            : ""
        }
      </div>
      <div class="account-actions">
        ${
          isActive
            ? `<span class="badge-active">Active</span>`
            : `<button class="btn-switch" data-id="${escapeHtml(account.id)}" title="Switch to this account">Switch</button>`
        }
        <button class="btn-delete" data-id="${escapeHtml(account.id)}" title="Delete saved account" aria-label="Delete ${escapeHtml(account.name)}">&#x2715;</button>
      </div>
    `;

    listEl.appendChild(card);
  });

  // Attach event listeners
  listEl.querySelectorAll(".btn-switch").forEach((btn) => {
    btn.addEventListener("click", () => switchToAccount(btn.dataset.id));
  });

  listEl.querySelectorAll(".btn-delete").forEach((btn) => {
    btn.addEventListener("click", () => deleteAccount(btn.dataset.id));
  });
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function saveSession() {
  const nameInput = document.getElementById("account-name");
  const emailInput = document.getElementById("account-email");

  const name = nameInput.value.trim();
  const email = emailInput.value.trim();

  if (!name) {
    nameInput.focus();
    showMessage("Please enter an account name.", "error");
    return;
  }

  // Disable save button while working
  const saveBtn = document.getElementById("btn-save");
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving…";

  try {
    // Ask background to retrieve current cookies for this domain
    const response = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: "GET_COOKIES", domain: currentDomain },
        (res) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (!res || !res.success) {
            reject(new Error((res && res.error) || "Failed to get cookies."));
          } else {
            resolve(res);
          }
        }
      );
    });

    const id = generateId();
    const now = Date.now();

    storageData.accounts[id] = {
      id,
      name,
      email,
      domain: currentDomain,
      cookies: response.cookies,
      createdAt: now,
      lastUsed: now,
    };

    // Mark as active session for this domain
    storageData.activeSession[currentDomain] = id;

    await saveStorage();

    // Reset form
    nameInput.value = "";
    emailInput.value = "";
    hideAddForm();

    renderAccounts();
    showMessage(`Session "${name}" saved successfully.`, "success");
  } catch (err) {
    console.error("[MultiLogin] saveSession error:", err);
    showMessage(err.message || "Could not save session.", "error");
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save Session";
  }
}

async function switchToAccount(id) {
  const account = storageData.accounts[id];
  if (!account) return;

  const btn = document.querySelector(`.btn-switch[data-id="${id}"]`);
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Switching…";
  }

  try {
    const response = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          type: "SWITCH_ACCOUNT",
          tabId: currentTab.id,
          domain: currentDomain,
          cookies: account.cookies,
        },
        (res) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (!res || !res.success) {
            reject(new Error((res && res.error) || "Switch failed."));
          } else {
            resolve(res);
          }
        }
      );
    });

    // Update lastUsed and active session
    storageData.accounts[id].lastUsed = Date.now();
    storageData.activeSession[currentDomain] = id;
    await saveStorage();

    renderAccounts();
    showMessage(`Switched to "${account.name}". Reloading tab…`, "success");

    // Close popup shortly after (the tab will reload)
    setTimeout(() => window.close(), 1000);
  } catch (err) {
    console.error("[MultiLogin] switchToAccount error:", err);
    showMessage(err.message || "Could not switch account.", "error");
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Switch";
    }
  }
}

async function deleteAccount(id) {
  const account = storageData.accounts[id];
  if (!account) return;

  delete storageData.accounts[id];

  // If this was the active session, clear it
  if (storageData.activeSession[currentDomain] === id) {
    delete storageData.activeSession[currentDomain];
  }

  await saveStorage();
  renderAccounts();
  showMessage(`"${account.name}" deleted.`, "success");
}

// ---------------------------------------------------------------------------
// Add form show/hide
// ---------------------------------------------------------------------------

function showAddForm() {
  const form = document.getElementById("add-form");
  const addBtn = document.getElementById("btn-add");

  form.classList.remove("hidden");
  addBtn.classList.add("hidden");

  document.getElementById("account-name").focus();
}

function hideAddForm() {
  const form = document.getElementById("add-form");
  const addBtn = document.getElementById("btn-add");

  form.classList.add("hidden");
  addBtn.classList.remove("hidden");

  document.getElementById("account-name").value = "";
  document.getElementById("account-email").value = "";
}

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

async function init() {
  // 1. Get active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;

  const domainBadge = document.getElementById("domain-badge");

  // 2. Validate the tab URL
  if (!tab || !tab.url) {
    showMessage("Cannot access this tab.", "error");
    disableUI();
    return;
  }

  let url;
  try {
    url = new URL(tab.url);
  } catch {
    showMessage("Invalid tab URL.", "error");
    disableUI();
    return;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    showMessage(
      `MultiLogin doesn't work on ${url.protocol.replace(":", "")}:// pages.`,
      "error"
    );
    disableUI();
    return;
  }

  // 3. Extract hostname (strip leading "www." for grouping purposes)
  currentDomain = url.hostname;
  domainBadge.textContent = currentDomain;

  // 4. Load storage and render
  await loadStorage();
  renderAccounts();

  // 5. Wire up UI events
  document.getElementById("btn-add").addEventListener("click", showAddForm);
  document.getElementById("btn-cancel").addEventListener("click", hideAddForm);
  document.getElementById("btn-save").addEventListener("click", saveSession);

  // Allow Enter key in name field to submit
  document.getElementById("account-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveSession();
  });
  document.getElementById("account-email").addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveSession();
  });
}

function disableUI() {
  document.getElementById("btn-add").disabled = true;
  document.getElementById("btn-add").style.opacity = "0.45";
  document.getElementById("btn-add").style.cursor = "not-allowed";
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", init);
