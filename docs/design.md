# FileFerry Design System — Tactile Vault

FileFerry's interface is a **Tactile Vault**: a maritime cargo deck built like a precision cryptographic instrument. Every surface communicates physical containment, verifiable encryption, and clean ephemeral disposal — without decorative clutter, tracking widgets, or layout shift.

## Core Principles

1. **Zero-knowledge clarity over marketing fluff.** The Cargo Bay (`/`) and Recipient Vault (`/d/[id]`) put file transfer, encryption status, burn policy, and cryptographic verification front and center.
2. **Dark by default, Light first-class.** Dark mode (`data-theme="dark"`) is the default hull theme for low-glare instrument clarity; Light mode (`data-theme="light"`) is a crisp technical-ledger counterpart. Both themes are set pre-paint before first render (zero flash of unstyled or wrong theme) and pass WCAG 2.2 AA contrast on every token pair.
3. **Tabular telemetry, zero layout shift.** Transfer speeds (`MB/s`), chunk counts (`12 / 40`), byte sizes, countdown timers, and hashes use `font-variant-numeric: tabular-nums` and reserved dimensions so active uploads never jitter.
4. **Accessible, calm motion.** No infinite `transform` animations (which break touch targets and visual stability). State transitions use crisp border, background, and opacity changes that honor `prefers-reduced-motion: reduce`.
5. **Strict CSP compliance.** Zero inline `style="..."` attributes and zero `<style>` tags in rendered HTML. Every visual state is driven by semantic CSS classes and data attributes.

## Color Architecture

### Dark Theme (`data-theme="dark"`, default)

| Token | Value | Role |
| --- | --- | --- |
| `--ff-bg` | `#080c12` | Deep ocean-obsidian hull canvas |
| `--ff-surface` | `#0f1621` | Primary bulkhead cards and Cargo Bay |
| `--ff-surface-raised` | `#162030` | Elevated bars, segmented controls, headers |
| `--ff-well` | `#090e15` | Recessed LCD readouts, code wells, inputs |
| `--ff-border` | `#243247` | Structural hairline dividers |
| `--ff-border-strong` | `#3a5070` | Interactive borders and focused outlines |
| `--ff-ink` | `#eef4fa` | Primary text (>= 14:1 on surfaces) |
| `--ff-ink-secondary` | `#b4c5d8` | Body copy and labels (>= 9:1 on surfaces) |
| `--ff-ink-muted` | `#8ca2bc` | Metadata and hints (>= 5.3:1 on raised surfaces; never dimmed with `opacity`) |
| `--ff-teal` | `#2dd4bf` | Verified E2EE accents, focus rings, active borders |
| `--ff-teal-solid` | `#2dd4bf` | Primary tactile button fill (paired with `#041517` ink, >= 10:1) |
| `--ff-teal-soft` | `#0d2a2d` | Verified E2EE badge surface (paired with `#5eead4` ink) |
| `--ff-amber` | `#fbbf24` | Burn-after-download & expiry warning text/icons |
| `--ff-amber-soft` | `#2a1d08` | Burn/expiry badge surface (paired with `#fcd34d` ink) |
| `--ff-crimson` | `#f87171` | Destructive / tamper / revoked text accent |
| `--ff-crimson-solid` | `#b91c1c` | Destructive button fill (paired with `#ffffff` ink, >= 6.4:1) |
| `--ff-crimson-soft` | `#2d0f15` | Tamper/error alert surface (paired with `#fca5a5` ink) |
| `--ff-ok` | `#34d399` | Completed & integrity-verified accent |
| `--ff-ok-soft` | `#0b281f` | Success badge surface (paired with `#6ee7b7` ink) |

### Light Theme (`data-theme="light"`)

| Token | Value | Role |
| --- | --- | --- |
| `--ff-bg` | `#f3f6fa` | Harbour ledger canvas |
| `--ff-surface` | `#ffffff` | Primary bulkhead cards and Cargo Bay |
| `--ff-surface-raised` | `#e8eff6` | Elevated bars, segmented controls, headers |
| `--ff-well` | `#dfe8f2` | Recessed LCD readouts, code wells, inputs |
| `--ff-border` | `#c2d1e0` | Structural hairline dividers |
| `--ff-border-strong` | `#7c95b0` | Interactive borders and focused outlines |
| `--ff-ink` | `#0c1724` | Primary text (>= 16:1 on white) |
| `--ff-ink-secondary` | `#283b50` | Body copy and labels (>= 9.5:1 on white) |
| `--ff-ink-muted` | `#475d75` | Metadata and hints (>= 5.4:1 on raised surfaces; never dimmed with `opacity`) |
| `--ff-teal` | `#0c6e67` | Verified E2EE accents, focus rings, active borders |
| `--ff-teal-solid` | `#0c6e67` | Primary tactile button fill (paired with `#ffffff` ink, >= 5.8:1) |
| `--ff-teal-soft` | `#d8f3ef` | Verified E2EE badge surface (paired with `#09524d` ink) |
| `--ff-amber` | `#92400e` | Burn-after-download & expiry text/icons |
| `--ff-amber-soft` | `#fef3c7` | Burn/expiry badge surface (paired with `#78350f` ink) |
| `--ff-crimson` | `#b91c1c` | Destructive / tamper / revoked text accent |
| `--ff-crimson-solid` | `#b91c1c` | Destructive button fill (paired with `#ffffff` ink, >= 6.4:1) |
| `--ff-crimson-soft` | `#fee2e2` | Tamper/error alert surface (paired with `#991b1b` ink) |
| `--ff-ok` | `#046c4e` | Completed & integrity-verified accent |
| `--ff-ok-soft` | `#d1fae5` | Success badge surface (paired with `#065f46` ink) |

## Breakpoints and Responsive Layout

Tailwind CSS 4 tokens live in `web/src/styles/theme.css`. Because `--*: initial` resets defaults, breakpoints are explicitly redeclared and asserted by `web/src/styles/theme.spec.ts`:

- `sm`: `40rem` (`640px`)
- `md`: `48rem` (`768px`)
- `lg`: `64rem` (`1024px`)
- `xl`: `80rem` (`1280px`)

Every page must have zero horizontal overflow (`scrollWidth <= innerWidth`) from `375px` mobile through `1440px` desktop.

## Component Primitives (`web/src/styles/kit.css`)

- **`.ff-card` / `.ff-card-raised`:** Tactile vault container with subtle inset top highlight and crisp 1px hull border.
- **`.ff-bay`:** Encrypted Cargo Bay dropzone with idle, drag-active (`data-dragging="true"`), encrypting (`data-state="active"`), and error (`data-state="error"`) states.
- **`.ff-btn` (`.ff-btn-primary`, `.ff-btn-secondary`, `.ff-btn-danger`, `.ff-btn-ghost`):** Tactile buttons with minimum `44px` touch target height, crisp press feedback, and visible 2px focus ring.
- **`.ff-tag` (`.ff-tag-teal`, `.ff-tag-amber`, `.ff-tag-crimson`, `.ff-tag-ok`, `.ff-tag-neutral`):** Status pills for E2EE verification, burn policy, expiry countdowns, and tamper alerts.
- **`.ff-lcd`:** Monospaced recessed telemetry readout (speeds, chunk indices, SHA-256 previews, 4-word BIP-39 codes).
- **`.ff-meter` / `.ff-meter-fill`:** Deterministic chunk progress track using width utility classes or native `<progress>` (zero inline styles).
- **`.ff-field` / `.ff-select`:** Recessed vault inputs with high-contrast borders and labels.

## Generated Art & Icons (`pnpm art`)

All SVG glyphs under `web/src/lib/art/` and raster icons under `web/static/icons/` are generated deterministically by `web/scripts/art/` with zero external runtime dependencies. Never hand-edit generated art files — update the generator and run `pnpm art`. `web/scripts/art.spec.ts` verifies zero drift and validates the 80% safe-zone margin of the maskable PWA icon.

## Verification

- **Contrast & invariants:** `pnpm test` runs `web/src/styles/theme.spec.ts` and `web/scripts/art.spec.ts`.
- **Preview kit:** `/style` (unlinked, `noindex`) renders Dark and Light themes side by side and toggleable.
- **Visual baselines:** `pnpm visual` captures Dark & Light scenes across Chromium, Firefox, and WebKit at desktop and phone sizes; `pnpm visual:compare` diffs pixel for pixel.
