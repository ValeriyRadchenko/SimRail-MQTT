// The UI's own preferences (the open tab, the testing panel, the slider's mode), kept in the
// browser's localStorage, so each browser (and the desktop app) has its own. Storage can be
// unavailable (private mode, blocked): the preference is then just not remembered.

/** The saved string, or null. */
export function readStored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function store(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Not remembered.
  }
}
