# Content Brief — UnfoldBiochem Landing Page (v1)

All copy traced to `~/.hermes/skills/unfoldbiochem-agency/` (studied 2026-12-06/08). Verbatim strings marked (V). Nothing else may appear on the page.

## Brand
- Name: UnfoldBiochem · Tagline (V, ch09 header): "Healthcare Technology, Workflow Automation & Digital Solutions for clinics and diagnostic centres"
- Sub-brands (V, FAQ 11): UnfoldWorkflows · UnfoldCommunication
- Wordmark: placeholder typography until Sak provides logo (DECISION Q3). Favicon source: `~/projects/unfold-app/assets/images/favicon.png`
- Contact (V): support@unfoldbiochem.com · Support hours (V): Monday–Saturday, 10 AM–6 PM IST · "This is not a 24/7 support service." (V, FAQ 21 — footer fine print)

## Hero
- Eyebrow: "For clinics & diagnostic centres"
- H1 (crafted, honest — no outcome promises): "Fix what slows your clinic down."
- Sub (V tagline): see Brand.
- CTA block (V, ch09): "You don't need to know exactly what technology you need before speaking with us. We can start with a conversation about how your clinic or diagnostic centre currently operates, identify potential areas for improvement and discuss whether a practical solution makes sense."
- Primary action: mailto support@unfoldbiochem.com

## Interactive self-check (V, ch09 Stage 1)
Intro: "Is there a problem worth solving? — a 5-minute check." Rule (V): "Tick any statement that sounds familiar. If you tick two or more, it may be worth a closer look."
Statements (V, verbatim):
1. Our team follows up on the same things again and again.
2. Some patient enquiries go unanswered or are answered late.
3. We enter the same information into more than one place.
4. Patients or staff often wait for something that could move faster.
5. Someone has to check manually where a report, sample or request stands.
6. The same kinds of errors keep coming back.
7. Staff spend a large part of the day on routine tasks.
Result (≥2): informational, non-diagnostic + "This is a conversation starter, not an assessment." + CTA.

## Services (V-adjacent, FAQ 11)
Umbrella: "Through UnfoldWorkflows and UnfoldCommunication"
1. Healthcare-focused workflow automation — "automating the repetitive processes that slow clinics and diagnostic centres down" (spirit of FAQ 1)
2. Knowledge assistants — "understanding varied messages · searching large document collections" (V fragment, FAQ 7)
3. Patient enquiry automation — "faster acknowledgements · reminders · enquiry tracking · staff follow-ups" (V fragment, FAQ 5)
4. Selected custom software solutions — "depending on the situation… integration or custom development" (V fragment, FAQ 12)

## Approach / trust (V-adjacent)
1. "We begin by understanding your existing workflow and the problem you want to solve." (V, FAQ 12)
2. "We first assess whether your current systems can be configured, connected or improved." (V, FAQ 6) — usually no replacement
3. "Not every problem needs AI." Many workflows improve with "simple automation, notifications, forms and integrations." (V, FAQ 7)
4. "No blanket outcome is guaranteed. We identify relevant performance measures where possible, establish a baseline and evaluate the results after implementation." (V, FAQ 16)

## Journey (V, ch09 stage names + mindsets)
1 Noticing — "I haven't identified a problem yet" · 2 Pinpointing — "I know something isn't working well" · 3 Exploring — "I'm exploring possible solutions" · 4 Evaluating — "I'm considering UnfoldBiochem" · 5 Working together — "I'm ready to proceed, or already a client"
Funnel note (ch01): first step is a free Workflow Snapshot (10–15 min). Use journey names only; never ch01 internal labels.

## Evidence strip (ch02 claim boundaries — exact labels required)
1. LIS pilot — "Published pilot: 'Laboratory information system using Google Sheets and Telegram: A pilot project in Gandhi Hospital.' DOI 10.25259/SAJHS_29_2025 — implemented in a government hospital in Telangana. Publication is evidence of this project only; does not imply institutional endorsement." Link: http://dx.doi.org/10.25259/SAJHS_29_2025
2. Patient enquiry pilot — "Instagram DM automation for a doctor's personal practice. Active pilot, not a paid case study… A human handles availability and final booking. Not evidence of increased revenue or conversion yet." Label: Active pilot · human-in-the-loop
3. BioGraphAI Library — "Public searchable directory, 3,000+ medical findings." Link: https://biographai-library.unfoldbiochem.com/ Label: Free public resource
NEVER: BioGraphAI as a live product, paying-customer implications, revenue numbers, ~50% TAT as our claim (only as "published report describes").
Line: "Other demonstrations (healthcare knowledge assistants, inventory management, polyclinic ERP) available on request."

## FAQ picks (V verbatim, ch09 — 8 of 23)
Q1 (do I need automation), Q6 (replace LIS?), Q7 (AI vs ordinary automation), Q13 (demo before deciding), Q14 (cost), Q15 (timeline), Q16 (guarantee), Q20 (data ownership)
Full answers in `chapters/ch09-client-faq-guide.md`.

## Footer
- Contact + hours (V)
- Disclaimer (V, ch09): "This FAQ is for general information. The signed proposal, Statement of Work, applicable service policies and law govern the actual services and commitments." (adapt: "…general information about our services.")
- Legal links (T&C / Privacy): disabled "coming soon" — DRAFT instruments (ch05/ch06), never present as final.

## Motion & speed rules (Sak directive 2026-12-08: slick + addictive, never slow)
- Transform/opacity only; IntersectionObserver reveals, unobserve after; stagger 60–80 ms
- One small IO instance per page; passive listeners; no scroll-jacking; no parallax loops
- backdrop-filter only on nav (small area)
- prefers-reduced-motion: kill all animation
- Budget: file ≤ 100 KB, one display webfont max (swap), Lighthouse ≥ 95