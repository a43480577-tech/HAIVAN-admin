
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";

import {
    getAuth,
    signInWithEmailAndPassword,
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

import {
    getDatabase,
    ref,
    set,
    get,
    update,
    remove,
    onValue,
    runTransaction
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

// =====================================
// FIREBASE CONFIGURATION
// =====================================

const firebaseConfig = {
    apiKey: "AIzaSyCPppQoLTV-4QCv525ek0xDG1czFB1y44U",
    authDomain: "online-update-e7301.firebaseapp.com",
    databaseURL: "https://online-update-e7301-default-rtdb.firebaseio.com",
    projectId: "online-update-e7301",
    storageBucket: "online-update-e7301.firebasestorage.app",
    messagingSenderId: "677124104808",
    appId: "1:677124104808:web:379bd5bb9377e5883c11dd",
    measurementId: "G-MPD4GTJDBE"
};

// अपना Firebase Admin UID यहाँ डालना।
const ADMIN_UID = "Nj49hULbUwVLxFA0SPttN90mZNc2";

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

// =====================================
// GLOBAL VARIABLES
// =====================================

const $ = id => document.getElementById(id);

let allKeys = {};
let unsubscribe = null;

// =====================================
// MESSAGE
// =====================================

function showMessage(id, text, success = false) {
    const element = $(id);
    element.textContent = text;
    element.style.color = success ? "#7af0bf" : "#ffaaa9";
}

// =====================================
// LICENSE KEY GENERATOR
// =====================================

function generateLicenseKey() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const random = new Uint8Array(12);

    crypto.getRandomValues(random);

    const result = Array.from(random)
        .map(number => chars[number % chars.length]);

    return "HAIVAN-" +
        result.slice(0, 4).join("") + "-" +
        result.slice(4, 8).join("") + "-" +
        result.slice(8, 12).join("");
}

// A key can be any value the admin chooses. The DEX app and the Firebase rules
// accept the same shape: 6-40 characters, A-Z 0-9 hyphen underscore, starting
// with a letter or number. Keys are stored in upper case (the app upper-cases
// what the user types), so "vip-1" and "VIP-1" are the same key.
function normalizeKey(value) {
    return (value || "").trim().toUpperCase();
}

function validateKeyFormat(key) {
    if (!key) {
        return "Enter the custom license key.";
    }
    if (key.length < 6 || key.length > 40) {
        return "Custom key must be 6 to 40 characters long.";
    }
    if (!/^[A-Z0-9][A-Z0-9_-]{5,39}$/.test(key)) {
        return "Use only letters, numbers, hyphen (-) and underscore (_), and start with a letter or number.";
    }
    return null;
}

// Creates the key only if it does not exist yet (atomic on the server).
// Returns true when created, false when the key already exists.
async function createKeyIfNew(key, keyData) {
    const result = await runTransaction(
        ref(db, "licenseKeys/" + key),
        current => current === null ? keyData : undefined
    );
    return result.committed;
}

// =====================================
// EXPIRY SYSTEM
// =====================================

function getExpiry() {
    const value = $("expiry").value;

    if (value === "0") return 0;

    if (value === "custom") {
        const date = $("customExpiry").value;

        if (!date) {
            throw new Error("Custom expiry date select karo.");
        }

        const timestamp = new Date(date).getTime();

        if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
            throw new Error("Future expiry date select karo.");
        }

        return timestamp;
    }

    return Date.now() + Number(value) * 86400000;
}

function formatDate(timestamp) {
    if (!timestamp || timestamp === 0) {
        return "Never";
    }

    return new Date(timestamp).toLocaleString();
}

function getStatus(data) {
    if (data.status === "banned") return "banned";

    if (data.expiresAt && Date.now() > data.expiresAt) {
        return "expired";
    }

    return "active";
}

// =====================================
// ADMIN LOGIN
// =====================================

$("loginForm").addEventListener("submit", async event => {
    event.preventDefault();

    showMessage("loginMessage", "Logging in...");

    try {
        await signInWithEmailAndPassword(
            auth,
            $("adminEmail").value.trim(),
            $("adminPassword").value
        );
    } catch (error) {
        showMessage("loginMessage", error.message);
    }
});

// =====================================
// REMOTE UPDATE CONTROL
// Firebase path: appConfig/updateDialog
// {
//   enabled:boolean, message:string, buttonTitle:string, url:string,
//   redirectEnabled:boolean, showKeyDialog:boolean, updatedAt:number
// }
// ONE url field only: it is used by the Update button AND by the automatic redirect.
// Missing fields behave exactly like in the app (DEX):
//   enabled = false, redirectEnabled = false, showKeyDialog = true
// =====================================

const UPDATE_PATH = "appConfig/updateDialog";

function parseUrl(value) {
    try {
        return new URL(value);
    } catch (e) {
        return null;
    }
}

function isValidUpdateUrl(value) {
    const u = parseUrl(value);
    return !!u && (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname;
}

// Redirect is only allowed for https:// (no http, javascript:, file:, intent: ...)
function isHttpsUrl(value) {
    const u = parseUrl(value);
    return !!u && u.protocol === "https:" && !!u.hostname;
}

function buildUpdatePayload(enabled, message, buttonTitle, url, redirectEnabled, showKeyDialog) {
    message = (message || "").trim();
    buttonTitle = (buttonTitle || "").trim();
    url = (url || "").trim();

    if (message.length > 500) {
        return { error: "Message is too long (max 500 characters)." };
    }
    if (buttonTitle.length > 40) {
        return { error: "Button title is too long (max 40 characters)." };
    }
    if (url.length > 500) {
        return { error: "URL is too long (max 500 characters)." };
    }
    if (url && !isValidUpdateUrl(url)) {
        return { error: "Enter a valid URL starting with https:// or http://" };
    }
    if (enabled) {
        if (!message) {
            return { error: "Write the update message before turning the dialog ON." };
        }
        if (!buttonTitle) {
            return { error: "Write the button title before turning the dialog ON." };
        }
        if (!url) {
            return { error: "Enter the update URL before turning the dialog ON." };
        }
    }
    if (redirectEnabled && !isHttpsUrl(url)) {
        return { error: "Redirect on App Open needs a valid https:// URL." };
    }

    return {
        data: {
            enabled: !!enabled,
            message: message,
            buttonTitle: buttonTitle,
            url: url,
            redirectEnabled: !!redirectEnabled,
            showKeyDialog: !!showKeyDialog,
            updatedAt: Date.now()
        }
    };
}

function describeOutcome(enabled, redirect, showKey) {
    if (enabled && redirect) {
        return "Automatic redirect: the app opens the URL when it starts and then closes. No dialog is shown.";
    }
    if (enabled) {
        return "Update dialog only: users see the update message and button.";
    }
    const extra = redirect ? " (Redirect is ignored while Update is OFF.)" : "";
    return (showKey
        ? "Normal startup: the license key dialog is shown."
        : "Key dialog hidden: NO dialog is shown at startup.") + extra;
}

function renderUpdateState() {
    const enabled = $("updateEnabled").checked;
    const redirect = $("redirectEnabled").checked;
    const showKey = $("showKeyDialog").checked;

    const badge = $("updateBadge");
    badge.textContent = enabled ? "ON" : "OFF";
    badge.className = "update-badge " + (enabled ? "on" : "off");

    $("updateStateText").textContent = enabled
        ? "Currently ON - users see the update message and button."
        : "Currently OFF - no update dialog.";
    $("redirectStateText").textContent = redirect
        ? (enabled
            ? "Currently ON - the app opens the URL at startup."
            : "Currently ON - waiting: needs Update ON to take effect.")
        : "Currently OFF - no automatic redirect.";
    $("keyStateText").textContent = showKey
        ? "Currently ON - the license key dialog is shown."
        : "Currently OFF - the license key dialog is hidden.";

    const box = $("updateOutcome");
    box.textContent = "Result: " + describeOutcome(enabled, redirect, showKey);
    box.className = "outcome-box" + (!showKey && !enabled ? " warn" : "");
}

function fillUpdateForm(d) {
    $("updateMessage").value = d.message || "";
    $("updateButtonTitle").value = d.buttonTitle || "";
    $("updateUrl").value = d.url || "";
    $("updateEnabled").checked = d.enabled === true;               // missing -> false
    $("redirectEnabled").checked = d.redirectEnabled === true;     // missing -> false
    $("showKeyDialog").checked = d.showKeyDialog !== false;        // missing -> true
    renderUpdateState();
}

async function loadUpdateSettings() {
    showMessage("updateSaveMessage", "Loading update settings...", true);
    try {
        const snap = await get(ref(db, UPDATE_PATH));
        const d = snap.exists() ? snap.val() : {};
        fillUpdateForm(d);
        $("updateMeta").textContent = d.updatedAt
            ? "Last saved: " + new Date(d.updatedAt).toLocaleString()
            : "No update settings saved yet.";
        showMessage("updateSaveMessage", "", true);
    } catch (error) {
        showMessage(
            "updateSaveMessage",
            "Could not load update settings: " + error.message
        );
    }
}

["updateEnabled", "redirectEnabled", "showKeyDialog"].forEach(id => {
    $(id).addEventListener("change", renderUpdateState);
});

$("saveUpdateBtn").addEventListener("click", async () => {
    const result = buildUpdatePayload(
        $("updateEnabled").checked,
        $("updateMessage").value,
        $("updateButtonTitle").value,
        $("updateUrl").value,
        $("redirectEnabled").checked,
        $("showKeyDialog").checked
    );

    if (result.error) {
        showMessage("updateSaveMessage", result.error);
        return;
    }

    // Safety confirmations for the two switches that change what users see at startup
    if (!result.data.showKeyDialog && !result.data.enabled &&
        !confirm("Show Key Dialog is OFF and Update is OFF.\n\nUsers will see NO login dialog at all. Only continue if the app does not unlock premium features without a valid license.\n\nSave anyway?")) {
        return;
    }
    if (result.data.enabled && result.data.redirectEnabled &&
        !confirm("Update ON + Redirect ON.\n\nEvery app launch will open this URL and close the app:\n" + result.data.url + "\n\nSave?")) {
        return;
    }

    const btn = $("saveUpdateBtn");
    btn.disabled = true;
    btn.textContent = "SAVING...";
    showMessage("updateSaveMessage", "Saving...", true);

    try {
        // update() (not set()) -> only these fields are written, other data under the node is kept
        await update(ref(db, UPDATE_PATH), result.data);

        fillUpdateForm(result.data);
        $("updateMeta").textContent =
            "Last saved: " + new Date(result.data.updatedAt).toLocaleString();

        showMessage(
            "updateSaveMessage",
            "Saved successfully. " + describeOutcome(
                result.data.enabled, result.data.redirectEnabled, result.data.showKeyDialog),
            true
        );
    } catch (error) {
        const denied = /permission/i.test(error.message || "");
        showMessage(
            "updateSaveMessage",
            denied
                ? "Save failed: permission denied. Publish the Firebase rules from firebase/database.rules.json and make sure you are signed in as the admin."
                : "Save failed: " + error.message
        );
    } finally {
        btn.disabled = false;
        btn.textContent = "SAVE SETTINGS";
    }
});


// =====================================
// ADMIN AUTHORIZATION
// =====================================

onAuthStateChanged(auth, user => {
    if (user && user.uid === ADMIN_UID) {

        $("loginSection").classList.add("hidden");
        $("dashboard").classList.remove("hidden");
        $("logoutBtn").classList.remove("hidden");

        startDatabaseListener();
        loadUpdateSettings();

    } else {

        if (unsubscribe) {
            unsubscribe();
            unsubscribe = null;
        }

        $("dashboard").classList.add("hidden");
        $("logoutBtn").classList.add("hidden");
        $("loginSection").classList.remove("hidden");

        if (user) {
            signOut(auth);

            showMessage(
                "loginMessage",
                "Unauthorized Admin Account."
            );
        }
    }
});

// =====================================
// LOGOUT
// =====================================

$("logoutBtn").addEventListener("click", async () => {
    await signOut(auth);
});

// =====================================
// CUSTOM EXPIRY
// =====================================

$("expiry").addEventListener("change", () => {
    $("customDateBox").classList.toggle(
        "hidden",
        $("expiry").value !== "custom"
    );
});

// =====================================
// CREATE LICENSE
// =====================================

$("keyMode").addEventListener("change", () => {
    $("customKeyBox").classList.toggle(
        "hidden",
        $("keyMode").value !== "custom"
    );
});

$("customKey").addEventListener("input", () => {
    const el = $("customKey");
    const pos = el.selectionStart;
    el.value = el.value.toUpperCase();
    el.setSelectionRange(pos, pos);
});

$("createKeyForm").addEventListener("submit", async event => {
    event.preventDefault();

    try {
        const expiresAt = getExpiry();
        const deviceLimit = Number($("deviceLimit").value);
        const custom = $("keyMode").value === "custom";

        const keyData = {
            name: $("customerName").value.trim(),
            status: "active",
            createdAt: Date.now(),
            expiresAt: expiresAt,
            deviceLimit: deviceLimit
        };

        let key = null;

        if (custom) {
            const wanted = normalizeKey($("customKey").value);
            const problem = validateKeyFormat(wanted);

            if (problem) {
                showMessage("createMessage", problem);
                return;
            }

            if (!(await createKeyIfNew(wanted, keyData))) {
                showMessage(
                    "createMessage",
                    "This key already exists. Choose a different custom key."
                );
                return;
            }

            key = wanted;
        } else {
            for (let attempt = 0; attempt < 8 && !key; attempt++) {
                const candidate = generateLicenseKey();

                if (await createKeyIfNew(candidate, keyData)) {
                    key = candidate;
                }
            }

            if (!key) {
                showMessage(
                    "createMessage",
                    "Could not generate a unique key. Please try again."
                );
                return;
            }
        }

        $("generatedKey").textContent = key;
        $("generatedBox").classList.remove("hidden");

        $("customerName").value = "";
        $("customKey").value = "";

        showMessage(
            "createMessage",
            custom
                ? "Custom license key created successfully."
                : "License key created successfully.",
            true
        );

    } catch (error) {
        const denied = /permission/i.test(error.message || "");
        showMessage(
            "createMessage",
            denied
                ? "Permission denied. Sign in with the admin account and publish the Firebase rules."
                : error.message
        );
    }
});

// =====================================
// DATABASE LISTENER
// =====================================

function startDatabaseListener() {

    if (unsubscribe) {
        unsubscribe();
    }

    unsubscribe = onValue(
        ref(db, "licenseKeys"),

        snapshot => {
            allKeys = snapshot.val() || {};
            renderKeys();
        },

        error => {
            showMessage("createMessage", error.message);
        }
    );
}

// =====================================
// ESCAPE HTML
// =====================================

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

// =====================================
// RENDER LICENSE LIST
// =====================================

function renderKeys() {

    const search = $("searchKey").value.toLowerCase();

    const entries = Object.entries(allKeys).filter(([key, data]) => {
        return key.toLowerCase().includes(search) ||
            String(data.name || "").toLowerCase().includes(search);
    });

    const values = Object.values(allKeys);

    $("totalKeys").textContent = values.length;

    $("activeKeys").textContent =
        values.filter(item => getStatus(item) === "active").length;

    $("bannedKeys").textContent =
        values.filter(item => item.status === "banned").length;

    const body = $("keyList");

    if (!entries.length) {
        body.innerHTML =
            '<tr><td colspan="5">No license keys found.</td></tr>';
        return;
    }

    body.innerHTML = entries.map(([key, data]) => {

        const status = getStatus(data);
        const deviceCount =
            Object.keys(data.devices || {}).length +
            Object.keys(data.slots || {}).length;

        const limit = Number(data.deviceLimit) === -1
            ? "Unlimited"
            : (data.deviceLimit || 1);

        const safeKey = escapeHTML(key);
        const safeName = escapeHTML(data.name || "No name");

        return `
        <tr>
            <td>
                <div class="key-text">${safeKey}</div>
                <small>${safeName}</small>
            </td>

            <td>
                <span class="status ${status}">
                    ${status.toUpperCase()}
                </span>
            </td>

            <td>${formatDate(data.expiresAt)}</td>

            <td>${deviceCount} / ${limit}</td>

            <td>
                <div class="action-buttons">

                    <button class="btn"
                        data-action="toggle"
                        data-key="${safeKey}">
                        ${data.status === "banned" ? "UNBAN" : "BAN"}
                    </button>

                    <button class="btn"
                        data-action="copy"
                        data-key="${safeKey}">
                        COPY
                    </button>

                    <button class="btn danger"
                        data-action="delete"
                        data-key="${safeKey}">
                        DELETE
                    </button>

                </div>
            </td>
        </tr>`;

    }).join("");
}

// =====================================
// LICENSE ACTIONS
// =====================================

$("keyList").addEventListener("click", async event => {

    const button = event.target.closest("button[data-action]");

    if (!button) return;

    const key = button.dataset.key;
    const action = button.dataset.action;

    try {

        if (action === "copy") {

            await navigator.clipboard.writeText(key);

            showMessage(
                "createMessage",
                "Key copied successfully.",
                true
            );
        }

        if (action === "toggle") {

            const data = allKeys[key];

            const newStatus = data.status === "banned"
                ? "active"
                : "banned";

            await update(
                ref(db, "licenseKeys/" + key),
                { status: newStatus }
            );
        }

        if (action === "delete") {

            if (confirm("Delete this license key permanently?")) {

                await remove(
                    ref(db, "licenseKeys/" + key)
                );
            }
        }

    } catch (error) {

        showMessage("createMessage", error.message);
    }
});

// =====================================
// COPY GENERATED KEY
// =====================================

$("copyKeyBtn").addEventListener("click", async () => {

    try {

        await navigator.clipboard.writeText(
            $("generatedKey").textContent
        );

        showMessage(
            "createMessage",
            "Key copied successfully.",
            true
        );

    } catch (error) {

        showMessage(
            "createMessage",
            "Copy failed. Manually copy the key."
        );
    }
});

// =====================================
// SEARCH
// =====================================

$("searchKey").addEventListener("input", renderKeys);

// =====================================
// REFRESH
// =====================================

$("refreshBtn").addEventListener("click", async () => {

    try {

        const snapshot = await get(ref(db, "licenseKeys"));

        allKeys = snapshot.val() || {};

        renderKeys();

    } catch (error) {

        showMessage("createMessage", error.message);
    }
});
