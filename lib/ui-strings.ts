// Every word the tool and the site's own chrome render for a visitor comes
// from this file by key. The page passes uiStringsFor(language) to client
// tools as props; a client component never imports lib/site-config.

const primary = {
  // Chrome
  brandTagline: "PDF to MP4, in your browser",
  navMenu: "Menu",
  navClose: "Close menu",
  skipToContent: "Skip to content",
  footerPrivacyNote: "Files stay on your device — nothing is uploaded.",
  footerBuiltBy: "Runs entirely in your browser",
  footerMadeWith: "PDF to Video is an independent tool and is not affiliated with Adobe or any PDF software maker.",
  menuToggle: "Toggle navigation",
  headerCta: "Convert a PDF",

  // Tool header
  toolTitle: "Turn a PDF into an MP4 video",
  dropTitle: "Drop a PDF here, or choose one from your device",
  dropHint: "Your file is read and rendered on this device — nothing is uploaded.",
  dropChoose: "Choose PDF",
  dropChange: "Choose another PDF",
  dropHelp: "One PDF at a time — the pages become the video's frames.",
  add: "Add a PDF file",
  notReady: "Add a PDF file",

  // Pages rail
  pageLabel: "Page",
  pagesUnit: "pages",
  pageSingular: "page",
  pagePlural: "pages",
  secondsForPage: "Seconds for page",
  removeFromVideo: "Remove page",
  restorePage: "Bring back page",
  secondsLabel: "Default seconds per page",
  secondsUnit: "seconds",
  secondsWord: "seconds",
  totalLabel: "Total video length",
  orderSummaryPages: "Keeping",
  orderSummaryOf: "of",
  summaryOriginal: "Original order",
  summaryReversed: "Reversed order",
  orderOriginal: "Original order",
  orderReversed: "Reverse order",
  orderLabel: "Page order",

  // Settings
  rangeLabel: "Pages to include",
  rangePlaceholder: "e.g. 1-4, 8",
  rangeHelp: "Leave blank to include every page.",
  rangeError: "That page range is outside this PDF. Use page numbers between 1 and {pages}, like 1-3.",
  errRange: "That page range matches no page in this PDF.",
  narrationChoose: "Add narration (MP3 or WAV)",
  narrationLabel: "Optional narration (MP3 or WAV)",
  narrationHint: "Narration stays on your device and is encoded as AAC audio.",
  narrationNone: "No narration — silent video",
  narrationModeLabel: "Narration timing",
  narrationFit: "Fit video to audio length",
  narrationTrim: "Trim audio to video length",
  moreOptions: "More options",
  narrationTitle: "Narration audio (optional)",
  removeNarration: "Remove narration",

  // Primary action
  exportMp4: "Export MP4",
  exportMp: "Export MP4",
  trySample: "Try a sample",
  sampleNote: "Sample: a 3-page report shown at 2 s, 3 s and 4 s per page.",
  sampleDocName: "Sample three-page report",
  sampleBadge: "Sample PDF — 3 pages (2s, 3s, 4s)",

  // Working state
  progressLabel: "Export progress",
  stageRead: "Reading PDF pages locally",
  stageAudio: "Preparing narration audio",
  stageRender: "Rendering PDF pages",
  stageEncoding: "Encoding H.264 frames",
  stageMuxing: "Writing the MP4 file",
  stageVerifying: "Verifying MP4 duration and tracks",
  verifyingLabel: "Checking the finished MP4…",
  cancelExport: "Cancel export",
  reading: "Reading PDF…",

  // Result
  resultTitle: "Your MP4 is ready",
  resultVerified: "Verified MP4",
  resultAudioAac: "with AAC audio",
  resultAudioOpus: "with Opus audio",
  resultSilent: "silent video",
  resultNote: "The exported file stays on your device.",
  resultStale: "You changed the pages or settings since this export. Export again for the new result.",
  downloadMp4: "Download MP4",
  downloadMp: "Download MP4",
  retryExport: "Try exporting again",
  startAgain: "Convert another PDF",
  readyOnDevice: "Ready on device — exported file stays local.",
  audio: "with narration audio (AAC)",

  // Errors
  errNotPdf: "We couldn't read this PDF. It may be damaged or not a PDF.",
  errPassword: "This PDF is password-protected. Remove the password in the app that made it, then try again.",  errNoPages: "This PDF has no pages to show.",
  errNoEncoder: "This browser cannot encode H.264 MP4 video. Open this page in a current version of Chrome, Edge or Safari.",
  errEncode: "The MP4 export didn't finish. Your PDF is still here — press Export MP4 to try again.",
  errVerify: "The finished MP4 failed its checks. Press Export MP4 to try again.",
  errCancelled: "Export cancelled. Your PDF and settings are still here.",
  errAudio: "We couldn't read that audio file. Use an MP3 or WAV file.",
  corruptError: "We couldn't read this PDF. It may be damaged or not a PDF.",
  passwordError: "This PDF is password-protected. Remove the password in the app that made it, then try again.",
  sizeError: "This PDF is larger than the 100 MB limit. Split it into smaller PDFs (under 100 MB each) and convert them separately.",
  pagesError: "This PDF has more than 300 pages. Export a smaller page range or split the PDF into batches of 300 pages or fewer.",
  unsupportedError: "This browser cannot encode H.264 MP4 video. Open this page in a current version of Chrome, Edge or Safari.",
  exportFailed: "The MP4 export didn't finish. Your PDF is still here — press Export MP4 to try again.",
  errFallbackNote: "If this keeps failing, try a smaller page range — fewer pages make a shorter, lighter video.",
  previewLabel: "Exported MP4 preview",
  emptyDoc: "No PDF loaded yet",
};

export type UiStrings = typeof primary;

export function uiStringsFor(_language?: string): UiStrings {
  return primary;
}
