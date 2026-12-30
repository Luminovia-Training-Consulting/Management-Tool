# Luminovia Design System 2027

**Leitmotiv:** _Porcelain Canvas · Signature Navy Rail · Optical Cobalt · 8 Editorial Tones_

Die verbindlichen CSS-Tokens liegen in [`app/assets/css/main.css`](../app/assets/css/main.css), die `@nuxt/ui` v4 Komponenten-Defaults in [`app/app.config.ts`](../app/app.config.ts).

---

## 1. Farbpalette (Porcelain / Navy / Cobalt)

### Core Tokens (Light & Dark)

| Token                 | Light (Porcelain) | Dark      | Verwendung                        |
| --------------------- | ----------------- | --------- | --------------------------------- |
| `--lum-canvas`        | `#f6f8fb`         | `#0f141f` | Seiten-Hintergrund                |
| `--lum-bg`            | `#f9fafc`         | `#131926` | Weicher Arbeitsbereich            |
| `--lum-surface`       | `#ffffff`         | `#1a2233` | Karten, Tabellen, Modals          |
| `--lum-surface-muted` | `#f1f4f9`         | `#202a3d` | Subtile Container & Shimmer-Basis |
| `--lum-elevated`      | `#ffffff`         | `#243047` | Abgehobene Popover / Slideover    |
| `--lum-hairline`      | `#dce3ee`         | `#2e3a52` | Feine Rahmenlinien                |
| `--lum-fg`            | `#14233b`         | `#f1f4fb` | Primärtext                        |
| `--lum-muted`         | `#4a5870`         | `#b6c3d8` | Sekundärtext & Labels             |
| `--lum-primary`       | `#1749b5`         | `#a8c6ff` | Primäraktion & Links              |
| `--lum-primary-fg`    | `#ffffff`         | `#122341` | Text auf Primärfarbe              |
| `--lum-secondary`     | `#ebf1fa`         | `#2a3448` | Sekundärflächen                   |
| `--lum-accent`        | `#dfe9ff`         | `#30446d` | Akzent-Highlights                 |

### Brand, Navy Sidebar & Semantische Statusfarben

| Token                | Light     | Dark      | Verwendung                                                                |
| -------------------- | --------- | --------- | ------------------------------------------------------------------------- |
| `--lum-brand`        | `#0758ff` | `#0758ff` | Optical Cobalt (einziger CTA-Verlauf pro Seite via `.btn-brand-gradient`) |
| `--lum-brand-deep`   | `#0648d8` | `#0648d8` | Endpunkt `.btn-brand-gradient`                                            |
| `--lum-sidebar-from` | `#0c2047` | `#0c2047` | Signature Navy Rail (Start)                                               |
| `--lum-sidebar-to`   | `#102345` | `#102345` | Signature Navy Rail (Ende)                                                |
| `--lum-success`      | `#066647` | `#72eac6` | Bezahlt, Bestätigt, Erfolgreich                                           |
| `--lum-warning`      | `#855000` | `#ffd57b` | Offen, Frist-Hinweis, Wartend                                             |
| `--lum-info`         | `#0b6288` | `#78c8f5` | Information, Laufend                                                      |
| `--lum-danger`       | `#a8293c` | `#ffa5b7` | Gesperrt, Abgelehnt, Storniert, Fehler                                    |

**Signature Sidebar Color Drops** (`.sidebar-surface`):

- `--lum-blob-blue`: `#4264ec`
- `--lum-blob-mint`: `#b8edd9`
- `--lum-blob-yellow`: `#ffdb76`
- `--lum-blob-coral`: `#ffae9a`

---

## 2. Die 8 redaktionellen Töne (Editorial Tones)

Jedes Unternehmen (`companies.labelTone`) und Wiki-Thema (`wiki_articles.tone`) referenziert einen der 8 semantischen Töne über `.tone-<name>`:

| Ton      | Klasse         | Light Hex | Dark Hex  |
| -------- | -------------- | --------- | --------- |
| `blue`   | `.tone-blue`   | `#1749b5` | `#a8c6ff` |
| `sky`    | `.tone-sky`    | `#0e5e96` | `#70c1ff` |
| `mint`   | `.tone-mint`   | `#08664e` | `#72eac6` |
| `yellow` | `.tone-yellow` | `#805100` | `#ffd57b` |
| `peach`  | `.tone-peach`  | `#9b4519` | `#ffb985` |
| `lilac`  | `.tone-lilac`  | `#6643ac` | `#cfb6ff` |
| `pink`   | `.tone-pink`   | `#9c364b` | `#ffa5b7` |
| `slate`  | `.tone-slate`  | `#485972` | `#b4c2d8` |

---

## 3. Typografie & Bewegung

| Rolle                  | Font-Stack                                                                   | Besonderheiten                                                                     |
| ---------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Display / Headings** | `'Space Grotesk', 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif` | `h1`, `h2`, `h3`, `.font-display` mit `letter-spacing: -0.025em`                   |
| **Body / UI**          | `'Inter', ui-sans-serif, system-ui, -apple-system, sans-serif`               | `font-feature-settings: 'cv02', 'cv03', 'cv04', 'cv11'`                            |
| **Zahlen / Code**      | `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace`           | `.font-mono-num` mit `font-variant-numeric: tabular-nums` für Beträge, IDs & Daten |

- **Bewegungskurve:** `--ease-spring: cubic-bezier(0.22, 1, 0.36, 1)`.
- **Barrierefreiheit:** `@media (prefers-reduced-motion: reduce)` reduziert alle Animationen und Übergänge auf `0.01ms`.

---

## 4. Oberflächen-Rezepte & `@nuxt/ui` v4 Defaults

- **`.btn-brand-gradient`**: Höchstens **eine** prominente Cobalt-Primäraktion pro Seite.
- **`.lum-card` / `.lum-card-interactive`**: `border-radius: 1.5rem`, dezenter Hairline-Rand, sanftes Anheben beim Hover.
- **`.surface-hero` / `.surface-tile` / `.surface-bento`**: Farbige, abgerundete Bento-Flächen (`1.5rem`–`1.75rem`) aus `--tone` via `color-mix(in oklab, ...)` (`--hero-wash: 15%/20%`, `--tint-wash: 8%/12%`, `--tint-wash-strong: 13%/18%` für Light/Dark) inkl. `*-interactive`-Hover-Physik.
- **`.lum-orb` & `.lum-subtile`**: Runde Monogramm-/Icon-Orbs (`border-radius: 9999px`) und sanfte innere Kapsel-Kacheln (`1rem`).
- **`.lum-pill-tone` / `.lum-event-pill`**: Firmen- und Kalender-Markierungen mit `3px` linker Akzentkante.
- **`.lum-table-region`**: Horizontales Scrollen mit Sticky-`<thead>`, `container-type: inline-size` und schwebenden abgerundeten Zeilen-Kacheln (`border-separate border-spacing-y-2.5`).
- **Barrierefreiheit:** `@media (forced-colors: active)` erzwingt klare `1px solid CanvasText`-Rahmen auf allen Bento-Flächen.
- **Komponenten-Defaults (`app/app.config.ts`)**: `colors.primary: 'blue'`, `colors.neutral: 'slate'`, Buttons/Inputs/Selects mit `min-h-10 rounded-xl`, Cards `rounded-3xl`, Modals `rounded-3xl`, Badges `rounded-full`.

---

## 5. Die 3 festen Layout-Archetypen

Jede Ansicht in der Applikation folgt genau einem von drei wiederkehrenden Interaktionsmustern:

| Archetyp                        | Struktur                                                                                                                                                                                       | Typische Ansichten                                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **1. Card Grid + Modal**        | Such-/Filterleiste oben, responsives farbiges Bento-Kartenraster mit `.tone-*`-Akzenten; Detailansicht, Konditionsbestätigung oder Bearbeitung öffnet zentriertes `UModal` (`rounded-3xl`).    | Dashboard, Stellenbörse, Kurse & Vorlagen, Verzeichnis (Dozenten, Firmen, Dateien), Zweisprachiges Wiki, Export-Karten |
| **2. Table + Slideover**        | Kompakter Tabellenbereich (`.lum-table-region`, schwebende abgerundete Zeilen-Kacheln, Tabular-Zahlen in `JetBrains Mono`); Zeilenklick öffnet seitliches `USlideover` mit Aktionen & Verlauf. | Rechnungen, Support-Tickets, Mail-Outbox (Logs & Auswertungen als Bento-Tile-Grids)                                    |
| **3. Guided Multi-Step Wizard** | Geführter Schritt-für-Schritt-Prozess mit klarem Fortschritt, Validierung je Schritt, Vorschau und expliziter Bestätigung am Ende.                                                             | 3-Schritt-Kursanlage (`Grunddaten` → `Termine & Zugang` → `Vergütung & Veröffentlichung`), JSON-/ZIP-Import-Assistent  |

---

## 6. 3-Tier Light Atomic UI

1. **Atoms:** `@nuxt/ui` v4 Primitives direkt verwenden (`UButton`, `UCard`, `UBadge`, `UModal`, `USlideover`, `UInput`, `USelect`, …) — keine unnötigen Wrapper-Kopien.
2. **Molecules (`app/components/molecules/`):** Kleine, fokussierte Domänen-Bausteine (`ToneAvatarOrb`, `KpiToneTile`, `PageHeroBanner`, Status-/Ton-Badges, Währungs-/Datumsanzeige).
3. **Organisms (`app/components/organisms/`):** Zusammengesetzte Business-Widgets (z. B. Kalender + Day Inspector, Kurs-Wizard, Import-Vorschau, Rechnungs-Panel).

Alle Komponenten müssen sowohl in **Light & Dark** als auch in **Deutsch & Englisch** (`shared/i18n/messages.ts`) sauber funktionieren.
