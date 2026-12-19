# UnfoldBiochem — Landing Page

**Live: https://discover.unfoldbiochem.com** (custom domain via CNAME + Cloudflare;
`saif27217.github.io/unfoldbiochem-site` 301-redirects there).

Work-in-progress landing page repo. Content is sourced strictly from the
`unfoldbiochem-agency` Hermes skill (ch01–ch09); see `content-brief.md` for
the copy-traceability contract.

## Variants
**Decided 2026-12-08 — Variant E (Soft Signal) approved by Sak and promoted to site root `index.html`.** B's design language: Archivo, softened cream `#E9E4D6`, ink borders, vermilion signal.

- `variants/variant-e-soft-signal.html` — **WINNER**: B's palette/fonts, softened paper, trimmed copy (5 statements, 5 FAQs, no index labels)
- `variants/variant-d-hybrid.html` — A+C dark/light sandwich, mint accent (Archivo display pass)
- `variants/variant-a-clinical-trust.html` — warm paper, deep green, Fraunces serif, frosted nav
- `variants/variant-b-editorial.html` — cream/ink/vermilion, Archivo 900, full-bleed rows, marquee
- `variants/variant-c-dark-tech.html` — dark, mint/cyan glow, Space Grotesk, grid backdrop

All three: single self-contained file (~36 KB), zero framework, one webfont,
IntersectionObserver reveals, interactive ch09 self-check widget,
prefers-reduced-motion respected, no horizontal overflow at 390 px.

## Chat assistant (Phase 1 — static retrieval)
Floating FAB → chat panel. **No backend, no API keys, no AI at inference time.**
Answers are served verbatim from a knowledge base built from the
`unfoldbiochem-agency` skill (source of truth): 23 ch09 client FAQs + 6 curated
entries, every answer carrying a `source` chip back to its chapter.

- `tools/build-kb.py` — regenerates `assets/chat-kb.json` (29 entries, ~14 KB)
  from `ch09-client-faq-guide.md` + `tools/kb-extra.json`. Re-run when the skill changes.
- `assets/chat-retrieve.js` — client-side retrieval ported from the lab-app
  (`reduceQuery` → substring gate → token scoring → TOP_K, follow-up reuse).
  Loaded lazily on first panel open, alongside the KB — zero cost to page load.
- `tools/kb-golden.mjs` — 26 golden-question tests; run `node tools/kb-golden.mjs`.
- Honest by design: below the confidence threshold the assistant says so and
  offers a prefilled mailto to support@unfoldbiochem.com. Clinical/diagnostic
  questions are scope-guarded. History lives in `sessionStorage` only.
- Phase 2 (gated, pending a Groq key): free-form answers via a Cloudflare Worker
  proxy so no key ever reaches the browser. See plan
  `~/.hermes/plans/2026-12-08_163127-unfoldbiochem-chatbot.md`.

## Shots
Full-page renders in `shots/` (desktop 1440 px + mobile 390 px per variant),
plus `e-soft-signal-widget.png` (chat panel open with a cited answer).

## Plan
`~/.hermes/plans/2026-12-08_113458-unfoldbiochem-landing-page.md` —
decisions: GitHub Pages hosting, landing-only scope, logo/photos from Sak.
