---
name: Open Source Tradebot
description: Native dark visual system for the public instructions website, with a separate internal simulation interface.
colors:
  primary: "#0064d8"
  primary-hover: "#0874ec"
  accent: "#82b7ff"
  accent-hover: "#b5d4ff"
  paper: "#0a0a0c"
  surface: "#141416"
  ink: "#f5f5f7"
  body: "#b7b7bf"
  muted: "#a1a1aa"
  line: "#2b2b30"
  white: "#ffffff"
typography:
  display:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif'
    fontSize: "clamp(56px, 5.7vw, 80px)"
    fontWeight: 650
    lineHeight: 1.04
    letterSpacing: "-.04em"
  headline:
    fontSize: "clamp(32px, 3vw, 42px)"
    fontWeight: 600
    lineHeight: 1.13
    letterSpacing: "-.035em"
  title:
    fontSize: "18px"
    fontWeight: 550
    lineHeight: 1.4
    letterSpacing: "-.015em"
  body:
    fontSize: "16px"
    lineHeight: 1.65
  lead:
    fontSize: "18px"
    lineHeight: 1.6
  action:
    fontSize: "15px"
    fontWeight: 550
rounded:
  focus: "4px"
  tag: "5px"
  control: "12px"
  surface: "16px"
spacing:
  compact: "12px"
  small: "20px"
  medium: "24px"
  large: "32px"
  mobile-section: "58px"
  tablet-section: "80px"
  desktop-section: "104px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    typography: "{typography.action}"
    padding: "0 23px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.white}"
  text-link:
    textColor: "{colors.ink}"
  text-link-hover:
    textColor: "{colors.accent}"
  diagram:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.surface}"
    padding: "30px 32px 26px"
---

# Design System: Open Source Tradebot

## Overview

**Creative North Star: "The Personal Tool Manual"**

The public website uses a precise, native dark visual language. Large sans-serif headings establish hierarchy; quiet gray copy, thin separators and generous space make the instructions readable. System blue identifies actions and the personal runtime in the architecture diagram. The implementation uses native Apple typography on Apple devices and clean system fallbacks elsewhere.

The public landing system documented in the frontmatter belongs to `apps/agent-site`. Its horizontal navigation, expansive typography and divided reading sections are distinct from the compact grouped settings of the separate `src/lab` simulation interface. The model retains its existing iOS dark design; these publisher tokens do not replace its tokens.

**Key Characteristics:**

- Native system typography with large, tightly spaced headings.
- Near-black canvas, cool charcoal surfaces and restrained blue actions.
- Flat sections, thin dividers and semantic architecture geometry.
- Native disclosures and visible keyboard focus.

## Colors

The palette is predominantly cool neutral; blue carries interaction and selective emphasis.

### Primary

- **System Action Blue** (`primary`): the filled setup action, with a brighter blue hover state.
- **Readable Link Blue** (`accent`): inline links, keyboard focus and the personal-runtime symbol; its lighter hover state preserves emphasis against the dark canvas.

### Neutral

- **Near Black** (`paper`): the page and Konsta app canvas.
- **Quiet Charcoal** (`surface`): the architecture container and full-width hosting band.
- **Soft White** (`ink`): headings, branding and secondary action labels.
- **Reading Gray** (`body`): paragraph text and desktop navigation.
- **Muted Gray** (`muted`): supporting labels, secondary heading lines and notes.
- **Separator Gray** (`line`): one-pixel section boundaries and disclosure dividers.
- **White** (`white`): text on the primary button.

The simulation-only badge uses warm neutral text on a dark brown surface. This is a semantic distinction rather than an additional brand accent.

**The Action Color Rule.** Blue marks interaction or the runtime's architectural role; ordinary prose remains neutral.

## Typography

**Display and Body Font:** native system sans-serif, using the stack in the frontmatter. There is no downloaded display font or serif face.

**Character:** direct, familiar and quiet. Weight and scale provide hierarchy; secondary headline spans use muted color. Headings use balanced wrapping.

### Hierarchy

- **Display:** the large ownership headline; its desktop scale is defined in the frontmatter. On phones it uses `clamp(44px, 11.5vw, 64px)` with line-height `1.06`.
- **Headline:** section headings; phones use `34px` while preserving the heading weight and tracking.
- **Title:** instruction and connection headings. Diagram titles use a tighter line-height (`1.3`).
- **Body:** readable paragraph copy with a maximum line length (`70ch`). Detailed steps, disclosures and responsibility copy use `15px`.
- **Lead:** introductory copy constrained to `44ch`; phone size is `17px`.
- **Labels:** navigation, diagram captions and notes use the native stack at `12–14px`; step numbers use tabular numerals.

## Layout

The public website has a full-width horizontal header within the shared centered content container. Desktop content is capped at `1200px` with `48px` side gutters. The hero uses a two-column grid (`1.15fr 1fr`) with the large ownership heading and actions beside a three-stage architecture diagram. A flat ownership strip sits between the hero and instructions.

Reading sections use a split grid (`.85fr 1.15fr`): heading and introduction on the left, ordered steps, specifications or prose on the right. Desktop section gaps are `100px`; vertical spacing follows the section tokens. Hosting occupies a full-width charcoal band. Steps are a single numbered list separated by rules, not a card grid.

At `1100px` and below, side gutters narrow to `32px`, hero spacing tightens, section gaps become `54px`, and the ownership strip becomes two columns with its link below. At `760px` and below, gutters become `20px`; hero and sections become one column, and the architecture diagram follows the hero copy. Header navigation retains the repository link, while the brand wraps onto two lines. The ownership strip and footer stack vertically. The primary action is at least `50px` high; navigation and document links generally use `44px` touch areas. The mobile ownership link is currently `36px` high.

The separate simulation model retains large native-style titles, grouped settings, compact status labels and a fixed four-item bottom tab bar on phones. Its existing design calls for visible action labels and at least `44px` touch areas. It does not inherit the publisher's landing layout.

## Elevation & Depth

The publisher uses no custom shadows, gradients or glows. Depth comes from the difference between the near-black canvas and charcoal surfaces, supported by thin borders. The diagram highlights the personal runtime with a dark blue symbol background and a muted blue outline. Motion is limited to smooth anchor scrolling and a disclosure chevron transition (`160ms ease-out`); reduced-motion preferences disable both animations.

**The Flat Surface Rule.** Use tonal separation and rules to organize reading; do not add floating panels or decorative elevation.

## Shapes

The architecture frame has soft corners, and the primary action and diagram symbols use the smaller control radius from the frontmatter. The simulation label is compact with its own small radius. Sections, instruction rows and FAQ rows remain flat and extend to their column edges. Simple inline outline SVGs provide the product mark, arrows and architecture symbols; they are not trading charts or status indicators.

## Components

### Buttons

The primary setup action is a Konsta iOS Button with an explicit blue background, white text and the control radius. It is at least `50px` high, with `23px` horizontal padding on desktop and `18px` on phones. Hover uses the brighter action blue. Keyboard focus uses a visible `2px` accent outline offset by `6px`.

The secondary action is a plain text link with an inline arrow and a `44px` minimum height. It shifts from soft white to accent blue on hover. Document links use the same arrow geometry with blue text.

### Navigation

A quiet product mark and wordmark anchor the header; plain text navigation sits opposite them. Desktop links have `32px` gaps and `44px` minimum heights. Mobile retains a single repository link. The footer exposes the developer resources as wrapping text links. A skip link becomes visible on keyboard focus.

### Architecture diagram

A semantic figure contains an ordered vertical sequence: alert source, personal runtime and broker account. Outlined symbol containers connect with short vertical rules. Only the runtime symbol is blue. A separated pause note describes the initial trading state. This is a structural explanation, not a live connection monitor.

### Instruction rows and hosting specifications

Numbered setup rows use muted two-digit counters, title/body pairs and one-pixel separators. Hosting specifications use a definition list with compact labels and larger values; each value may carry a muted explanatory line. Neither pattern uses nested cards.

### Native disclosures

FAQ and technical detail use native `details` and `summary`. Summaries are at least `76px` high on desktop and `72px` on phones. The chevron rotates when open; hover changes the summary text to blue and keyboard focus uses the shared outline. Expanded prose stays in the reading column. The technical disclosure includes a compact “Simulation only” label.

### Component library and separate model

The public publisher uses Konsta UI `App` and `Button` only, with the iOS theme, explicit dark mode and `safeAreas={false}`. Navigation, lists, diagrams and disclosures use semantic HTML and local CSS. It has no member input fields, login or trading controls.

The separate model retains Konsta `App`, `Button`, `Tabbar`, `TabbarLink` and `Toggle`. Its existing visual direction remains black canvas, charcoal grouped surfaces (`#1c1c1e`), inset controls (`#2c2c2e`), white titles, secondary copy (`#aaaab2`) and accessible blue actions. It retains native system type, `34px` mobile large titles, `16px` body copy and `12–16px` group corners. This landing redesign does not change the model.

## Do's and Don'ts

### Do:

- **Do** use the native type stack, dark neutral palette and visible focus outlines.
- **Do** distinguish the public reading layout from the separate model's grouped settings.
- **Do** keep architecture diagrams semantic and disclosures keyboard accessible.
- **Do** honor reduced-motion preferences for anchors and disclosure transitions.

### Don't:

- **Don't** reintroduce the previous cream background or serif typography.
- **Don't** add gradients, glows, decorative charts or performance claims.
- **Don't** turn reading sections into repeated marketing cards.
- **Don't** imply that the public architecture diagram is a live dashboard.
