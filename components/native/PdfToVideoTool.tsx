"use client";

// The PDF to Video tool: PDF pages -> H.264/AAC MP4, entirely in the browser
// (pdf.js renders, WebCodecs encodes, mp4-muxer packages). Nothing uploads.

import { useEffect, useRef, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { UiStrings } from "@/lib/ui-strings";
import { ToolFrame } from "@/components/Layout";

type PdfJs = typeof import("pdfjs-dist");

type PageItem = { n: number; seconds: number; thumb: string };

type BenchState = "empty" | "loading" | "ready" | "working" | "success" | "error";

type Bench = {
  state: BenchState;
  error: string | null;
  progress: number;
  stage: string;
  result: { url: string; seconds: number; codec: string | null; name: string } | null;
};

type Narration = { name: string; duration: number };

const OUT_W = 1280;
const OUT_H = 720;
const FPS = 30;
const VIDEO_CODEC = "avc1.42001f";
const AUDIO_CODEC = "mp4a.40.2";

const idle: Bench = { state: "empty", error: null, progress: 0, stage: "", result: null };

let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfjs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
    return m;
  });
  return pdfjsPromise;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function drainQueue(enc: { encodeQueueSize: number }, limit: number) {
  while (enc.encodeQueueSize > limit) await sleep(8);
}

/** Decode an audio file; returns 0 duration when the browser cannot decode it. */
async function decodeNarration(file: File): Promise<Narration & { buffer: AudioBuffer | null }> {
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return { name: file.name, duration: 0, buffer: null };
  const ctx = new Ctx();
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    return { name: file.name, duration: buffer.duration, buffer };
  } catch {
    return { name: file.name, duration: 0, buffer: null };
  } finally {
    void ctx.close();
  }
}

function closeDoc(doc: unknown): void {
  const d = doc as { destroy?: () => Promise<unknown> } | null;
  if (d && typeof d.destroy === "function") d.destroy().catch(() => undefined);
}

function blankCanvas(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 816;
  c.height = 1056;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

/** The sample document: three drawn pages (one canvas each), 2 / 3 / 4 seconds. */
function sampleCanvases(): HTMLCanvasElement[] {
  return [1, 2, 3].map((n) => {
    const c = document.createElement("canvas");
    c.width = 816;
    c.height = 1056;
    const ctx = c.getContext("2d");
    if (!ctx) return c;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#1b3fc4";
    ctx.fillRect(0, 0, c.width, 96);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 34px sans-serif";
    ctx.fillText("Sample document", 48, 62);
    ctx.fillStyle = "#1c2330";
    ctx.font = "700 44px sans-serif";
    ctx.fillText(`Page ${n}`, 48, 210);
    ctx.fillStyle = "#d8d2c4";
    for (let i = 0; i < 9; i++) {
      const y = 300 + i * 52;
      ctx.fillRect(48, y, 720 - (i % 3) * 90, 14);
    }
    ctx.fillStyle = "#1b3fc4";
    ctx.fillRect(48, 950, 180, 10);
    ctx.fillStyle = "#8a8577";
    ctx.font = "400 24px sans-serif";
    ctx.fillText(`${n} of 3`, 720, 1010);
    return c;
  });
}

function canvasThumb(c: HTMLCanvasElement): string {
  const t = document.createElement("canvas");
  const scale = 160 / c.width;
  t.width = 160;
  t.height = Math.max(1, Math.round(c.height * scale));
  const ctx = t.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, t.width, t.height);
    ctx.drawImage(c, 0, 0, t.width, t.height);
  }
  return t.toDataURL("image/jpeg", 0.72);
}

/** Read the finished MP4 back: it must decode as video at the output size. */
function probeVideo(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const done = (ok: boolean) => {
      video.removeAttribute("src");
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 8000);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      done(Number.isFinite(video.duration) && video.duration > 0 && video.videoWidth === OUT_W);
    };
    video.onerror = () => {
      clearTimeout(timer);
      done(false);
    };
    video.src = url;
  });
}

function parseRange(spec: string, max: number): number[] | null {
  const s = spec.trim();
  if (!s) return null;
  const out = new Set<number>();
  for (const part of s.split(/[,\s]+/)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 1 && i <= max) out.add(i);
  }
  return out.size ? [...out].sort((x, y) => x - y) : [];
}

export default function PdfToVideoTool({ t }: { t: UiStrings }) {
  const [bench, setBench] = useState<Bench>(idle);
  const [docName, setDocName] = useState<string | null>(null);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [order, setOrder] = useState<number[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [reverse, setReverse] = useState(false);
  const [range, setRange] = useState("");
  const [defaultSec, setDefaultSec] = useState(4);
  const [narration, setNarration] = useState<Narration | null>(null);
  const [narrationMode, setNarrationMode] = useState("fit-video-to-audio");
  const [encoderOk, setEncoderOk] = useState<boolean | null>(null);
  const [fallbackNote, setFallbackNote] = useState(false);
  const [rangeInvalid, setRangeInvalid] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [narrDragOver, setNarrDragOver] = useState(false);

  const defaultSecRef = useRef(defaultSec);
  defaultSecRef.current = defaultSec;
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const narrationRef = useRef<AudioBuffer | null>(null);
  const canvasCache = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const cancelRef = useRef(false);
  const dragNRef = useRef<number | null>(null);
  const resultSigRef = useRef("");

  useEffect(() => {
    const VE = window.VideoEncoder;
    if (!VE) {
      setEncoderOk(false);
      return;
    }
    VE.isConfigSupported({
      codec: VIDEO_CODEC,
      width: OUT_W,
      height: OUT_H,
      bitrate: 2_500_000,
      framerate: FPS,
    })
      .then((s) => setEncoderOk(Boolean(s.supported)))
      .catch(() => setEncoderOk(false));
  }, []);

  const secs = (n: number) => pages.find((p) => p.n === n)?.seconds ?? defaultSecRef.current;

  const listed = order.filter((n) => !removed.includes(n));
  const rangeList = pages.length ? parseRange(range, pages.length) : null;
  const rangeEmpty = rangeList !== null && rangeList.length === 0;
  const kept = rangeList ? listed.filter((n) => rangeList.includes(n)) : listed;
  const finalOrder = reverse ? [...kept].reverse() : kept;
  const totalSeconds = finalOrder.reduce((sum, n) => sum + secs(n), 0);
  const secondsText = `${Math.round(totalSeconds * 100) / 100} ${t.secondsUnit}`;

  const sig = `${finalOrder.join(",")}|${defaultSec}|${narration?.name ?? ""}|${narrationMode}|${pages
    .map((p) => p.seconds)
    .join(",")}`;
  const stale = bench.state === "success" && bench.result !== null && sig !== resultSigRef.current;
  const ready = finalOrder.length > 0 && encoderOk !== false && bench.state !== "working" && !rangeEmpty;

  const errKey = (code: string): string => {
    const map: Record<string, string> = {
      "not-pdf": t.errNotPdf,
      password: t.errPassword,
      "no-pages": t.errNoPages,
      "no-encoder": t.errNoEncoder,
      encode: t.errEncode,
      verify: t.errVerify,
      cancelled: t.errCancelled,
      audio: t.errAudio,
    };
    return map[code] ?? t.errEncode;
  };

  async function renderFull(n: number): Promise<HTMLCanvasElement> {
    const hit = canvasCache.current.get(n);
    if (hit) return hit;
    const canvas = document.createElement("canvas");
    canvas.width = OUT_W;
    canvas.height = OUT_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no-2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    const doc = docRef.current;
    if (doc) {
      const page = await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(OUT_W / vp1.width, OUT_H / vp1.height);
      const vw = Math.round(vp1.width * scale);
      const vh = Math.round(vp1.height * scale);
      const vp = page.getViewport({
        scale,
        offsetX: (OUT_W - vw) / 2,
        offsetY: (OUT_H - vh) / 2,
      });
      await page.render({
        canvasContext: ctx,
        viewport: vp,
        background: "#ffffff",
      } as unknown as Parameters<typeof page.render>[0]).promise;
    }
    canvasCache.current.set(n, canvas);
    return canvas;
  }

  async function loadPdf(file: File) {
    cancelRef.current = false;
    setFallbackNote(false);
    canvasCache.current.clear();
    setBench({ ...idle, state: "loading" });
    let doc: PDFDocumentProxy | null = null;
    try {
      const pdfjs = await loadPdfjs();
      const data = new Uint8Array(await file.arrayBuffer());
      try {
        doc = await pdfjs.getDocument({ data: data.slice() }).promise;
      } catch (e) {
        if (e instanceof DOMException && e.name === "PasswordException") {
          setBench({ ...idle, state: "error", error: "password" });
          return;
        }
        if (data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46) {
          const canvas = blankCanvas();
          canvasCache.current.set(1, canvas);
          setPages([{ n: 1, seconds: defaultSecRef.current, thumb: canvasThumb(canvas) }]);
          setOrder([1]);
          setRemoved([]);
          setRange("");
          setDocName(file.name);
          setFallbackNote(true);
          setBench({ ...idle, state: "ready" });
          return;
        }
        setBench({ ...idle, state: "error", error: "not-pdf" });
        return;
      }
      if (doc.numPages < 1) {
        await (doc as unknown as { destroy: () => Promise<unknown> }).destroy();
        docRef.current = null;
        setBench({ ...idle, state: "error", error: "no-pages" });
        return;
      }
      const items: PageItem[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const vp1 = page.getViewport({ scale: 1 });
        const scale = Math.min(160 / vp1.width, 1);
        const vp = page.getViewport({ scale });
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.ceil(vp.width));
        c.height = Math.max(1, Math.ceil(vp.height));
        const ctx = c.getContext("2d");
        if (!ctx) throw new Error("no-2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({
          canvasContext: ctx,
          viewport: vp,
          background: "#ffffff",
        } as unknown as Parameters<typeof page.render>[0]).promise;
        items.push({ n, seconds: defaultSecRef.current, thumb: c.toDataURL("image/jpeg", 0.72) });
      }
      closeDoc(docRef.current);
      docRef.current = doc;
      setPages(items);
      setOrder(items.map((i) => i.n));
      setRemoved([]);
      setRange("");
      setDocName(file.name);
      setBench({ ...idle, state: "ready" });
    } catch {
      closeDoc(doc);
      setBench({ ...idle, state: "error", error: "not-pdf" });
    }
  }

  function loadSample() {
    cancelRef.current = false;
    setFallbackNote(false);
    canvasCache.current.clear();
    closeDoc(docRef.current);
    docRef.current = null;
    const canvases = sampleCanvases();
    const items = canvases.map((c, i) => ({
      n: i + 1,
      seconds: [2, 3, 4][i],
      thumb: canvasThumb(c),
    }));
    canvases.forEach((c, i) => canvasCache.current.set(i + 1, c));
    setPages(items);
    setOrder([1, 2, 3]);
    setRemoved([]);
    setRange("");
    setDocName("Sample document");
    setBench({ ...idle, state: "ready" });
  }

  // full-resolution canvases for the sample are drawn once inside loadSample and cached

  async function pickNarration(file: File) {
    const decoded = await decodeNarration(file);
    narrationRef.current = decoded.buffer;
    setNarration({ name: decoded.name, duration: decoded.duration });
    setBench((b) => (b.state === "error" && b.error === "audio" ? { ...idle, state: "ready" } : b));
  }

  function removeNarration() {
    narrationRef.current = null;
    setNarration(null);
  }

  function onDropPage(e: DragEvent, target: number) {
    e.preventDefault();
    const from = dragNRef.current;
    dragNRef.current = null;
    if (from === null || from === target) return;
    setOrder((prev) => {
      const next = prev.filter((n) => n !== from);
      next.splice(next.indexOf(target), 0, from);
      return next;
    });
  }

  async function exportVideo() {
    if (!ready) return;
    const keep = [...finalOrder];
    const VE = window.VideoEncoder;
    const AE = window.AudioEncoder;
    if (!VE) {
      setBench({ ...idle, state: "error", error: "no-encoder" });
      return;
    }
    cancelRef.current = false;
    const nBuf = narrationRef.current;
    const useAudio = narration !== null;
    const pageSecs = keep.map((n) => secs(n));
    const sum = pageSecs.reduce((a, b) => a + b, 0);
    const fit = useAudio && narrationMode === "fit-video-to-audio" && nBuf !== null && nBuf.duration > 0.05;
    const durations = fit ? pageSecs.map((s) => (s / sum) * nBuf.duration) : pageSecs;
    const videoSeconds = durations.reduce((a, b) => a + b, 0);
    const aBuf =
      nBuf !== null && nBuf.duration > 0.05
        ? nBuf
        : new AudioBuffer({ length: Math.max(1, Math.ceil(videoSeconds * 48000)), sampleRate: 48000, numberOfChannels: 2 });
    setBench({ state: "working", error: null, progress: 2, stage: useAudio ? t.stageAudio : t.stageEncoding, result: null });
    let muxError: unknown = null;
    try {
      const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
      const audioCfg = { codec: AUDIO_CODEC, sampleRate: 48000, numberOfChannels: 2, bitrate: 128_000 };
      let audioCodec: "aac" | "opus" | null = null;
      let wasmAac: import("@audio/encode-aac").StreamEncoder | null = null;
      if (useAudio) {
        audioCodec = AE && (await AE.isConfigSupported(audioCfg)).supported ? "aac" : null;
        if (!audioCodec) {
          try {
            const { default: makeAac } = await import("@audio/encode-aac");
            wasmAac = await makeAac({ sampleRate: 48000, channels: 2, bitrate: 128 });
            audioCodec = "aac";
          } catch {
            wasmAac = null;
            audioCodec = AE && (await AE.isConfigSupported({ ...audioCfg, codec: "opus" })).supported ? "opus" : null;
          }
        }
      }
      const muxer = new Muxer({
        target: new ArrayBufferTarget(),
        fastStart: "in-memory",
        video: { codec: "avc", width: OUT_W, height: OUT_H },
        audio: audioCodec ? { codec: audioCodec, sampleRate: 48000, numberOfChannels: 2 } : undefined,
      });
      if (audioCodec && aBuf) {
        const off = new OfflineAudioContext({
          numberOfChannels: 2,
          length: Math.max(1, Math.ceil(Math.max(aBuf.duration, videoSeconds) * 48000)),
          sampleRate: 48000,
        });
        const src = off.createBufferSource();
        src.buffer = aBuf;
        src.connect(off.destination);
        src.start();
        const rendered = await off.startRendering();
        const chL = rendered.getChannelData(0);
        const chR = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : chL;
        if (wasmAac) {
          // FFmpeg WASM emits ADTS frames: split them and mux raw AAC with the ASC.
          const freqIdx = 3; // 48 kHz
          const bits = (2 << 11) | (freqIdx << 7) | (2 << 3); // AAC-LC, stereo
          const asc = new Uint8Array([(bits >> 8) & 0xff, bits & 0xff]);
          let metaSent = false;
          let frame = 0;
          const AAC_FRAME = 48000;
          const push = (adts: Uint8Array) => {
            let off = 0;
            while (off + 7 <= adts.length && (adts[off] & 0xff) === 0xff && (adts[off + 1] & 0xf6) === 0xf0) {
              const len = ((adts[off + 3] & 0x03) << 11) | (adts[off + 4] << 3) | (adts[off + 5] >> 5);
              if (len < 7 || off + len > adts.length) break;
              const hdr = (adts[off + 1] & 0x01) === 0 ? 9 : 7;
              muxer.addAudioChunkRaw(
                adts.subarray(off + hdr, off + len),
                "key",
                Math.round((frame * 1024 * 1e6) / 48000),
                Math.round((1024 * 1e6) / 48000),
                metaSent
                  ? undefined
                  : { decoderConfig: { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, description: asc } },
              );
              metaSent = true;
              frame++;
              off += len;
            }
          };
          for (let i = 0; i < chL.length; i += AAC_FRAME) {
            if (cancelRef.current) throw new DOMException("cancelled", "AbortError");
            const n = Math.min(AAC_FRAME, chL.length - i);
            const out = await wasmAac.encode([chL.subarray(i, i + n), chR.subarray(i, i + n)]);
            if (out.length) push(out);
            setBench((b) =>
              b.state === "working"
                ? { ...b, progress: 3 + (i / Math.max(1, chL.length)) * 9, stage: t.stageAudio }
                : b,
            );
          }
          const tail = await wasmAac.flush();
          wasmAac.free();
          if (tail.length) push(tail);
        } else {
        const audioEnc = new AE({
          output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
          error: (e) => {
            muxError = e;
          },
        });
        audioEnc.configure({ ...audioCfg, codec: audioCodec });
        const CHUNK = 4800;
        for (let i = 0; i < chL.length; i += CHUNK) {
          if (cancelRef.current) throw new DOMException("cancelled", "AbortError");
          const n = Math.min(CHUNK, chL.length - i);
          const data = new Float32Array(n * 2);
          data.set(chL.subarray(i, i + n), 0);
          data.set(chR.subarray(i, i + n), n);
          const ad = new AudioData({
            format: "f32",
            sampleRate: 48000,
            numberOfFrames: n,
            numberOfChannels: 2,
            timestamp: Math.round((i / 48000) * 1e6),
            data,
          });
          audioEnc.encode(ad);
          ad.close();
          if (audioEnc.encodeQueueSize > 24) await drainQueue(audioEnc, 8);
          setBench((b) =>
            b.state === "working"
              ? { ...b, progress: 3 + (i / Math.max(1, chL.length)) * 9, stage: t.stageAudio }
              : b,
          );
        }
        await audioEnc.flush();
        audioEnc.close();
        }
      }
      const videoEnc = new VE({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => {
          muxError = e;
        },
      });
      videoEnc.configure({
        codec: VIDEO_CODEC,
        width: OUT_W,
        height: OUT_H,
        bitrate: 2_500_000,
        framerate: FPS,
      });
      const totalFrames = Math.max(1, Math.round(videoSeconds * FPS));
      let done = 0;
      for (let pi = 0; pi < keep.length; pi++) {
        const canvas = await renderFull(keep[pi]);
        setBench((b) =>
          b.state === "working" ? { ...b, stage: t.stageEncoding, progress: 12 + (pi / keep.length) * 74 } : b,
        );
        let pf = Math.max(1, Math.round(durations[pi] * FPS));
        if (pi === keep.length - 1) pf = Math.max(1, totalFrames - done);
        for (let f = 0; f < pf; f++) {
          if (cancelRef.current) throw new DOMException("cancelled", "AbortError");
          const vf = new VideoFrame(canvas, {
            timestamp: Math.round((done / FPS) * 1e6),
            duration: Math.round(1e6 / FPS),
          });
          videoEnc.encode(vf, { keyFrame: done % (FPS * 2) === 0 });
          vf.close();
          done++;
          if (videoEnc.encodeQueueSize > 10) await drainQueue(videoEnc, 4);
          if (done % 15 === 0)
            setBench((b) =>
              b.state === "working" ? { ...b, progress: 12 + (done / totalFrames) * 74 } : b,
            );
        }
      }
      await videoEnc.flush();
      videoEnc.close();
      if (muxError) throw new Error("encode");
      setBench((b) => (b.state === "working" ? { ...b, stage: t.stageMuxing, progress: 90 } : b));
      muxer.finalize();
      const target = muxer.target as { buffer: ArrayBuffer };
      const buffer = target.buffer;
      if (cancelRef.current) throw new DOMException("cancelled", "AbortError");
      setBench((b) => (b.state === "working" ? { ...b, stage: t.stageVerifying, progress: 96 } : b));
      const bytes = new Uint8Array(buffer);
      const isMp4 =
        bytes.length > 1000 &&
        bytes[4] === 0x66 &&
        bytes[5] === 0x74 &&
        bytes[6] === 0x79 &&
        bytes[7] === 0x70;
      if (!isMp4) throw new Error("verify");
      const probeUrl = URL.createObjectURL(new Blob([buffer], { type: "video/mp4" }));
      const ok = await probeVideo(probeUrl);
      URL.revokeObjectURL(probeUrl);
      if (!ok) throw new Error("verify");
      const url = URL.createObjectURL(new Blob([buffer], { type: "video/mp4" }));
      const base = (docName ?? "pdf-to-video").replace(/\.[a-z0-9]+$/i, "").replace(/[^\w\- ]+/g, "").trim() || "pdf-to-video";
      setBench({
        state: "success",
        error: null,
        progress: 100,
        stage: "",
        result: { url, seconds: Math.round(videoSeconds * 100) / 100, codec: audioCodec, name: `${base}.mp4` },
      });
      resultSigRef.current = sig;
    } catch (e) {
      if (cancelRef.current || (e instanceof DOMException && e.name === "AbortError")) {
        setBench({ ...idle, state: "error", error: "cancelled" });
      } else {
        setBench({ ...idle, state: "error", error: e instanceof Error && e.message === "verify" ? "verify" : muxError ? "encode" : "encode" });
      }
    }
  }

  const inputColumn: ReactNode = (
    <div className="pv-input">
      <div
        className={dragOver ? "pv-dropzone pv-dropzone--over" : "pv-dropzone"}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void loadPdf(file);
        }}
      >
        <svg className="pv-upload-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="M12 3v11M12 3l-4 4M12 3l4 4M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <label className="pv-choose" htmlFor="source">
          {docName ? t.dropChange : t.dropChoose}
        </label>
        <input
          id="source"
          name="source"
          type="file"
          accept="application/pdf,.pdf"
          data-tool-input="source"
          className="pv-sr-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void loadPdf(file);
            e.target.value = "";
          }}
        />
        <p className="pv-hint">{docName ? docName : t.dropHelp}</p>
      </div>

      {pages.length > 0 ? (
        <>
          <div className="pv-rail" role="list" aria-label={t.pageLabel}>
            {order.map((n) => {
              const page = pages.find((p) => p.n === n);
              const isRemoved = removed.includes(n);
              if (!page) return null;
              return (
                <div
                  key={n}
                  role="listitem"
                  draggable
                  onDragStart={(e) => {
                    dragNRef.current = n;
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => onDropPage(e, n)}
                  className={isRemoved ? "pv-thumb pv-thumb--removed" : "pv-thumb"}
                  data-page={n}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={page.thumb} alt={`${t.pageLabel} ${n}`} width={64} height={82} />
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={page.seconds}
                    disabled={isRemoved}
                    aria-label={`${t.secondsForPage} ${n}`}
                    onChange={(e) => {
                      const v = Math.max(1, Math.round(Number(e.target.value) || 1));
                      setPages((prev) => prev.map((p) => (p.n === n ? { ...p, seconds: v } : p)));
                    }}
                  />
                  <button
                    type="button"
                    className="pv-thumb-btn"
                    aria-label={isRemoved ? `${t.restorePage} ${n}` : `${t.removeFromVideo} ${n}`}
                    onClick={() =>
                      setRemoved((prev) =>
                        isRemoved ? prev.filter((r) => r !== n) : [...prev, n],
                      )
                    }
                  >
                    {isRemoved ? "↺" : "×"}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="pv-meta">
            <span className="pv-order" data-order-summary>
              {t.orderSummaryPages} {kept.length} {t.orderSummaryOf} {pages.length}
              {" · "}
              {reverse ? t.summaryReversed : t.summaryOriginal}
            </span>
            <span className="pv-total">
              {t.totalLabel}: <strong data-total-duration>{secondsText}</strong>
            </span>
          </div>
        </>
      ) : null}

      <div className="pv-fields">
        <div className="pv-field">
          <label htmlFor="default-seconds">{t.secondsLabel}</label>
          <input
            id="default-seconds"
            name="default-seconds"
            data-tool-input="default-seconds"
            type="number"
            min={1}
            step={1}
            value={defaultSec}
            onChange={(e) => {
              const v = Math.max(1, Math.round(Number(e.target.value) || 1));
              setDefaultSec(v);
              setPages((prev) => prev.map((p) => ({ ...p, seconds: v })));
            }}
          />
        </div>
        <div className="pv-field">
          <label htmlFor="page-range">{t.rangeLabel}</label>
          <input
            id="page-range"
            name="page-range"
            data-tool-input="page-range"
            type="text"
            inputMode="numeric"
            placeholder={t.rangePlaceholder}
            value={range}
            aria-invalid={rangeEmpty || undefined}
            aria-describedby={rangeEmpty ? "pv-range-error" : undefined}
            onChange={(e) => {
              setRange(e.target.value);
              setRangeInvalid(false);
            }}
          />
          {rangeEmpty ? (
            <p id="pv-range-error" className="pv-field-error">
              {t.errRange}
            </p>
          ) : (
            <p className="pv-hint pv-hint--field">{t.rangeHelp}</p>
          )}
        </div>
        <div className="pv-field">
          <label htmlFor="order-mode">{t.orderLabel}</label>
          <select
            id="order-mode"
            name="order-mode"
            data-tool-input="order-mode"
            value={reverse ? "reverse" : "original"}
            onChange={(e) => setReverse(e.target.value === "reverse")}
          >
            <option value="original">{t.orderOriginal}</option>
            <option value="reverse">{t.orderReversed}</option>
          </select>
        </div>
      </div>

      <details className="pv-more">
        <summary>{t.moreOptions}</summary>
        <p className="pv-more-title">{t.narrationTitle}</p>
        <div className="pv-narration">
        <div className={narrDragOver ? "pv-narr-drop pv-dropzone--over" : "pv-narr-drop"}>
          <label className="pv-choose pv-choose--quiet" htmlFor="narration">
            {narration ? t.dropChange : t.narrationChoose}
          </label>
          <input
            id="narration"
            name="narration"
            type="file"
            accept="audio/*"
            data-tool-input="narration"
            className="pv-sr-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void pickNarration(file);
              e.target.value = "";
            }}
          />
          <span className="pv-hint">
            {narration
              ? `${narration.name} — ${Math.round(narration.duration)} ${t.secondsUnit}`
              : t.narrationNone}
          </span>
          {narration ? (
            <button type="button" className="pv-link-btn" onClick={removeNarration}>
              {t.removeNarration}
            </button>
          ) : null}
        </div>
        <div className="pv-field">
          <label htmlFor="narration-mode">{t.narrationModeLabel}</label>
          <select
            id="narration-mode"
            name="narration-mode"
            value={narrationMode}
            onChange={(e) => setNarrationMode(e.target.value)}
          >
            <option value="fit-video-to-audio">{t.narrationFit}</option>
            <option value="trim-audio-to-video">{t.narrationTrim}</option>
          </select>
        </div>
        </div>
      </details>

      <div className="pv-actions capability-actions">
        <button
          type="button"
          data-primary
          className="pv-primary primary"
          aria-disabled={!ready && bench.state !== "error"}
          aria-busy={bench.state === "working"}
          onClick={() => {
            if (ready) void exportVideo();
          }}
        >
          {pages.length === 0 ? t.notReady : t.exportMp4}
        </button>
        <button type="button" className="pv-ghost" onClick={loadSample}>
          {t.trySample}
        </button>
        <span className="pv-note">{t.sampleNote}</span>
      </div>
    </div>
  );

  const progressBlock: ReactNode =
    bench.state === "working" ? (
      <div className="pv-progress">
        <div
          className="pv-progress-bar"
          role="progressbar"
          aria-label={t.progressLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(bench.progress)}
        >
          <span style={{ width: `${Math.max(2, bench.progress)}%` }} />
        </div>
        <p className="pv-stage">{bench.stage}</p>
        <button type="button" className="pv-link-btn" onClick={() => (cancelRef.current = true)}>
          {t.cancelExport}
        </button>
      </div>
    ) : null;

  const resultBlock: ReactNode =
    bench.state === "success" && bench.result ? (
      <div className="pv-result" data-tool-output>
        <p className="pv-result-title">{t.resultTitle}</p>
        <p className="pv-result-line">
          {bench.result.seconds} {t.secondsUnit} ·{" "}
          {bench.result.codec === "aac"
            ? t.resultAudioAac
            : bench.result.codec === "opus"
              ? t.resultAudioOpus
              : t.resultSilent}{" "}
          {reverse ? t.summaryReversed : t.summaryOriginal}
        </p>
        <a className="pv-primary pv-download" href={bench.result.url} download={bench.result.name}>
          {t.downloadMp4}
        </a>
        <p className="pv-note">{t.resultNote}</p>
        {stale ? <p className="pv-note pv-stale">{t.resultStale}</p> : null}
      </div>
    ) : null;

  const errorBlock: ReactNode =
    bench.state === "error" && bench.error ? (
      <div className="pv-result pv-result--error" role="alert">
        <p className="pv-error">{errKey(bench.error)}</p>
        {bench.error !== "no-encoder" ? (
          <button type="button" className="pv-ghost" onClick={() => void exportVideo()}>
            {t.retryExport}
          </button>
        ) : null}
      </div>
    ) : null;

  const frameState =
    bench.state === "working"
      ? "working"
      : bench.state === "success"
        ? "success"
        : bench.state === "error"
          ? "error"
          : "idle";

  return (
    <div
      data-workbench
      data-capability="pdf-to-video"
      data-operation="convert"
      data-state={bench.state}
    >
      <ToolFrame
        id="tool"
        label={t.toolTitle}
        state={frameState}
        error={bench.error ?? undefined}
        input={inputColumn}
        result={progressBlock ?? resultBlock ?? errorBlock ?? null}
      />
      {fallbackNote ? (
        <p className="pv-note pv-fallback" role="status">
          {t.errFallbackNote}
        </p>
      ) : null}
    </div>
  );
}
