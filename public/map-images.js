const tilePixels = 512;
const tileSizes = [1024, 2048, 4096, 8192];

export async function buildTilePyramid(source, savePreview, saveTiles) {
  const bitmap = await createImageBitmap(source);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const longest = Math.max(bitmap.width, bitmap.height);
  const encode = () => {
    const image = canvas.toDataURL('image/webp', .82);
    if (!image.startsWith('data:image/webp;')) throw new Error('Dieser Browser unterstützt keine WebP-Kartenoptimierung.');
    return image;
  };
  try {
    const previewRatio = Math.min(1, tilePixels / longest);
    canvas.width = Math.max(1, Math.round(bitmap.width * previewRatio));
    canvas.height = Math.max(1, Math.round(bitmap.height * previewRatio));
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    await savePreview([{ size: tilePixels, image: encode() }]);

    for (const size of tileSizes) {
      const count = size / tilePixels;
      const ratio = Math.min(1, size / longest);
      const width = bitmap.width / count;
      const height = bitmap.height / count;
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      const lastLevel = ratio === 1 || size === tileSizes.at(-1);
      let tiles = [];
      for (let row = 0; row < count; row++) {
        for (let col = 0; col < count; col++) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(bitmap, col * width, row * height, width, height, 0, 0, canvas.width, canvas.height);
          tiles.push({ col, row, image: encode() });
          const lastTile = row === count - 1 && col === count - 1;
          if (tiles.length === 8 || lastTile) {
            await saveTiles({ size, tiles, complete: lastLevel && lastTile });
            tiles = [];
          }
        }
      }
      if (lastLevel) break;
    }
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

export function progressiveMap(image, { path, sizes, tileLevels, headers, onError, onReady }) {
  const abort = new AbortController();
  const tiles = tileLevels?.length ? tileLayer(image.parentElement.querySelector('.map-tiles'), path, tileLevels, headers) : null;
  const levels = sizes?.length ? sizes : [0];
  let displayed = -1;
  let attempted = -1;
  let objectUrl;
  let timer;

  async function load(index) {
    if (abort.signal.aborted || index <= attempted) return;
    attempted = index;
    const url = new URL(path, window.location.origin);
    if (levels[index]) url.searchParams.set('size', levels[index]);
    let nextUrl;
    try {
      const response = await fetch(url, { headers, credentials: headers ? 'omit' : 'same-origin', signal: abort.signal });
      if (!response.ok) throw new Error('Die Spielkarte konnte nicht geladen werden.');
      nextUrl = URL.createObjectURL(await response.blob());
      const preview = new Image();
      preview.src = nextUrl;
      await preview.decode();
      if (abort.signal.aborted || index < displayed) return;
      image.src = nextUrl;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = nextUrl;
      nextUrl = undefined;
      const firstImage = displayed < 0;
      displayed = index;
      if (firstImage) onReady?.();
    } catch (error) {
      if (!abort.signal.aborted && displayed < 0 && index === attempted) onError(error);
    } finally {
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    }
  }

  load(0);
  return {
    detail(view) {
      if (tiles) {
        tiles.detail(view);
        return;
      }
      const wanted = Math.max(view.width, view.height) * Math.min(window.devicePixelRatio || 1, 1.5);
      const match = levels.findIndex(size => size >= wanted);
      const index = match < 0 ? levels.length - 1 : match;
      clearTimeout(timer);
      if (index > attempted) timer = setTimeout(() => load(index), 200);
    },
    destroy() {
      tiles?.destroy();
      clearTimeout(timer);
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  };
}

function tileLayer(parent, path, levels, headers) {
  const cache = new Map();
  let timer;

  function remove(key, entry) {
    entry.abort.abort();
    entry.image?.remove();
    if (entry.url) URL.revokeObjectURL(entry.url);
    cache.delete(key);
  }

  async function load(key, size, row, col) {
    const entry = { abort: new AbortController() };
    cache.set(key, entry);
    const url = new URL(path, window.location.origin);
    url.searchParams.set('tile', key);
    try {
      const response = await fetch(url, { headers, credentials: headers ? 'omit' : 'same-origin', signal: entry.abort.signal });
      if (!response.ok) throw new Error('Kachel fehlt.');
      const blob = await response.blob();
      if (entry.abort.signal.aborted) return;
      entry.url = URL.createObjectURL(blob);
      const image = new Image();
      image.alt = '';
      image.src = entry.url;
      await image.decode();
      if (entry.abort.signal.aborted) return;
      const count = size / tilePixels;
      const step = 100 / count;
      image.style.cssText = `left:${col * step}%;top:${row * step}%;width:${step}%;height:${step}%;z-index:${levels.indexOf(size)}`;
      entry.image = image;
      parent.append(image);
    } catch {
      if (!entry.abort.signal.aborted) remove(key, entry);
    }
  }

  function update({ x, y, width, height, viewportWidth, viewportHeight }) {
    const needed = new Set();
    const wanted = Math.max(width, height) * Math.min(window.devicePixelRatio || 1, 1.5);
    if (wanted > tilePixels) {
      const size = levels.find(level => level >= wanted) || levels.at(-1);
      const count = size / tilePixels;
      const firstCol = Math.max(0, Math.floor(-x / width * count));
      const firstRow = Math.max(0, Math.floor(-y / height * count));
      const lastCol = Math.min(count - 1, Math.ceil((viewportWidth - x) / width * count) - 1);
      const lastRow = Math.min(count - 1, Math.ceil((viewportHeight - y) / height * count) - 1);
      for (let row = firstRow; row <= lastRow; row++) {
        for (let col = firstCol; col <= lastCol; col++) {
          const key = [size, col, row].join(',');
          needed.add(key);
          if (!cache.has(key)) load(key, size, row, col);
        }
      }
    }
    for (const [key, entry] of cache) {
      if (!needed.has(key) && (!entry.image || cache.size > 64)) remove(key, entry);
    }
  }

  return {
    detail(view) {
      clearTimeout(timer);
      timer = setTimeout(() => update(view), 90);
    },
    destroy() {
      clearTimeout(timer);
      for (const [key, entry] of cache) remove(key, entry);
    }
  };
}
