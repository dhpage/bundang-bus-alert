// IndexedDB structured-clones a non-extractable CryptoKey. Private browsing
// environments without that capability only retain keys in this JS context.
const volatile = new Map();
const removed = new Set();

async function transact(mode, operation) {
  const db = await new Promise((resolve, reject) => {
    const open = globalThis.indexedDB.open('bundang-secret-chat', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('identities');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('identities', mode);
      const request = operation(tx.objectStore('identities'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function savePrivateKey(id, key) {
  if (key.extractable) {
    const bytes = new Uint8Array(await globalThis.crypto.subtle.exportKey('pkcs8', key));
    try {
      key = await globalThis.crypto.subtle.importKey('pkcs8', bytes,
        { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
    } finally { bytes.fill(0); }
  }
  removed.delete(id);
  volatile.delete(id);
  try { await transact('readwrite', store => store.put(key, id)); }
  catch { volatile.set(id, key); }
}

export async function loadPrivateKey(id) {
  if (removed.has(id)) return null;
  if (volatile.has(id)) return volatile.get(id);
  try { return await transact('readonly', store => store.get(id)) || null; }
  catch { return null; }
}

export async function deletePrivateKey(id) {
  if (!id) return;
  removed.add(id);
  volatile.delete(id);
  try { await transact('readwrite', store => store.delete(id)); }
  catch { /* No persistent store is available in memory-only environments. */ }
}
