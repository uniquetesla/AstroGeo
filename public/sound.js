import { preferences } from './browser-storage.js';
const cues = {
  start: [[392, 0, .13], [523, .11, .13], [659, .23, .22]],
  pin: [[620, 0, .085]],
  submit: [[440, 0, .09], [659, .09, .16]],
  tick: [[440, 0, .08]],
  reveal: [[330, 0, .16], [440, .13, .22]],
  victory: [[523, 0, .14], [659, .13, .14], [784, .26, .14], [1047, .39, .38], [659, .39, .38]]
};
let audio;
let enabled = preferences.getItem('astroSound') !== 'off';

export function unlockSound() {
  if (!enabled || !window.AudioContext) return;
  audio ||= new AudioContext();
  if (audio.state === 'suspended') audio.resume().catch(() => {});
}

export function playSound(name) {
  if (!enabled || !audio || audio.state !== 'running') return;
  for (const [frequency, offset, duration] of cues[name]) {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const start = audio.currentTime + offset;
    tone.type = 'triangle';
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(.001, start);
    volume.gain.exponentialRampToValueAtTime(.075, start + .018);
    volume.gain.exponentialRampToValueAtTime(.001, start + duration);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + duration);
  }
}
export function soundEnabled() { return enabled; }
export function toggleSound() {
  enabled = !enabled;
  preferences.setItem('astroSound', enabled ? 'on' : 'off');
  if (enabled) {
    unlockSound();
    if (audio) audio.resume().then(() => playSound('pin')).catch(() => {});
  } else audio?.suspend().catch(() => {});
}
