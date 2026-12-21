import { getLang } from "@/i18n";

// Prime on a physical gesture. A blocked speaker must never block saving.
let audio: AudioContext | undefined;
let speaking: SpeechSynthesisUtterance | undefined;
export function activateScaleSound() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
  } catch { /* Web Audio unavailable */ }
}

export function chime(...notes: number[]) {
  try {
    activateScaleSound();
    const context = audio;
    if (!context) return;
    for (const [i, frequency] of notes.entries()) {
      const at = context.currentTime + 0.17 * i;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.frequency.value = frequency;
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(0.09, at + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.21);
      oscillator.connect(envelope).connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.22);
    }
  } catch { /* The visual reminder remains available. */ }
}

export function stopScaleSpeech() {
  if (!speaking) return;
  speaking = undefined;
  try { window.speechSynthesis.cancel(); } catch { /* No synthesizer. */ }
}

export function saySave() {
  try {
    const ru = getLang() === "ru";
    stopScaleSpeech();
    const cue = new SpeechSynthesisUtterance(ru ? "Сохраните запись" : "Qeydiyyatı yadda saxlayın");
    cue.lang = ru ? "ru-RU" : "az-AZ";
    const synth = window.speechSynthesis;
    const voice = synth.getVoices().find(v => v.lang.toLowerCase().startsWith(ru ? "ru" : "az"));
    if (voice) cue.voice = voice;
    cue.onend = () => { if (speaking === cue) speaking = undefined; };
    cue.onerror = () => {
      if (speaking !== cue) return;
      speaking = undefined;
      chime(880, 660);
    };
    speaking = cue;
    synth.speak(cue);
  } catch { chime(880, 660); }
}
