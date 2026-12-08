# UnfoldBiochem — Landing Page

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

## Shots
Full-page renders in `shots/` (desktop 1440 px + mobile 390 px per variant).

## Plan
`~/.hermes/plans/2026-12-08_113458-unfoldbiochem-landing-page.md` —
decisions: GitHub Pages hosting, landing-only scope, logo/photos from Sak.
