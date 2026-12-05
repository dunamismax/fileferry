# FileFerry Design System — Swiss Editorial Vault

FileFerry's interface is a **Swiss Editorial Vault**: high-contrast monochrome architectural precision paired with surgical cryptographic status indicators. Every surface communicates physical containment, verifiable encryption, and clean ephemeral disposal — without decorative clutter, badge spam, tracking widgets, or layout shift.

## Core Principles

1. **Zero-knowledge clarity over marketing fluff.** The Cargo Bay (`/`) and Recipient Vault (`/d/[id]`) put file transfer, docked burn/retention controls, encryption status, and cryptographic verification front and center.
2. **Dark by default, Light first-class.** Dark mode (`data-theme="dark"`) uses pure zinc obsidian (`#09090b`) for calm instrument clarity; Light mode (`data-theme="light"`) uses crisp gallery paper (`#fafafa`). Both themes are set pre-paint before first render and pass WCAG 2.2 AA contrast on every token pair.
3. **Monochrome primary actions, surgical color semantics.** Primary actions use high-contrast monochrome fills (`#fafafa` on dark, `#09090b` on light). Emerald (`--ff-teal` / `--ff-ok`) is reserved strictly for cryptographic verification and active encryption; Amber is reserved strictly for burn-after-download and expiry warnings; Crimson is reserved strictly for destructive burns and tamper alerts.
4. **Tabular telemetry, zero layout shift.** Transfer speeds (`MB/s`), chunk counts (`12 / 40`), byte sizes, countdown timers, and hashes use `font-variant-numeric: tabular-nums` and reserved dimensions inside hairline-divided grids so active uploads never jitter.
5. **Strict CSP compliance & calm motion.** Zero inline `style="..."` attributes, zero `<style>` tags in rendered HTML, and zero infinite `transform` animations.

## Color Architecture

### Dark Theme (`data-theme="dark"`, default)

| Token | Value | Role |
| --- | --- | --- |
| `--ff-bg` | `#09090b` | Pure zinc obsidian canvas |
| `--ff-surface` | `#111114` | Primary architectural vault frames and cards |
| `--ff-surface-raised` | `#18181d` | Docked policy bars, recessed headers, raised sections |
| `--ff-well` | `#050507` | Recessed LCD readouts, segmented tracks, code wells, inputs |
| `--ff-border` | `#24242b` | Structural 1px hairline dividers |
| `--ff-border-strong` | `#3b3b47` | Vault frame borders and interactive outlines |
| `--ff-ink` | `#fafafa` | Primary text (>= 16:1 on surfaces) |
| `--ff-ink-secondary` | `#b8b8c4` | Body copy and labels (>= 9:1 on surfaces) |
| `--ff-ink-muted` | `#8e8e9c` | Metadata and hints (>= 5.6:1 on raised surfaces; never dimmed with `opacity`) |
| `--ff-primary-solid` | `#fafafa` | Primary monochrome button fill (paired with `#09090b` ink, >= 19:1) |
| `--ff-teal` / `--ff-ok` | `#34d399` | Surgical emerald E2EE verification, focus rings, progress fill |
| `--ff-teal-soft` | `#0a2417` | Verified E2EE badge surface (paired with `#86efac` ink) |
| `--ff-amber` | `#fbbf24` | Burn-after-download & expiry warning accent |
| `--ff-amber-soft` | `#261907` | Burn/expiry banner & badge surface (paired with `#fcd34d` ink) |
| `--ff-crimson` | `#f87171` | Destructive / tamper / revoked text accent |
| `--ff-crimson-solid` | `#b91c1c` | Destructive button fill (paired with `#ffffff` ink, >= 6.4:1) |
| `--ff-crimson-soft` | `#2a0e12` | Tamper/error alert surface (paired with `#fca5a5` ink) |

### Light Theme (`data-theme="light"`)

| Token | Value | Role |
| --- | --- | --- |
| `--ff-bg` | `#fafafa` | Gallery paper canvas |
| `--ff-surface` | `#ffffff` | Primary architectural vault frames and cards |
| `--ff-surface-raised` | `#f2f2f5` | Docked policy bars, recessed headers, raised sections |
| `--ff-well` | `#eaeaef` | Recessed LCD readouts, segmented tracks, code wells, inputs |
| `--ff-border` | `#e0e0e7` | Structural 1px hairline dividers |
| `--ff-border-strong` | `#b4b4c2` | Vault frame borders and interactive outlines |
| `--ff-ink` | `#09090b` | Primary text (>= 16:1 on surfaces) |
| `--ff-ink-secondary` | `#3b3b44` | Body copy and labels (>= 9.3:1 on surfaces) |
| `--ff-ink-muted` | `#555562` | Metadata and hints (>= 6.1:1 on raised surfaces; never dimmed with `opacity`) |
| `--ff-primary-solid` | `#09090b` | Primary monochrome button fill (paired with `#ffffff` ink, >= 19:1) |
| `--ff-teal` / `--ff-ok` | `#046c4e` | Surgical emerald E2EE verification, focus rings, progress fill |
| `--ff-teal-soft` | `#d1fae5` | Verified E2EE badge surface (paired with `#065f46` ink) |
| `--ff-amber` | `#92400e` | Burn-after-download & expiry warning accent |
| `--ff-amber-soft` | `#fef3c7` | Burn/expiry banner & badge surface (paired with `#78350f` ink) |
| `--ff-crimson` | `#b91c1c` | Destructive / tamper / revoked text accent |
| `--ff-crimson-solid` | `#b91c1c` | Destructive button fill (paired with `#ffffff` ink, >= 6.4:1) |
| `--ff-crimson-soft` | `#fee2e2` | Tamper/error alert surface (paired with `#991b1b` ink) |

## Breakpoints and Responsive Layout

Tailwind CSS 4 tokens live in `web/src/styles/theme.css`. Because `--*: initial` resets defaults, breakpoints are explicitly redeclared and asserted by `web/src/styles/theme.spec.ts`:

- `sm`: `40rem` (`640px`)
- `md`: `48rem` (`768px`)
- `lg`: `64rem` (`1024px`)
- `xl`: `80rem` (`1280px`)

Every page maintains zero horizontal overflow (`scrollWidth <= innerWidth`) from `375px` mobile through `1440px` desktop.

## Component Primitives (`web/src/styles/kit.css`)

- **`.ff-masthead` / `.ff-nav-link`:** Full-width single-row hairline masthead with borderless typographic links and compact right-aligned controls.
- **`.ff-vault-frame`:** Primary architectural vault frame (`border-strong`, `rounded-2xl`, `overflow-hidden`) composing the Cargo Bay + docked policy bar, active telemetry deck, Share Card, and `/d/[id]` Recipient Vault.
- **`.ff-bay` / `.ff-policy-dock` / `.ff-seg-track`:** 32px blueprint-grid Encrypted Cargo Bay paired with a recessed docked policy chamber holding segmented retention/download rockers (`ff-pill`) and passphrase control.
- **`.ff-btn` (`.ff-btn-primary`, `.ff-btn-secondary`, `.ff-btn-danger`, `.ff-btn-ghost`):** High-contrast tactile buttons (`44px` minimum target height) with monochrome primary fill and crisp 2px focus outlines.
- **`.ff-burn-banner` / `.ff-tag` / `.ff-lcd` / `.ff-meter`:** Full-width burn-after-download warnings, semantic status badges, recessed tabular readouts, and native `<progress>` meters.

## Generated Art & Icons (`pnpm art`)

All SVG glyphs under `web/src/lib/art/` and raster icons under `web/static/icons/` are generated deterministically by `web/scripts/art/` with zero external runtime dependencies. Never hand-edit generated art files — update the generator and run `pnpm art`. `web/scripts/art.spec.ts` verifies zero drift and validates the 80% safe-zone margin of the maskable PWA icon.

## Verification

- **Contrast & invariants:** `pnpm test` runs `web/src/styles/theme.spec.ts` and `web/scripts/art.spec.ts`.
- **Preview kit:** `/style` (unlinked, `noindex`) renders Dark and Light themes side by side and toggleable.
- **Visual baselines:** `pnpm visual` captures Dark & Light scenes across Chromium, Firefox, and WebKit at desktop and phone sizes; `pnpm visual:compare` diffs pixel for pixel.
