# Design System Inspired by Aurora Prism

> Category: Enterprise AI & Operations
> A luminous enterprise light look: the night only where it frames the work, white porcelain on an aurora-lit canvas, and one prism of light (signal cyan → azure → iris → orchid → fibre magenta) that marks what is alive, chosen or intelligent.

## Concept

Light through a prism. QNBN carries light in fibre, Al Thuraya is named for the Pleiades, and the product is an AI that watches a business: the system is made of light. The page is a bright, calm canvas lit by a soft aurora, and content sits on white porcelain. The night appears in exactly two places, the floating navigation rail and the home page's masthead, where the aurora shines at full strength and fibre light runs across it. The spectrum itself, the **prism**, is precious: drawn as a line only for the current page and the AI's front door.

Never all-white (the canvas is always tinted and lit), never a dark product (the night is a frame, not the page). It holds both editions: QNBN's fibre purple and magenta with signal amber, and Al Thuraya's midnight navy with Qatari gold.

## Color Palette

### Canvas and surfaces
- **Dawn Haze** `#F2F4FB`: the page canvas. Lit by three soft aurora fields (Electric Azure `#2F7BFF` at 12% top-left, Orchid `#8A4DF2` at 14% top-right, Signal Cyan `#1FC8E8` at 10% along the bottom) and a faint dot grid that fades out below the fold.
- **Porcelain** `#FFFFFF`: cards, panels, tables, dialogs.
- **Mist** `#F7F8FE`: wells inside a card (table headers, stat blocks, code).
- **Glass**: `rgba(255,255,255,0.74)` with an 18px blur and 160% saturation, for the floating top bar and anything laid over imagery.
- **Hairline** `#E3E7F4`: default border. **Hairline Soft** `#EEF1F9`: row separators.

### Ink
- **Midnight Ink** `#0E1330`: headings and primary text.
- **Slate Ink** `#39405E`: body and secondary text.
- **Fog** `#636B8C`: captions and axis labels (5.2:1 on white, 4.8:1 on Dawn Haze).
- **Meta** `#8A91B0`: timestamps and placeholders only.

### The night (rail and masthead only)
- Rail: **Midnight** `#0B1033` → **Deep Indigo** `#161A4D` → **Night Violet** `#24145A`, lit by a cyan glow at its head and an orchid glow at its foot.
- Masthead: **Abyss** `#0D1245`, lit by aurora fields of Signal Cyan `#1FC8E8`, Electric Azure `#2F7BFF`, Orchid `#8A4DF2` and QNBN's Fibre Magenta `#AB206B`.
- On the night: ink `#F4F6FF`, muted `#B7C1F0`, eyebrow `#9BE7FF`.

### The prism (signature)
`linear-gradient(100deg, #1FC8E8 0%, #2F7BFF 27%, #4B3BEF 52%, #8A4DF2 76%, #D02F8B 100%)`
Drawn as a line in exactly two places on every screen: the current page in the rail and the AI's front door (Ask). Everywhere else the spectrum appears only as diffuse aurora light (the canvas, the masthead, page heroes), never as a stripe or an edge.

### Brand accent
- **Prism Iris** `#4B3BEF`: primary actions, selection, focus. Hover `#3D2FD6`, pressed `#3326B8`, text links `#3D2FD6`. An electric blue-violet, bluer and brighter than a stock indigo.
- Primary button: `linear-gradient(135deg, #4B3BEF 0%, #6A40F0 58%, #8A4DF2 100%)`, a 1px top highlight at 28% white and an iris glow underneath.
- Focus ring: `0 0 0 3px rgba(75,59,239,0.26)`.

### Edition accents
- **QNBN (Telecommunications)**: Fibre Magenta `#AB206B`, Fibre Purple `#542E60`, Signal Amber `#E8A33D`, for the edition mark, the masthead's magenta aurora and fibre pulses.
- **Al Thuraya (Hospitality)**: Midnight Navy `#0C192D`, Qatari Gold `#A8864A`, for the edition mark and VIP moments.

### Status (text · fill · tint · line)
- Healthy `#047857` · `#10B981` · `#ECFDF5` · `#A7F3D0`
- Watch `#B45309` · `#F59E0B` · `#FFFBEB` · `#FDE68A`
- Critical `#BE123C` · `#E11D48` · `#FFF1F2` · `#FECDD3`
- Info `#1D4ED8` · `#2F7BFF` · `#EFF6FF` · `#BFDBFE`
- Live: a pulsing `#E11D48` dot.

### Data
- Categorical, in this order: Iris `#5B4CF2`, Cyan `#0EA5C6`, Amber `#F2A93B`, Magenta `#C0267F`, Emerald `#10B981`, Orchid `#9A5CF5`, Coral `#FB7185`, Slate `#64748B`.
- Fault priority: P1 `#E11D48`, P2 `#F97316`, P3 `#F5B301`, P4 `#38BDF8`.
- Live service tiles keep each service's own colour pair: Communication Services `#4AA3F5`→`#0B5FBF`, Foundry `#9D7FF7`→`#3F4FD6`, Dynamics 365 `#4A97F2`→`#4B3FA0`, Fabric `#25B7A8`→`#0B6B63`, Microsoft 365 `#2AA0F0`→`#0A4F9E`, Azure Maps `#22C1C3`→`#0E7490`, fibre sensing `#FBBF24`→`#C2410C`, Azure SQL `#4596E6`→`#0F4A95`.
- Bars: a vertical gradient from the colour to 72% of it, 3px top corners. Lines: 2.25px with a soft glow of the same colour at 25%. Areas: the line's colour from 22% to 0. Grid lines `#EEF1F8`, never darker.

## Typography
- **Interface**: Inter (shipped by the app as "Inter Aurora"), falling back to Segoe UI Variable, Segoe UI, system-ui. Headings 650–720 with −0.02em tracking and a 1.15 line-height; body 400/500 at 14px on 1.5; dense tables 13px on 1.4.
- **Numerals and the masthead title**: Space Grotesk (shipped as "Space Grotesk Aurora"), 600–700, tabular, −0.02em. Its engineered numerals carry the KPIs, the live tiles and chart call-outs: the one distinctive typographic move.
- **Eyebrows**: Inter 11px, 700, uppercase, +0.12em; Prism Iris on light, `#9BE7FF` on the night.
- **Mono**: JetBrains Mono (shipped) for KQL, record IDs and log timestamps.
- Scale: 11 · 12.5 · 14 · 16 · 20 · 24 · 30 · 40. Units sit at 55% of their number's size, in Fog (on the night, `#B7C1F0`).

## Voice & Tone
Executive and exact. Sentence case everywhere. Lead with the number, then what it means: "99.88% available · 126 faults in 30 days". Actions start with a verb: "Simulate before you act", "Ask the AI Orchestrator", "Open in Dynamics 365". Name the agent and the person: "Karim dispatched Rajesh". British spelling. No hype words ("revolutionary", "magic", "seamless"); the AI is described by what it did and what it was worth, in QAR.

## Imagery & Iconography
- **Icons**: Lucide at 1.75px stroke, 16–20px, set in rounded-square chips (10px radius) tinted with their colour at 12% and a 1px ring at 22%. On the night they sit in white glass at 14%.
- **Microsoft products** appear with their official product icons, never redrawn or recoloured.
- **Motifs**: fibre light (thin luminous curves with pulses of light running along them) across the masthead; the Pleiades (seven small stars) as a quiet watermark; the 3D digital twin as the hero image of the operation.
- **People and agents**: round avatars with a 2px status ring (Healthy when idle, Prism Iris when working, Live red on a call).
- No stock photography and no emoji in the product UI.

## Layout & Spacing
- 4px base grid. Card padding 16–20px; 12px between cards on dense dashboards, 16px on pages; a 14px page gutter beside the floating rail and header (24px on pages without them).
- **Shell**: a floating navigation rail 10px from the window's edges, 22px radius, in the night gradient, with the current page as a glass pill marked by a prism bar and its glow; a floating glass top bar inset 10px (18px radius, 56px tall) whose Ask control is ringed by the prism.
- **Radii**: 10px controls, 16px cards, 22px masthead and hero panels, pill for chips and avatars.
- **Elevation**, always iris-tinted, never grey:
  - Raised: `0 1px 2px rgba(14,19,48,0.05), 0 10px 28px -18px rgba(61,47,214,0.30)`
  - Floating: `0 2px 6px rgba(14,19,48,0.06), 0 24px 48px -24px rgba(61,47,214,0.38)`
  - Glow (selected, AI): `0 0 0 1px rgba(75,59,239,0.28), 0 12px 32px -12px rgba(75,59,239,0.45)`
- **Masthead**: 22px radius, the night base with four aurora fields drifting slowly (a 40s loop), fibre-light curves with pulses (6–9s) and the Pleiades watermark. KPIs on glass tiles (white 12% → 5%, a 1px ring of white at 18%, 14px radius), each label led by a dot in its own colour, with crisp white Space Grotesk numerals. Never a coloured left edge.
- **Live tiles (bento)**: white, a 3px top bar in the service colour, a soft wash of that colour in the top-right corner, the glyph in a white chip with a coloured glow, the value in the service's deep colour; hover lifts 2px and the border takes the service colour.
- **Page heroes**: white glass lit by a soft aurora field on the right, a Prism Iris eyebrow and a 26–30px title, with an iris-tinted floating shadow. No stripes, and never a coloured left edge on a rounded card.
- **Tables**: 44px rows, a Mist header with 11px uppercase labels; hover tints the row `#F5F6FF`.
- **Motion**: 160ms on hover, 240ms on state, `cubic-bezier(0.2, 0.8, 0.2, 1)`. Content rises 8px and fades in, staggered by 40ms. Ambient motion (aurora drift, fibre pulses, live dots) has a pause control and stops under `prefers-reduced-motion`.

## Agent Prompt Guide
Build on a Dawn Haze canvas (#F2F4FB) lit by a soft aurora, with content on white porcelain cards (16px radius, hairline #E3E7F4 borders, iris-tinted shadows). Put the night only in the floating navigation rail and the masthead: abyss indigo lit by cyan, azure, orchid and fibre-magenta aurora, with glass KPI tiles, white Space Grotesk numerals and fibre-light motifs. Use Prism Iris #4B3BEF for actions and selection, and draw the prism (signal cyan → azure → iris → orchid → fibre magenta) as a line only twice per screen: the current page in the rail and the AI's Ask control; elsewhere the spectrum is diffuse aurora light, and AI moments take the iris glow. Lead every block with its number; status is green, amber or rose in a tinted pill; charts follow the categorical palette in order with gradient bars and glowing lines. Calm, precise and premium: dense, well-aligned data with generous space around it, no all-white pages, no dark pages and no coloured left edges on rounded cards.

## In the app
- The light look of QNBN AI Workforce implements this system: `src/prism.css` (loaded last, every rule scoped to the light look, so Aurora dark and Classic are unchanged) and `src/components/dashboard/HeroLight.jsx` (the masthead's aurora and fibre light, with its pause control).
- The header's row is 66px (`--topbar-h`: the 10px inset and the 56px bar), so full-height views still fit the window; KPI captions are led by their icon, lit in the KPI's colour, in place of a dot.
- `.open-design/qnbn-network-today/network-today-aurora-prism.html` is the visual reference for the QNBN home page.
