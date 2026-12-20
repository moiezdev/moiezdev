/**
 * Live voice mode: the visitor talks to Forge and hears it answer, and can
 * interrupt it by talking. Audio goes straight from the browser to Gemini Live
 * over a WebSocket, using a single-use token from /api/live that is locked to
 * Forge's instructions and tools. Tool calls are answered by /api/live.
 */
const WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const OUTPUT_RATE = 24000;
// free-tier friendly: a call ends by itself after 5 minutes, or after 45 s of nobody talking
const MAX_CALL_MS = 5 * 60 * 1000;
const IDLE_MS = 45 * 1000;

const toBase64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (b64) => {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes.buffer;
};

async function api(body) {
  const r = await fetch('/api/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `live ${r.status}`), { status: r.status, code: data.error });
  return data;
}

export const canTalkLive = () =>
  typeof window !== 'undefined' &&
  'WebSocket' in window &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof window.AudioWorkletNode === 'function';

/**
 * @param {{ lang: string, path: string, sid?: string,
 *   onState?: (s: 'connecting'|'listening'|'speaking'|'ended'|'error', detail?: string) => void,
 *   onTranscript?: (t: { role: 'user'|'bot', text: string, final: boolean }) => void }} opts
 */
export function startLiveVoice({ lang, path, sid, onState = () => {}, onTranscript = () => {} }) {
  let ws;
  let micStream;
  let micCtx;
  let outCtx;
  let playAt = 0;
  const playing = new Set();
  let closed = false;
  let userText = '';
  let botText = '';
  const log = [];
  let lastActivity = Date.now();
  let timer;

  const touch = () => {
    lastActivity = Date.now();
  };

  const flush = () => {
    if (userText.trim()) {
      log.push(`Visitor: ${userText.trim()}`);
      onTranscript({ role: 'user', text: userText.trim(), final: true });
    }
    if (botText.trim()) {
      log.push(`Forge: ${botText.trim()}`);
      onTranscript({ role: 'bot', text: botText.trim(), final: true });
    }
    userText = '';
    botText = '';
  };

  const stopPlayback = () => {
    for (const src of playing) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    playing.clear();
    playAt = outCtx ? outCtx.currentTime : 0;
  };

  const play = (b64) => {
    const pcm = new Int16Array(fromBase64(b64));
    const buf = outCtx.createBuffer(1, pcm.length, OUTPUT_RATE);
    const data = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 0x8000;
    const src = outCtx.createBufferSource();
    src.buffer = buf;
    src.connect(outCtx.destination);
    playAt = Math.max(playAt, outCtx.currentTime + 0.03);
    src.start(playAt);
    playAt += buf.duration;
    playing.add(src);
    touch();
    src.onended = () => {
      playing.delete(src);
      if (!playing.size && !closed) onState('listening');
    };
    onState('speaking');
  };

  async function onToolCall(toolCall) {
    const functionResponses = [];
    for (const call of toolCall.functionCalls || []) {
      let output;
      try {
        output = (await api({ action: 'tool', name: call.name, args: call.args || {} })).output;
      } catch {
        output = 'Search failed. Answer from PROFILE or say it is not on his portfolio.';
      }
      functionResponses.push({ id: call.id, name: call.name, response: { result: output } });
    }
    if (ws?.readyState === 1) ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
  }

  function onMessage(msg) {
    if (msg.setupComplete) {
      onState('listening');
      return;
    }
    if (msg.toolCall) {
      onToolCall(msg.toolCall);
      return;
    }
    if (msg.goAway) return;
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.interrupted) {
      stopPlayback();
      flush();
      onState('listening');
    }
    if (sc.inputTranscription?.text) {
      touch();
      if (botText) flush();
      userText += sc.inputTranscription.text;
      onTranscript({ role: 'user', text: userText.trim(), final: false });
    }
    if (sc.outputTranscription?.text) {
      botText += sc.outputTranscription.text;
      onTranscript({ role: 'bot', text: botText.trim(), final: false });
    }
    for (const part of sc.modelTurn?.parts || []) {
      if (part.inlineData?.data) play(part.inlineData.data);
    }
    if (sc.turnComplete) flush();
  }

  async function begin() {
    onState('connecting');
    // ask for the mic first: if the visitor says no, no token is spent
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    const { token, model } = await api({ action: 'token', lang, path });
    if (closed) return;

    outCtx = new AudioContext({ sampleRate: OUTPUT_RATE });
    micCtx = new AudioContext();
    await micCtx.audioWorklet.addModule('/audio/mic-capture.worklet.js');
    const source = micCtx.createMediaStreamSource(micStream);
    const node = new AudioWorkletNode(micCtx, 'mic-capture');
    source.connect(node);

    ws = new WebSocket(`${WS_URL}?access_token=${encodeURIComponent(token)}`);
    ws.onopen = () => ws.send(JSON.stringify({ setup: { model: `models/${model}` } }));
    const startedAt = Date.now();
    timer = setInterval(() => {
      if (Date.now() - startedAt > MAX_CALL_MS || (!playing.size && Date.now() - lastActivity > IDLE_MS)) stop();
    }, 2000);
    ws.onmessage = async (e) => {
      const text = typeof e.data === 'string' ? e.data : await e.data.text();
      try {
        onMessage(JSON.parse(text));
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onerror = () => !closed && onState('error', 'connection');
    ws.onclose = (e) => {
      if (!closed) {
        stop();
        onState(e.code === 1000 ? 'ended' : 'error', e.reason || String(e.code));
      }
    };
    node.port.onmessage = (e) => {
      if (ws?.readyState !== 1) return;
      ws.send(JSON.stringify({ realtimeInput: { audio: { data: toBase64(e.data), mimeType: 'audio/pcm;rate=16000' } } }));
    };
  }

  function stop() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    flush();
    stopPlayback();
    try {
      ws?.close(1000);
    } catch {
      /* ignore */
    }
    micStream?.getTracks().forEach((t) => t.stop());
    micCtx?.close().catch(() => {});
    outCtx?.close().catch(() => {});
    if (log.length) api({ action: 'log', transcript: log.join('\n'), lang, path, sid }).catch(() => {});
    onState('ended');
  }

  begin().catch((err) => {
    const detail = err?.name === 'NotAllowedError' ? 'mic_denied' : err?.code || err?.message || 'failed';
    stop();
    onState('error', detail);
  });

  return { stop };
}
