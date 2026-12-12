let context: AudioContext | null = null;
let enabled = true;
let oceanGain: GainNode | null = null;
let masterGain: GainNode | null = null;

function output() {
  context ??= new AudioContext();
  if (!masterGain) { masterGain = context.createGain(); masterGain.gain.value = enabled ? 1 : 0; masterGain.connect(context.destination); }
  return masterGain;
}

export function setAudioEnabled(value: boolean) {
  enabled = value;
  if (context && masterGain) masterGain.gain.setTargetAtTime(enabled ? 1 : 0, context.currentTime, 0.02);
  if (context && oceanGain) oceanGain.gain.setTargetAtTime(enabled ? 0.012 : 0, context.currentTime, 0.2);
}

export function unlockAudio() {
  if (!enabled) return;
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();
    if (oceanGain) return;
    const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) samples[index] = (Math.random() * 2 - 1) * (0.6 + 0.4 * Math.sin(index / context.sampleRate * Math.PI * 2 / 3));
    const ocean = context.createBufferSource(); ocean.buffer = buffer; ocean.loop = true;
    const filter = context.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 430;
    oceanGain = context.createGain(); oceanGain.gain.value = 0.012;
    ocean.connect(filter); filter.connect(oceanGain); oceanGain.connect(output()); ocean.start();
  } catch { /* Browsers without Web Audio can still play the game. */ }
}

export function playTone(frequency = 660, duration = 0.12, type: OscillatorType = 'sine', delay = 0) {
  if (!enabled) return;
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type; oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.08, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain); gain.connect(output()); oscillator.start(start); oscillator.stop(start + duration);
  } catch { /* Audio is optional when the browser blocks playback. */ }
}

export function playSound(kind: 'harvest' | 'sale' | 'level' | 'purchase') {
  const notes = { harvest: [660, 880], sale: [523, 659, 784], level: [523, 659, 784, 1047], purchase: [392, 523] }[kind];
  notes.forEach((frequency, index) => playTone(frequency, 0.15, 'sine', index * 0.075));
}
