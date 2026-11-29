import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Download, LoaderCircle, Pause, Play } from "lucide-react";
import { duration } from "../../format.js";

const BARS = 420;
const NO_MARKERS = [];

function peaks(buffer) {
  const lanes = [];
  for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel++) {
    const data = buffer.getChannelData(channel);
    const size = Math.max(1, Math.floor(data.length / BARS));
    const lane = new Float32Array(BARS);
    for (let bar = 0; bar < BARS; bar++) {
      let max = 0;
      const end = Math.min(data.length, (bar + 1) * size);
      for (let i = bar * size; i < end; i += 4) max = Math.max(max, Math.abs(data[i]));
      lane[bar] = max;
    }
    lanes.push(lane);
  }
  const loudest = Math.max(0.05, ...lanes.map((lane) => Math.max(...lane)));
  return lanes.map((lane) => lane.map((value) => Math.sqrt(value / loudest)));
}

function draw(canvas, lanes, progress, markers) {
  const dpr = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();
  if (canvas.width !== Math.round(width * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  // The theme's colours (Admin sets them as hex on the page): agent in the accent, guest in the highlight.
  const theme = getComputedStyle(document.documentElement);
  const accent = theme.getPropertyValue("--accent").trim() || "#23426b";
  const highlight = theme.getPropertyValue("--gold").trim() || "#a8864a";
  const g = canvas.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, width, height);
  const mid = height / 2;
  const step = width / BARS;
  const barWidth = Math.max(1, step * 0.62);
  const [agent, guest = agent] = lanes;
  for (let bar = 0; bar < BARS; bar++) {
    const x = bar * step;
    const played = bar / BARS <= progress;
    g.fillStyle = played ? accent : `${accent}47`;
    const up = Math.max(1, agent[bar] * (mid - 6));
    g.fillRect(x, mid - up - 1, barWidth, up);
    g.fillStyle = played ? highlight : `${highlight}4d`;
    const down = Math.max(1, guest[bar] * (mid - 6));
    g.fillRect(x, mid + 1, barWidth, down);
  }
  g.fillStyle = "rgba(11,21,38,0.12)";
  g.fillRect(0, mid - 0.5, width, 1);
  for (const marker of markers) {
    g.fillStyle = marker.role === "agent" ? accent : marker.role === "participant" ? "#6b7483" : highlight;
    g.beginPath();
    g.arc(marker.ratio * width, marker.role === "agent" ? 4 : height - 4, 2.5, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = "#0b1526";
  g.fillRect(Math.min(width - 2, progress * width), 0, 2, height);
}

/** Stereo recording player. ref exposes seek(seconds); onTime reports the playhead (~6x per second); `autoPlay` starts it once loaded. */
export default function WaveformPlayer({ ref, recording, markers = NO_MARKERS, onTime, autoPlay = false, rightLabel = "Guest" }) {
  const [buffer, setBuffer] = useState(null);
  const [error, setError] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const canvas = useRef(null);
  const audio = useRef({ context: null, source: null, startedAt: 0, offset: 0, lanes: null });

  useEffect(() => {
    let cancelled = false;
    const context = new AudioContext();
    audio.current = { context, source: null, startedAt: 0, offset: 0, lanes: null };
    setBuffer(null);
    setError(null);
    setPlaying(false);
    setPosition(0);
    fetch(recording.url)
      .then((response) => {
        if (!response.ok) throw new Error(response.status === 404 ? "The recording is no longer available" : "The recording could not be loaded just now");
        return response.arrayBuffer();
      })
      .then((data) => context.decodeAudioData(data))
      .then((decoded) => {
        if (cancelled) return;
        audio.current.lanes = peaks(decoded);
        setBuffer(decoded);
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
      try {
        audio.current.source?.stop();
      } catch {
        // already stopped
      }
      context.close().catch(() => {});
    };
  }, [recording.url]);

  const now = useCallback(() => {
    const a = audio.current;
    return a.source ? Math.min(buffer?.duration ?? 0, a.offset + (a.context.currentTime - a.startedAt)) : a.offset;
  }, [buffer]);

  const stopSource = () => {
    const a = audio.current;
    const source = a.source;
    a.source = null;
    try {
      source?.stop();
    } catch {
      // already stopped
    }
  };

  const play = useCallback(
    async (from) => {
      const a = audio.current;
      if (!buffer) return;
      await a.context.resume();
      stopSource();
      const start = from >= buffer.duration - 0.05 ? 0 : Math.max(0, from);
      const source = a.context.createBufferSource();
      source.buffer = buffer;
      source.connect(a.context.destination);
      source.onended = () => {
        if (a.source !== source) return;
        a.source = null;
        a.offset = buffer.duration;
        setPlaying(false);
        setPosition(buffer.duration);
      };
      source.start(0, start);
      Object.assign(a, { source, startedAt: a.context.currentTime, offset: start });
      setPlaying(true);
    },
    [buffer],
  );

  const pause = () => {
    const at = now();
    stopSource();
    audio.current.offset = at;
    setPlaying(false);
    setPosition(at);
  };

  useEffect(() => {
    if (autoPlay && buffer) play(0);
  }, [autoPlay, buffer, play]);

  const seek = useCallback(
    (seconds) => {
      if (!buffer) return;
      const target = Math.max(0, Math.min(buffer.duration, seconds));
      if (audio.current.source) play(target);
      else {
        audio.current.offset = target;
        setPosition(target);
      }
    },
    [buffer, play],
  );

  useImperativeHandle(ref, () => ({ seek, play: (from) => play(from ?? now()) }), [seek, play, now]);

  // Paint every frame while playing; report time to React only a few times per second.
  useEffect(() => {
    if (!buffer || !canvas.current) return;
    const ratios = markers.map((m) => ({ role: m.role, ratio: Math.min(1, Math.max(0, m.at / buffer.duration)) }));
    let frame;
    let lastReport = 0;
    const paint = (timestamp) => {
      const at = now();
      draw(canvas.current, audio.current.lanes, at / buffer.duration, ratios);
      if (timestamp - lastReport > 150) {
        lastReport = timestamp;
        onTime?.(at);
        if (audio.current.source) setPosition(at);
      }
      if (audio.current.source) frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    const onResize = () => requestAnimationFrame(paint);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [buffer, playing, position, markers, now, onTime]);

  const onCanvasClick = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    seek(((event.clientX - box.left) / box.width) * (buffer?.duration ?? 0));
  };

  return (
    <div className="player">
      <button type="button" className="play-button" disabled={!buffer} onClick={() => (playing ? pause() : play(now()))} aria-label={playing ? "Pause recording" : "Play recording"}>
        {!buffer && !error ? <LoaderCircle size={20} className="spin" /> : playing ? <Pause size={20} /> : <Play size={20} />}
      </button>
      <div className="wave">
        {error ? <div className="wave-error">{error}</div> : <canvas ref={canvas} className="wave-canvas" onClick={onCanvasClick} aria-label={`Recording waveform: AI agent above, ${rightLabel} below. Click to seek.`} />}
        <div className="wave-legend">
          <span className="legend-agent">AI agent · left channel</span>
          <span className="wave-time">
            {duration(Math.floor(position))} / {buffer ? duration(Math.round(buffer.duration)) : "--:--"}
          </span>
          <span className="legend-guest">{rightLabel} · right channel</span>
        </div>
      </div>
      <a className="icon-link" href={recording.url} download aria-label="Download recording" title={`Download recording (${recording.mimeType === "audio/wav" ? "WAV" : "WebM/Opus"}, stereo)`}>
        <Download size={18} />
      </a>
    </div>
  );
}
