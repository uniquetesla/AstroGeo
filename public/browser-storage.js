function optionalStorage(name) {
  const fallback = new Map();
  return {
    getItem(key) {
      try { return window[name].getItem(key); }
      catch { return fallback.get(key) ?? null; }
    },
    setItem(key, value) {
      try { window[name].setItem(key, value); }
      catch { fallback.set(key, value); }
    },
    removeItem(key) {
      fallback.delete(key);
      try { window[name].removeItem(key); } catch {}
    }
  };
}

export const preferences = optionalStorage('localStorage');
export const roomSession = optionalStorage('sessionStorage');
