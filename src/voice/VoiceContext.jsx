import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Sesli sohbet motoru (renderer). Ses WebRTC ile doğrudan kişiler arasında gider (DTLS-SRTP ile şifreli);
 * ana süreç (electron/social/voice.js) yalnızca odaya katılmayı ve bağlantı kurulum mesajlarını taşır.
 * Oda içinde herkes herkese bağlanır (en fazla 10 kişi). userId'si küçük olan teklifi (offer) başlatır.
 */

const api = () => window.haku?.voice;
const ICE_SERVERS = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const ROOMS_POLL_MS = 8000;
const SPEAK_THRESHOLD = 0.018;
const SPEAK_HOLD_MS = 350;
const SETTINGS_KEY = 'haku.voice';

const loadSettings = () => {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return {
      inputId: typeof s.inputId === 'string' ? s.inputId : 'default',
      outputId: typeof s.outputId === 'string' ? s.outputId : 'default',
      volumes: s.volumes && typeof s.volumes === 'object' ? s.volumes : {},
      noiseSuppression: s.noiseSuppression !== false,
    };
  } catch {
    return { inputId: 'default', outputId: 'default', volumes: {}, noiseSuppression: true };
  }
};

const VoiceContext = createContext(null);
export const useVoice = () => useContext(VoiceContext);

/** Kısa uyarı sesleri (katıl / ayrıl / arama) */
function tone(ctx, freqs, { gain = 0.07, step = 0.09, type = 'sine' } = {}) {
  if (!ctx) return;
  const t0 = ctx.currentTime;
  freqs.forEach((f, i) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t0 + i * step);
    g.gain.linearRampToValueAtTime(gain, t0 + i * step + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * step + step * 1.6);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + i * step);
    o.stop(t0 + i * step + step * 1.8);
  });
}

const rms = (analyser, buf) => {
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
};

export function VoiceProvider({ signedIn, children }) {
  const [state, setState] = useState({ status: 'idle', target: null, room: null, me: null, error: null });
  const [muted, setMutedState] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [peers, setPeers] = useState([]); // [{ id, username, avatarUrl, muted, connection }]
  const [speaking, setSpeaking] = useState({}); // id ('me' dahil) → boolean
  const [rooms, setRooms] = useState([]);
  const [settings, setSettings] = useState(loadSettings);
  const [devices, setDevices] = useState({ inputs: [], outputs: [] });

  const r = useRef({
    ctx: null,
    master: null,
    local: null, // MediaStream
    localAnalyser: null,
    pcs: new Map(), // id → { pc, offerer, pendingIce: [], audio, gain, analyser, makingOffer }
    me: null,
    room: null,
    speakTimes: {},
  }).current;

  const audioCtx = () => {
    if (!r.ctx) {
      r.ctx = new AudioContext();
      r.master = r.ctx.createGain();
      r.master.connect(r.ctx.destination);
    }
    if (r.ctx.state === 'suspended') r.ctx.resume().catch(() => {});
    return r.ctx;
  };

  // Ayarlar kalıcı
  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [settings]);

  // Çıkış cihazı
  useEffect(() => {
    if (r.ctx?.setSinkId) r.ctx.setSinkId(settings.outputId === 'default' ? '' : settings.outputId).catch(() => {});
  }, [settings.outputId, r]);

  // Sağırlaştırma: tüm gelen ses kapanır
  useEffect(() => {
    if (r.master) r.master.gain.value = deafened ? 0 : 1;
  }, [deafened, r]);

  const refreshDevices = useCallback(async () => {
    const list = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    setDevices({
      inputs: list.filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, label: d.label })),
      outputs: list.filter((d) => d.kind === 'audiooutput').map((d) => ({ id: d.deviceId, label: d.label })),
    });
  }, []);
  useEffect(() => {
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
  }, [refreshDevices]);

  const getMic = useCallback(
    (inputId = settings.inputId, ns = settings.noiseSuppression) =>
      navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: inputId && inputId !== 'default' ? { exact: inputId } : undefined,
          echoCancellation: true,
          noiseSuppression: ns,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      }),
    [settings.inputId, settings.noiseSuppression],
  );

  const attachLocal = (stream) => {
    const ctx = audioCtx();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    src.connect(analyser);
    r.localAnalyser = analyser;
  };

  // --- Eş bağlantıları ---
  const send = (to, signal) => api()?.signal(to, signal).catch?.(() => {});

  const closePeer = useCallback(
    (id) => {
      const p = r.pcs.get(id);
      if (!p) return;
      r.pcs.delete(id);
      try {
        p.pc.close();
      } catch {
        /* zaten kapalı */
      }
      p.audio?.remove();
      p.gain?.disconnect();
    },
    [r],
  );

  const setPeerConnection = (id, connection) => setPeers((list) => list.map((p) => (p.id === id ? { ...p, connection } : p)));

  const createPeer = useCallback(
    (id) => {
      if (r.pcs.has(id)) return r.pcs.get(id);
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const entry = { pc, offerer: r.me < id, pendingIce: [], makingOffer: false, audio: null, gain: null, analyser: null };
      r.pcs.set(id, entry);
      for (const track of r.local?.getAudioTracks() ?? []) pc.addTrack(track, r.local);
      pc.onicecandidate = (e) => send(id, { type: 'ice', candidate: e.candidate ? e.candidate.toJSON() : null });
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        setPeerConnection(id, s === 'connected' ? 'connected' : s === 'failed' ? 'failed' : s === 'disconnected' ? 'reconnecting' : 'connecting');
        // Bağlantı koptuysa teklifi başlatan taraf ICE'ı yeniden dener
        if (s === 'failed' && entry.offerer) makeOffer(id, true);
      };
      pc.ontrack = (e) => {
        const stream = e.streams[0] ?? new MediaStream([e.track]);
        // Chromium: uzak WebRTC sesi bir <audio> öğesine bağlı değilse AudioContext'te sessiz kalır
        const audio = new Audio();
        audio.muted = true;
        audio.srcObject = stream;
        audio.play().catch(() => {});
        const ctx = audioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const gain = ctx.createGain();
        gain.gain.value = (settings.volumes[id] ?? 100) / 100;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        src.connect(gain);
        gain.connect(analyser);
        gain.connect(r.master);
        Object.assign(entry, { audio, gain, analyser });
      };
      if (entry.offerer) makeOffer(id);
      return entry;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [r, settings.volumes],
  );

  const makeOffer = async (id, iceRestart = false) => {
    const entry = r.pcs.get(id);
    if (!entry) return;
    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer({ iceRestart });
      await entry.pc.setLocalDescription(offer);
      send(id, { type: 'offer', sdp: entry.pc.localDescription.sdp });
    } catch (err) {
      console.error('[voice] offer', err);
    } finally {
      entry.makingOffer = false;
    }
  };

  const onSignal = useCallback(
    async ({ from, signal }) => {
      if (!r.room) return;
      const entry = r.pcs.get(from) ?? createPeer(from);
      const { pc } = entry;
      try {
        if (signal.type === 'offer') {
          // Çakışma: iki taraf aynı anda teklif ettiyse "kibar" taraf (teklifi başlatmayan) kendi teklifini geri alır
          const collision = entry.makingOffer || pc.signalingState !== 'stable';
          if (collision && entry.offerer) return;
          if (collision) await pc.setLocalDescription({ type: 'rollback' });
          await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          send(from, { type: 'answer', sdp: pc.localDescription.sdp });
        } else if (signal.type === 'answer') {
          if (pc.signalingState !== 'have-local-offer') return;
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
        } else if (signal.type === 'ice') {
          if (!pc.remoteDescription) {
            entry.pendingIce.push(signal.candidate);
            return;
          }
          await pc.addIceCandidate(signal.candidate ?? undefined);
        } else if (signal.type === 'bye') {
          closePeer(from);
          return;
        }
        if (pc.remoteDescription && entry.pendingIce.length) {
          const queued = entry.pendingIce.splice(0);
          for (const c of queued) await pc.addIceCandidate(c ?? undefined).catch(() => {});
        }
      } catch (err) {
        console.error('[voice] signal', signal.type, err);
      }
    },
    [r, createPeer, closePeer],
  );

  // Ana süreç olayları
  useEffect(() => {
    const v = api();
    if (!v) return undefined;
    const offState = v.onState((s) => {
      if (s.status === 'idle') return;
      setState((cur) => (cur.room === s.room ? { ...cur, status: s.status } : cur));
    });
    const offPeers = v.onPeers(({ room, peers: list }) => {
      if (room !== r.room) return;
      const ids = new Set(list.map((p) => p.id));
      // Ayrılanlar
      for (const id of [...r.pcs.keys()]) if (!ids.has(id)) closePeer(id);
      setPeers((prev) => {
        const known = new Set(prev.map((p) => p.id));
        const joined = list.filter((p) => !known.has(p.id));
        const left = prev.filter((p) => !ids.has(p.id));
        if (joined.length) tone(r.ctx, [660, 880], { gain: 0.05 });
        else if (left.length) tone(r.ctx, [660, 440], { gain: 0.05 });
        return list.map((p) => ({ ...p, connection: prev.find((x) => x.id === p.id)?.connection ?? 'connecting' }));
      });
      for (const p of list) createPeer(p.id);
    });
    const offSignal = v.onSignal(onSignal);
    return () => {
      offState();
      offPeers();
      offSignal();
    };
  }, [r, onSignal, createPeer, closePeer]);

  // Konuşma göstergesi
  useEffect(() => {
    if (state.status === 'idle') return undefined;
    const buf = new Float32Array(2048);
    const timer = setInterval(() => {
      const now = performance.now();
      const next = {};
      const check = (key, analyser, active) => {
        if (active && analyser && rms(analyser, buf) > SPEAK_THRESHOLD) r.speakTimes[key] = now;
        next[key] = now - (r.speakTimes[key] ?? 0) < SPEAK_HOLD_MS;
      };
      check('me', r.localAnalyser, !muted);
      for (const [id, p] of r.pcs) check(id, p.analyser, !deafened);
      setSpeaking((cur) => (Object.keys(next).some((k) => next[k] !== Boolean(cur[k])) || Object.keys(cur).length !== Object.keys(next).length ? next : cur));
    }, 100);
    return () => clearInterval(timer);
  }, [state.status, muted, deafened, r]);

  // --- Odalar (kim nerede): katıl düğmeleri ve gelen aramalar için ---
  const refreshRooms = useCallback(async () => {
    const res = await api()?.rooms();
    if (res?.rooms) setRooms(res.rooms);
  }, []);
  useEffect(() => {
    if (!signedIn || !api()) {
      setRooms([]);
      return undefined;
    }
    refreshRooms();
    const timer = setInterval(() => document.visibilityState === 'visible' || r.room ? refreshRooms() : null, ROOMS_POLL_MS);
    return () => clearInterval(timer);
  }, [signedIn, refreshRooms, r]);

  // --- Eylemler ---
  const teardown = useCallback(() => {
    for (const id of [...r.pcs.keys()]) closePeer(id);
    r.local?.getTracks().forEach((t) => t.stop());
    r.local = null;
    r.localAnalyser = null;
    r.room = null;
    setPeers([]);
    setSpeaking({});
  }, [r, closePeer]);

  const leave = useCallback(async () => {
    if (!r.room && state.status === 'idle') return;
    for (const id of r.pcs.keys()) send(id, { type: 'bye' });
    teardown();
    tone(r.ctx, [523, 392], { gain: 0.06 });
    setState({ status: 'idle', target: null, room: null, me: null, error: null });
    setMutedState(false);
    setDeafened(false);
    await api()?.leave();
    refreshRooms();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r, state.status, teardown, refreshRooms]);

  const join = useCallback(
    async (target) => {
      if (!api()) return { error: 'desktopOnly' };
      if (r.room) await leave();
      setState({ status: 'joining', target, room: null, me: null, error: null });
      let stream;
      try {
        stream = await getMic();
      } catch (err) {
        const code = err?.name === 'NotAllowedError' ? 'micDenied' : err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError' ? 'noMic' : 'micError';
        setState({ status: 'idle', target: null, room: null, me: null, error: code });
        return { error: code };
      }
      r.local = stream;
      attachLocal(stream);
      const res = await api().join(target);
      if (!res?.ok) {
        teardown();
        setState({ status: 'idle', target: null, room: null, me: null, error: res?.error ?? 'unknown' });
        return res;
      }
      r.me = res.me;
      r.room = res.room;
      setMutedState(false);
      setState({ status: 'connected', target: res.target, room: res.room, me: res.me, error: null });
      tone(r.ctx, [392, 523, 659], { gain: 0.06 });
      refreshDevices();
      refreshRooms();
      return res;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [r, getMic, leave, teardown, refreshDevices, refreshRooms],
  );

  const setMuted = useCallback(
    (m) => {
      const next = typeof m === 'boolean' ? m : !muted;
      r.local?.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      setMutedState(next);
      if (!next) setDeafened(false);
      api()?.setMuted(next);
    },
    [muted, r],
  );

  const toggleDeafen = useCallback(() => {
    const next = !deafened;
    setDeafened(next);
    // Sağırken mikrofon da kapanır (Discord gibi)
    r.local?.getAudioTracks().forEach((t) => {
      t.enabled = !next && !muted;
    });
    if (next && !muted) api()?.setMuted(true);
    if (!next && !muted) api()?.setMuted(false);
  }, [deafened, muted, r]);

  const setPeerVolume = useCallback(
    (id, volume) => {
      const v = Math.min(200, Math.max(0, Math.round(volume)));
      const p = r.pcs.get(id);
      if (p?.gain) p.gain.gain.value = v / 100;
      setSettings((s) => ({ ...s, volumes: { ...s.volumes, [id]: v } }));
    },
    [r],
  );

  /** Mikrofon değişince bağlantıları koparmadan izi değiştir */
  const updateSettings = useCallback(
    async (patch) => {
      const next = { ...settings, ...patch };
      setSettings(next);
      if (!r.local || (patch.inputId === undefined && patch.noiseSuppression === undefined)) return;
      try {
        const stream = await getMic(next.inputId, next.noiseSuppression);
        const track = stream.getAudioTracks()[0];
        track.enabled = !muted && !deafened;
        for (const { pc } of r.pcs.values()) for (const sender of pc.getSenders()) if (sender.track?.kind === 'audio') await sender.replaceTrack(track);
        r.local.getTracks().forEach((t) => t.stop());
        r.local = stream;
        attachLocal(stream);
      } catch {
        setState((s) => ({ ...s, error: 'noMic' }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, r, getMic, muted, deafened],
  );

  // Oturum kapanınca odadan çık; uygulama açılırken eski oda kaldıysa kapat
  useEffect(() => {
    if (!signedIn && r.room) leave();
  }, [signedIn, r, leave]);
  useEffect(() => {
    api()
      ?.state()
      .then((s) => {
        if (s && s.status !== 'idle' && !r.room) api().leave();
      });
  }, [r]);

  const value = useMemo(
    () => ({
      available: Boolean(api()),
      ...state,
      muted,
      deafened,
      peers,
      speaking,
      rooms,
      settings,
      devices,
      join,
      leave,
      setMuted,
      toggleDeafen,
      setPeerVolume,
      updateSettings,
      refreshDevices,
      refreshRooms,
      clearError: () => setState((s) => ({ ...s, error: null })),
      playRing: () => tone(audioCtx(), [784, 988, 784, 988], { gain: 0.05, step: 0.12, type: 'triangle' }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, muted, deafened, peers, speaking, rooms, settings, devices, join, leave, setMuted, toggleDeafen, setPeerVolume, updateSettings, refreshDevices, refreshRooms],
  );

  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
}

/** Hedefin oda adı (ana süreçle aynı biçim) */
export function roomKey(target, me) {
  if (!target) return null;
  if (target.type === 'squad') return `voice:sq:${target.squadId}`;
  if (target.type === 'dm' && me) return `voice:dm:${[me, target.friendId].sort().join(':')}`;
  return null;
}
