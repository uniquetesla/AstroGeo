import { createHash, randomInt } from 'node:crypto';

export function createRoundPicker(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS photo_fingerprints (image TEXT PRIMARY KEY, digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS photo_rotation (digest TEXT PRIMARY KEY, position INTEGER NOT NULL);
  `);
  const fingerprint = db.prepare('SELECT digest FROM photo_fingerprints WHERE image=?');
  const bytesFor = db.prepare('SELECT bytes FROM images WHERE id=?');
  const saveFingerprint = db.prepare('INSERT INTO photo_fingerprints VALUES (?, ?)');
  const lastUse = db.prepare('SELECT position FROM photo_rotation WHERE digest=?');
  const sequence = db.prepare('SELECT COALESCE(MAX(position), 0) AS position FROM photo_rotation');
  const record = db.prepare('INSERT INTO photo_rotation VALUES (?, ?) ON CONFLICT(digest) DO UPDATE SET position=excluded.position');

  function digestFor(image) {
    const saved = fingerprint.get(image);
    if (saved) return saved.digest;
    const bytes = bytesFor.get(image.slice(7))?.bytes;
    if (!bytes) return image;
    const digest = createHash('sha256').update(bytes).digest('hex');
    saveFingerprint.run(image, digest);
    return digest;
  }

  return function pickRounds(locations, count, lobbyPhotos) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const byPhoto = new Map();
      for (const location of locations) {
        const digest = digestFor(location.image);
        if (!byPhoto.has(digest)) {
          byPhoto.set(digest, { digest, position: lastUse.get(digest)?.position ?? 0, places: [], previewed: false });
        }
        const photo = byPhoto.get(digest);
        photo.places.push(location);
        photo.previewed ||= lobbyPhotos.includes(location.image);
      }
      const photos = [...byPhoto.values()];
      // Shuffle first so equally recent photos have no fixed order.
      for (let i = photos.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [photos[i], photos[j]] = [photos[j], photos[i]];
      }
      photos.sort((a, b) => a.position - b.position || Number(a.previewed) - Number(b.previewed));

      const rounds = [];
      let position = sequence.get().position;
      let previous;
      while (rounds.length < count) {
        const available = photos.filter(photo => photo.places.length);
        if (!available.length) break;
        // Avoid repeating the last photo at the boundary between two passes.
        if (available.length > 1 && available[0] === previous) available.push(available.shift());
        for (const photo of available) {
          rounds.push(photo.places.splice(randomInt(photo.places.length), 1)[0]);
          record.run(photo.digest, ++position);
          previous = photo;
          if (rounds.length === count) break;
        }
      }
      db.exec('COMMIT');
      return rounds;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}
