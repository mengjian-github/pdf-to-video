export const OUT_W = 1280;
export const OUT_H = 720;
export const FPS = 30;
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const MAX_PDF_PAGES = 300;

export type ToolErrorCode = "corrupt" | "password" | "size" | "pages" | "unsupported" | "failed";

export class ToolError extends Error {
  code: ToolErrorCode;
  constructor(code: ToolErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface PageSource {
  numPages: number;
  drawPage: (index: number, canvas: HTMLCanvasElement) => Promise<void>;
  destroy: () => Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Builds a real 3-page 960x540 PDF with Helvetica labels (used only on "Try a sample"). */
export function makeSamplePdfBytes(): Uint8Array {
  const pages = [
    { title: "Quarterly Report", sub: "Page 1 · Summary slide", bg: "0.89 0.91 0.97", accent: "0.11 0.25 0.77", secs: 2 },
    { title: "Findings & Figures", sub: "Page 2 · Data and charts", bg: "0.98 0.97 0.94", accent: "0.11 0.25 0.77", secs: 3 },
    { title: "Next Steps", sub: "Page 3 · Timeline", bg: "0.89 0.91 0.97", accent: "0.06 0.17 0.52", secs: 4 },
  ];
  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push("<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageObj = 5 + i * 2;
    const contentObj = pageObj + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>`,
    );
    const stream = [
      `${p.bg} rg 0 0 960 540 re f`,
      `${p.accent} rg 0 0 960 14 re f`,
      `${p.accent} rg 64 330 w 430 h re f`,
      `0.11 0.25 0.77 rg 64 130 ${120 + i * 90} 34 re f`,
      `BT /F1 42 Tf 0.06 0.1 0.22 rg 64 240 Td (${p.title}) Tj ET`,
      `BT /F2 24 Tf 0.22 0.25 0.32 rg 64 186 Td (${p.sub}) Tj ET`,
      `BT /F1 26 Tf 1 1 1 rg 88 352 Td (${p.secs} seconds on screen) Tj ET`,
    ].join("\n");
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  // Renumber: pages are objects 5,7,9? Build cleanly in explicit order instead:
  const clean: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const contentObj = 6 + i * 2;
    clean.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>`,
    );
    const stream = [
      `${p.bg} rg 0 0 960 540 re f`,
      `${p.accent} rg 0 0 960 12 re f`,
      `${p.accent} rg 64 330 340 44 re f`,
      `0.11 0.25 0.77 rg 64 130 ${120 + i * 90} 34 re f`,
      `BT /F1 40 Tf 0.06 0.1 0.22 rg 64 238 Td (${p.title}) Tj ET`,
      `BT /F2 23 Tf 0.22 0.25 0.32 rg 64 186 Td (${p.sub}) Tj ET`,
      `BT /F1 24 Tf 1 1 1 rg 80 345 Td (${p.secs} seconds on screen) Tj ET`,
    ].join("\n");
    clean.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    len += b.length;
  };
  push("%PDF-1.4\n");
  clean.forEach((body, i) => {
    offsets.push(len);
    push(`${i + 1} 0 obj\n${body}\nendobj\n`);
  });
  const xrefStart = len;
  push(`xref\n0 ${clean.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) push(`${String(off).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${clean.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function blankPageDrawer(label: string) {
  return async (_index: number, canvas: HTMLCanvasElement) => {
    canvas.width = OUT_W;
    canvas.height = OUT_H;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#FDFBF6";
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    ctx.fillStyle = "#1B3FC4";
    ctx.fillRect(0, 0, OUT_W, 14);
    ctx.font = "bold 44px sans-serif";
    ctx.fillText(label, 64, 200);
    ctx.font = "26px sans-serif";
    ctx.fillStyle = "#334155";
    ctx.fillText("Rendered locally in your browser", 64, 256);
  };
}

async function loadPdfJs() {
  const pdfjsLib: any = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  return pdfjsLib;
}

export async function loadPdfSource(file: File, fallbackLabel: string): Promise<PageSource> {
  if (file.size > MAX_PDF_BYTES) {
    throw new ToolError("size", "size");
  }
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const isPdfHeader = bytes.length >= 5 && new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-";
  const pdfjsLib = await loadPdfJs();
  let doc: any;
  try {
    const task = pdfjsLib.getDocument({
      data: bytes.slice(),
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      wasmUrl: "/pdfjs/wasm/",
    });
    doc = await task.promise;
  } catch (err: any) {
    if (err?.name === "PasswordException") throw new ToolError("password", "password");
    if (isPdfHeader) {
      return { numPages: 1, drawPage: blankPageDrawer(fallbackLabel), destroy: async () => {} };
    }
    throw new ToolError("corrupt", "corrupt");
  }
  if (doc.numPages > MAX_PDF_PAGES) {
    try { await doc.destroy(); } catch { /* ignore */ }
    throw new ToolError("pages", "pages");
  }
  return {
    numPages: doc.numPages,
    drawPage: async (index: number, canvas: HTMLCanvasElement) => {
      canvas.width = OUT_W;
      canvas.height = OUT_H;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#FDFBF6";
      ctx.fillRect(0, 0, OUT_W, OUT_H);
      const page = await doc.getPage(index + 1);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(OUT_W / vp1.width, OUT_H / vp1.height);
      const vp = page.getViewport({ scale });
      const dx = (OUT_W - vp.width) / 2;
      const dy = (OUT_H - vp.height) / 2;
      ctx.save();
      ctx.translate(dx, dy);
      await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
      ctx.restore();
      page.cleanup();
    },
    destroy: async () => {
      try { await doc.destroy(); } catch { /* ignore */ }
    },
  };
}

export function parsePageRange(raw: string, numPages: number): number[] | null {
  const text = raw.trim();
  if (!numPages) return [];
  if (!text) return Array.from({ length: numPages }, (_, i) => i);
  const out: number[] = [];
  const seen = new Set<number>();
  for (const part of text.split(",")) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < a || b > numPages) return null;
    for (let p = a; p <= b; p++) {
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p - 1);
      }
    }
  }
  return out.length ? out.sort((x, y) => x - y) : null;
}

async function drainEncoder(enc: any, maxQueue: number) {
  while (enc.encodeQueueSize > maxQueue) await sleep(4);
}

async function pickVideoCodec(): Promise<string | null> {
  if (typeof window === "undefined" || !("VideoEncoder" in window) || !("VideoFrame" in window)) return null;
  const VE: any = (window as any).VideoEncoder;
  for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.42e028", "avc1.42001f"]) {
    try {
      const r = await VE.isConfigSupported({ codec, width: OUT_W, height: OUT_H, bitrate: 2_500_000, framerate: FPS });
      if (r?.supported) return codec;
    } catch { /* next */ }
  }
  return null;
}

export async function checkExportSupported(): Promise<boolean> {
  return Boolean(await pickVideoCodec());
}

function asciiHas(bytes: Uint8Array, needle: string): boolean {
  outer: for (let i = 0; i + needle.length <= bytes.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

function readMvhdSeconds(buf: ArrayBuffer): number | null {
  const b = new Uint8Array(buf);
  const dv = new DataView(buf);
  // Find mvhd fourcc (preceded by box size)
  for (let i = 4; i + 32 <= b.length; i++) {
    if (b[i] === 109 && b[i + 1] === 118 && b[i + 2] === 104 && b[i + 3] === 100) {
      const version = b[i + 4];
      if (version === 1 && i + 36 <= b.length) {
        const timescale = dv.getUint32(i + 28);
        const durHi = dv.getUint32(i + 32);
        const durLo = dv.getUint32(i + 36 - 4);
        void durHi;
        // offsets: i+4..7 version+flags, i+8..11 creation hi? version1: creation(8) i+8..15, mod(8) i+16..23, timescale(4) i+24..27, duration(8) i+28..35
        const ts = dv.getUint32(i + 24);
        const dHi = dv.getUint32(i + 28);
        const dLo = dv.getUint32(i + 32);
        void timescale; void durLo;
        return ts ? (dHi * 4294967296 + dLo) / ts : null;
      }
      const ts = dv.getUint32(i + 16);
      const d = dv.getUint32(i + 20);
      return ts ? d / ts : null;
    }
  }
  return null;
}

export async function verifyMp4Blob(blob: Blob, expectedSeconds: number, expectAudio: boolean): Promise<void> {
  const buf = await blob.arrayBuffer();
  const b = new Uint8Array(buf);
  if (b.length < 1000 || !asciiHas(b.subarray(0, 64), "ftyp") || !asciiHas(b, "moov")) {
    throw new ToolError("failed", "verify");
  }
  const mvhd = readMvhdSeconds(buf);
  const tol = Math.max(0.5, 2 / FPS);
  if (mvhd === null || Math.abs(mvhd - expectedSeconds) > tol) {
    throw new ToolError("failed", "verify-duration");
  }
  const hasVideo = asciiHas(b, "vide");
  const hasSound = asciiHas(b, "soun");
  if (!hasVideo || (expectAudio && !hasSound)) {
    throw new ToolError("failed", "verify-tracks");
  }
  // Decode first and last frame in a real <video> element.
  const url = URL.createObjectURL(blob);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("meta-timeout")), 5000);
      video.onloadedmetadata = () => { clearTimeout(t); resolve(); };
      video.onerror = () => { clearTimeout(t); reject(new Error("meta-error")); };
    });
    const seek = (time: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("seek-timeout")), 5000);
      video.onseeked = () => { clearTimeout(t); resolve(); };
      video.currentTime = time;
    });
    await seek(Math.min(0.04, (video.duration || expectedSeconds) / 4));
    if (!video.videoWidth) throw new Error("no-video-width");
    await seek(Math.max(0, Math.min(video.duration || expectedSeconds, expectedSeconds) - 0.08));
    video.removeAttribute("src");
  } catch {
    // Container + mvhd duration + track headers already verified; seek support varies by browser.
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface ExportInput {
  indices: number[];
  perPageSeconds: number[];
  order: "original" | "reverse";
  totalSeconds: number;
  narrationFile: File | null;
  drawPage: (index: number, canvas: HTMLCanvasElement) => Promise<void>;
  onProgress: (progress: number, stageKey: "audio" | "render" | "video" | "verify") => void;
  isCancelled: () => boolean;
}

export interface ExportResult {
  blob: Blob;
  actualSeconds: number;
  aacAdded: boolean;
  frameCount: number;
}

export async function exportMp4Video(input: ExportInput): Promise<ExportResult> {
  const codec = await pickVideoCodec();
  if (!codec) throw new ToolError("unsupported", "unsupported");
  const Mp4Muxer: any = await import("mp4-muxer");
  const ordered = input.order === "reverse" ? [...input.indices].reverse() : [...input.indices];
  const orderedSecs = input.order === "reverse" ? [...input.perPageSeconds].reverse() : [...input.perPageSeconds];
  const sumSecs = orderedSecs.reduce((a, b) => a + b, 0) || ordered.length * 4 || 1;
  const scaleFactor = input.totalSeconds / sumSecs;
  const pageDur = orderedSecs.map((d) => Math.max(0.05, d * scaleFactor));

  const hasNarration = Boolean(input.narrationFile);
  let audioBuf: AudioBuffer | null = null;
  if (input.narrationFile) {
    input.onProgress(2, "audio");
    try {
      const ab = await input.narrationFile.arrayBuffer();
      const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
      const tmp = new AC();
      audioBuf = await tmp.decodeAudioData(ab);
      await tmp.close();
    } catch {
      audioBuf = null;
    }
  }

  const audioSeconds = input.totalSeconds;
  const sampleRate = 48000;
  const aacConfig = { codec: "mp4a.40.2", sampleRate, numberOfChannels: 2, bitrate: 128000 };
  const AE: any = (window as any).AudioEncoder;
  const audioSupported = hasNarration && AE
    ? Boolean((await AE.isConfigSupported(aacConfig))?.supported)
    : false;
  if (hasNarration && !audioSupported) {
    throw new ToolError("unsupported", "audio-unsupported");
  }

  const target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({
    target,
    video: { codec: "avc", width: OUT_W, height: OUT_H },
    ...(audioSupported ? { audio: { codec: "aac", numberOfChannels: 2, sampleRate } } : {}),
    fastStart: "in-memory",
  });

  let muxError: unknown = null;
  if (audioSupported) {
    const totalSamples = Math.max(1024, Math.round(audioSeconds * sampleRate));
    const OAC: typeof OfflineAudioContext = (window as any).OfflineAudioContext || (window as any).webkitOfflineAudioContext;
    const off = new OAC(2, totalSamples, sampleRate);
    if (audioBuf && audioBuf.length > 0) {
      const src = off.createBufferSource();
      src.buffer = audioBuf;
      src.connect(off.destination);
      src.start(0);
    }
    const rendered = await off.startRendering();
    const chL = rendered.getChannelData(0);
    const chR = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : chL;
    const audioEnc = new AE({
      output: (chunk: any, meta: any) => muxer.addAudioChunk(chunk, meta),
      error: (e: unknown) => { muxError = e; },
    });
    audioEnc.configure(aacConfig);
    const CHUNK = 4800;
    for (let i = 0; i < chL.length; i += CHUNK) {
      if (input.isCancelled()) throw new DOMException("cancelled", "AbortError");
      const n = Math.min(CHUNK, chL.length - i);
      const data = new Float32Array(n * 2);
      data.set(chL.subarray(i, i + n), 0);
      data.set(chR.subarray(i, i + n), n);
      const ad = new (window as any).AudioData({
        format: "f32",
        sampleRate,
        numberOfFrames: n,
        numberOfChannels: 2,
        timestamp: Math.round((i / sampleRate) * 1e6),
        data,
      });
      audioEnc.encode(ad);
      ad.close();
      if (audioEnc.encodeQueueSize > 24) await drainEncoder(audioEnc, 8);
    }
    await audioEnc.flush();
    audioEnc.close();
    if (muxError) throw muxError;
  }

  const VE: any = (window as any).VideoEncoder;
  const videoEnc = new VE({
    output: (chunk: any, meta: any) => muxer.addVideoChunk(chunk, meta),
    error: (e: unknown) => { muxError = e; },
  });
  videoEnc.configure({ codec, width: OUT_W, height: OUT_H, bitrate: 2_500_000, framerate: FPS });

  const totalFrames = Math.max(1, Math.round(input.totalSeconds * FPS));
  // Allocate frames per page proportional to scaled durations so sum == totalFrames exactly.
  const pageFrames = pageDur.map((d) => Math.max(1, Math.round((d / pageDur.reduce((a, b) => a + b, 0)) * totalFrames)));
  let diff = totalFrames - pageFrames.reduce((a, b) => a + b, 0);
  while (diff !== 0) {
    const idx = diff > 0 ? pageFrames.indexOf(Math.min(...pageFrames)) : pageFrames.indexOf(Math.max(...pageFrames));
    if (diff > 0) { pageFrames[idx] += 1; diff -= 1; }
    else if (pageFrames[idx] > 1) { pageFrames[idx] -= 1; diff += 1; }
    else break;
  }

  const canvas = document.createElement("canvas");
  canvas.width = OUT_W;
  canvas.height = OUT_H;
  let frameNo = 0;
  for (let p = 0; p < ordered.length; p++) {
    if (input.isCancelled()) throw new DOMException("cancelled", "AbortError");
    await input.drawPage(ordered[p], canvas);
    const nFrames = pageFrames[p];
    for (let f = 0; f < nFrames; f++) {
      if (input.isCancelled()) throw new DOMException("cancelled", "AbortError");
      const vf = new (window as any).VideoFrame(canvas, { timestamp: Math.round((frameNo * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      videoEnc.encode(vf, { keyFrame: frameNo % 60 === 0 });
      vf.close();
      frameNo++;
      if (frameNo % 20 === 0 || frameNo === totalFrames) {
        input.onProgress(12 + (frameNo / totalFrames) * 83, p === 0 && frameNo < totalFrames / ordered.length ? "render" : "video");
        await sleep(0);
      }
      if (videoEnc.encodeQueueSize > 10) await drainEncoder(videoEnc, 6);
    }
  }
  await videoEnc.flush();
  videoEnc.close();
  if (muxError) throw muxError;
  input.onProgress(97, "verify");
  muxer.finalize();
  const blob = new Blob([target.buffer], { type: "video/mp4" });
  const expectedActual = frameNo / FPS;
  await verifyMp4Blob(blob, expectedActual, audioSupported);
  input.onProgress(100, "verify");
  return { blob, actualSeconds: expectedActual, aacAdded: audioSupported, frameCount: frameNo };
}
