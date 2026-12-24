/** The short sound of a notification. */

let audio: AudioContext | null = null;

/** A chime that could not start within this time is dropped: it would report old news. */
const LATE_MS = 1000;

function ring(context: AudioContext) {
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.frequency.value = 880;
  gain.gain.setValueAtTime(0.08, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.25);
  osc.connect(gain).connect(context.destination);
  osc.start();
  osc.stop(context.currentTime + 0.25);
}

/**
 * A browser keeps a page silent until the user has clicked or typed in it, and a phone may silence
 * it again later. Called from such an event, this lets the next chime sound.
 */
export async function unlockChime(): Promise<void> {
  try {
    audio ??= new AudioContext();
    if (audio.state !== "running") await audio.resume();
  } catch {
    /* no audio output */
  }
}

export async function playChime(): Promise<void> {
  const asked = Date.now();
  try {
    audio ??= new AudioContext();
    // Only a held back page waits: otherwise the sound starts with the call.
    if (audio.state !== "running") await audio.resume();
    if (Date.now() - asked <= LATE_MS) ring(audio);
  } catch {
    /* no audio output */
  }
}
