# Design System Document: Metagenomics Analysis Platform

## 1. Overview & Creative North Star
### The Creative North Star: "The Synthetic Lens"
This design system rejects the "dashboard-in-a-box" aesthetic in favor of a high-end, scientific editorial experience. We view metagenomic data not as a series of static rows, but as a living, multi-layered landscape. 

The "Synthetic Lens" approach utilizes **Tonal Depth** and **Asymmetric Composition** to guide the researcher’s eye. We break the rigid grid by allowing modular analysis units to overlap subtly, using wide-scale typography to establish an authoritative hierarchy. The goal is to make complex WASM-powered computation feel effortless, transparent, and undeniably premium.

---

## 2. Colors & Surface Architecture
The palette is rooted in deep oceanic teals and cybernetic cyans, creating a focused, "dark-room" laboratory environment.

### The "No-Line" Rule
**Prohibit 1px solid borders for sectioning.** Traditional borders create visual noise that distracts from complex genomic plots. Boundaries must be defined solely through background color shifts. Use `surface-container-low` for large section backgrounds and `surface-container` for nested modules.

### Surface Hierarchy & Nesting
Treat the UI as a series of physical layers of polished obsidian and frosted glass:
- **Base Layer:** `surface` (#121416) – The infinite canvas.
- **Sectioning:** `surface-container-low` (#1a1c1e) – Used for grouping major analysis workstreams.
- **Module/Card:** `surface-container` (#1e2022) – The primary container for interactive units.
- **Floating/Active:** `surface-bright` (#38393c) – For elements requiring immediate focus.

### The "Glass & Gradient" Rule
To elevate the platform above "standard" SaaS, apply **Glassmorphism** to floating panels (e.g., parameter selectors). Use `surface-variant` at 60% opacity with a `backdrop-blur` of 12px. 
**Signature CTA:** Primary actions should use a linear gradient from `primary` (#55d7ed) to `primary-container` (#005f6b) at a 135-degree angle to provide a "jewel" effect against the dark substrate.

---

## 3. Typography
We utilize a high-contrast scale to separate high-level insights from granular genomic data.

- **Display & Headlines (Space Grotesk):** This geometric sans-serif acts as our "Editorial Voice." Large `display-lg` headings should be used sparingly to anchor major report sections, creating a sense of scientific magnitude.
- **UI & Body (Inter):** The "Workhorse." Used for all functional interface elements. `body-md` is the standard for analysis descriptions, while `label-sm` handles high-density metadata.
- **Data/Monospaced:** For WASM logs and sequence data, use a dedicated mono-font. This provides a clear "Context Switch" for the user between the UI and the raw science.

---

## 4. Elevation & Depth
### The Layering Principle
Depth is achieved by stacking `surface-container` tiers. A `surface-container-highest` card placed on a `surface-container-low` section provides a natural, soft lift.

### Ambient Shadows
Avoid black shadows. When an element must float (e.g., a dropdown), use an **Ambient Glow**:
- **Color:** `on-surface` (#e2e2e5) at 4% opacity.
- **Blur:** 24px - 40px.
- **Spread:** -4px.

### The "Ghost Border" Fallback
If accessibility requires a container definition in high-glare environments, use a **Ghost Border**: `outline-variant` (#3f4949) at 15% opacity. Never use 100% opaque lines.

---

## 5. Components

### Cards (Modular Analysis Units)
- **Style:** No borders. Use `surface-container` background.
- **Spacing:** `spacing-6` (1.3rem) internal padding. 
- **Interaction:** On hover, transition the background to `surface-container-high` and apply the Ambient Glow.

### Sophisticated Form Controls
- **Inputs:** Use `surface-container-lowest` as the field background. The bottom edge should have a 2px "indicator" in `outline` that expands from the center to `primary` on focus.
- **Parameter Sliders:** Track should be `surface-variant`. The thumb should be a `primary` pill with a subtle `primary-container` outer glow.

### WASM Status Indicators
- **Processing:** Do not use generic spinners. Use a "Pulse" state: a subtle breathing animation of the `tertiary` (#d4bbff) glow on the card's edge.
- **Success:** A soft transition to `on-primary-container` (#5bdcf2) text.

### Buttons
- **Primary:** Gradient-filled (Primary to Primary-Container), `rounded-md`, `label-md` uppercase for a technical feel.
- **Secondary:** Transparent background with a `Ghost Border`. Text in `primary`.
- **Tertiary:** Text-only, using `secondary` (#bbc8d0), reserved for low-priority actions like "Cancel" or "Reset."

### Data Visualization Chips
- **Categorical Colors:** Use the `tertiary` and `secondary` ranges. Avoid the red/green "stoplight" paradigm. For errors, use `error` (#ffb4ab) sparingly.

---

## 6. Do's and Don'ts

### Do
- **Do** use `spacing-12` or `spacing-16` between major analysis modules to let the data "breathe."
- **Do** use `title-lg` for card titles, ensuring they have enough weight to act as a landmark.
- **Do** utilize `surface-dim` for "background" tasks that are running but not in focus.

### Don't
- **Don't** use 1px dividers to separate list items. Use a `0.2rem` (spacing-1) gap and alternating `surface-container-low` / `surface-container-lowest` backgrounds if necessary.
- **Don't** use pure black (#000000) for backgrounds. It kills the depth of the teal primary colors.
- **Don't** use high-intensity "Success Green." Stick to the teal/cyan spectrum for positive states to maintain the professional, scientific vibe.