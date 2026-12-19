// Live voice: turns mic audio into 16 kHz mono 16-bit PCM chunks (~100 ms) for Gemini Live.
class MicCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;
    this.out = new Int16Array(1600);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    // simple decimation with averaging
    for (; this.pos < ch.length; this.pos += this.ratio) {
      const i = Math.floor(this.pos);
      const j = Math.min(ch.length - 1, Math.floor(this.pos + this.ratio) - 1);
      let sum = 0;
      for (let k = i; k <= Math.max(i, j); k++) sum += ch[k];
      const v = Math.max(-1, Math.min(1, sum / (Math.max(i, j) - i + 1)));
      this.out[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.out.length) {
        this.port.postMessage(this.out.buffer.slice(0));
        this.n = 0;
      }
    }
    this.pos -= ch.length;
    return true;
  }
}
registerProcessor('mic-capture', MicCapture);
