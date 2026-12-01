// Siren synthesised with the Web Audio API (no audio files) + speech synthesis for the dramatic announcer.

export class Siren {
  constructor() { this.ctx = null; }

  // Must be called from a user gesture (browsers block audio otherwise).
  unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!this.ctx && AC) this.ctx = new AC();
    this.ctx?.resume?.();
  }

  play(seconds = 3) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    for (let i = 0; i < seconds * 2; i++) {
      osc.frequency.setValueAtTime(650, t0 + i * 0.5);
      osc.frequency.linearRampToValueAtTime(1250, t0 + i * 0.5 + 0.25);
      osc.frequency.linearRampToValueAtTime(650, t0 + i * 0.5 + 0.5);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.2, t0 + 0.05);
    gain.gain.setValueAtTime(0.2, t0 + seconds - 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + seconds + 0.05);
  }
}

export function speak(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'pt-BR';
    u.rate = 1.05;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* no voice, no drama */ }
}
