const levels = [512, 1024, 2048, 4096];

export async function makeMapVariants(source) {
  const bitmap = await createImageBitmap(source);
  const canvas = document.createElement('canvas');
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const variants = [];
    for (const size of levels) {
      const ratio = Math.min(1, size / longest);
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL('image/webp', .82);
      if (!image.startsWith('data:image/webp;')) throw new Error('Dieser Browser unterstützt keine WebP-Kartenoptimierung.');
      variants.push({ size, image });
      if (ratio === 1) break;
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return variants;
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

export function progressiveMap(image, { path, sizes, headers, onError }) {
  const abort = new AbortController();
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
      const response = await fetch(url, { headers, signal: abort.signal });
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
      displayed = index;
    } catch (error) {
      if (!abort.signal.aborted && displayed < 0 && index === attempted) onError(error);
    } finally {
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    }
  }

  load(0);
  return {
    detail(pixels) {
      const wanted = pixels * Math.min(window.devicePixelRatio || 1, 1.5);
      const match = levels.findIndex(size => size >= wanted);
      const index = match < 0 ? levels.length - 1 : match;
      clearTimeout(timer);
      if (index > attempted) timer = setTimeout(() => load(index), 200);
    },
    destroy() {
      clearTimeout(timer);
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  };
}
