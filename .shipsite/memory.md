# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-29 · 密码保护 PDF 按冻结文案采用明确拒绝口径：提示访客先在生成它的软件里移除密码，不提供密码输入解锁框。 — why: 冻结文案（含 /support/、/privacy/、/terms/）统一承诺拒绝密码保护文件并给出先解密步骤，加解锁框会与线上文案冲突。 (from run_08810666-9ff-design)

## Open issues
- 2026-12-30 · B5 resolved: WebKit boot crash on / fixed by upgrading next 16.4.5 → 16.4.6 (exact); react/react-dom/@opennextjs/cloudflare unchanged. — why: Bisect scoped culprit to Next client runtime chunk; 16.4.6 router runtime no longer crashes Playwright WebKit on /. (from run_cb7c7557-44f)
- 2026-12-30 · B5 open: WebKit (Playwright) renderer crashes on / during JS boot; no pageerror, no console output; /privacy/ and /support/ fine; / with JS disabled fine. Bisect: blocking chunk 0zrcyuvl1kbvc (Next router runtime, contai — why: Next run must not redo the bisect: WebKit-only boot crash on /, culprit scope is chunk 0zrcyuvl1kbvc (Next.js client runtime) or a module it eagerly loads, not the page copy/fonts/polyfill. Try upgrading Next/patch version or check which of 0zrc's static impor (from run_c4d3fb3c-807)

## Lessons
_(none yet)_
