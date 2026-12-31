# Luminovia Design System 2027 — Balanced Tonal Shimmer Verwaltungs-CMS

**Leitmotiv:** _Opaque High-Contrast Surfaces · Soft Corner Shimmer on Toned Tiles · Deep Obsidian-Navy Rail · Executive Royal Blue Accent · Pure Neutral Lists & Tables_

Die verbindlichen CSS-Tokens und Oberflächen-Rezepte liegen in [`app/assets/css/main.css`](../app/assets/css/main.css), die `@nuxt/ui` v4 Komponenten-Defaults in [`app/app.config.ts`](../app/app.config.ts) und die Nuxt-4-View-Transition-Konfiguration (`experimental.viewTransition: true`) in [`nuxt.config.ts`](../nuxt.config.ts).

---

## 1. Farbpalette & Balanced Tonal Shimmer Tokens

### Core Surfaces & Contrast Tokens (Light & Dark)

| Token                        | Light (Crisp Porcelain)     | Dark (Slate Obsidian)       | Verwendung                                                                                          |
| ---------------------------- | --------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------- |
| `--lum-canvas`               | `#f3f5f9`                   | `#090d16`                   | Seitenhintergrund mit dezentem ambientem Blau-/Mint-Schimmer oben (null blurry Neon-Blobs)          |
| `--lum-surface`              | `#ffffff`                   | `#111827`                   | 100 % deckende Basisfläche für Karten, Tabellen & Panels (optimale Lesbarkeit & Kontrast)           |
| `--lum-surface-glass`        | `rgba(255, 255, 255, 0.94)` | `rgba(17, 24, 39, 0.92)`    | Topbar mit dezentem `blur(12px)`                                                                    |
| `--lum-surface-glass-strong` | `#ffffff`                   | `#172033`                   | Stark kontrastierende Container & Auth-Flächen (Popovers sind 100 % deckend: `#ffffff` / `#111a2e`) |
| `--lum-surface-muted`        | `#f8fafc`                   | `#172033`                   | Subtile Container, Hover-Flächen & Shimmer-Basis                                                    |
| `--lum-elevated`             | `#ffffff`                   | `#1e293b`                   | Abgehobene Modals / Slideovers                                                                      |
| `--lum-hairline`             | `#e2e8f0`                   | `#243044`                   | Klare 1px-Haarlinien & Tabellenränder (auf `.tone-slate` & `.lum-card` unverändert neutral)         |
| `--lum-glass-border`         | `#e2e8f0`                   | `#243044`                   | Einheitliche Karten- und Panel-Rahmen                                                               |
| `--lum-glass-highlight`      | `rgba(255, 255, 255, 0.88)` | `rgba(255, 255, 255, 0.05)` | Subtiler oberer `inset`-Kantenreflex (u. a. in `.lum-orb`)                                          |
| `--tone-shimmer`             | `13%`                       | `16%`                       | Radialer Eck-Schimmer auf chromatischen `.tone-*` Tiles (`0%` auf `.tone-slate`)                    |
| `--tone-wash`                | `4.2%`                      | `5%`                        | Zarter Flächen-Verlauf auf chromatischen `.tone-*` Tiles (`0%` auf `.tone-slate`)                   |
| `--tone-border`              | `26%`                       | `28%`                       | Feine tonale Rahmenkante auf chromatischen `.tone-*` Tiles (`0%` auf `.tone-slate`)                 |
| `--lum-fg`                   | `#0f172a`                   | `#f8fafc`                   | Primärtext (hoher WCAG-Kontrast)                                                                    |
| `--lum-muted`                | `#475569`                   | `#94a3b8`                   | Sekundärtext & Labels                                                                               |
| `--lum-primary`              | `#1d4ed8`                   | `#60a5fa`                   | Executive Royal Blue für Primäraktionen & Fokusringe                                                |
| `--lum-primary-fg`           | `#ffffff`                   | `#0b1120`                   | Text auf Primärfarbe                                                                                |
| `--lum-accent`               | `#dbeafe`                   | `#1e3a5f`                   | Dezenter Akzent-Hintergrund für aktive Selektionen                                                  |

### Brand, Obsidian-Navy Sidebar Rail & Semantische Statusfarben

| Token                | Light     | Dark      | Verwendung                                              |
| -------------------- | --------- | --------- | ------------------------------------------------------- |
| `--lum-brand`        | `#1d4ed8` | `#1d4ed8` | Executive Royal Blue (`.btn-brand-gradient` Primär-CTA) |
| `--lum-brand-deep`   | `#1e40af` | `#1e40af` | Tiefer Blauton für Hover-/Verlaufsakzente               |
| `--lum-sidebar-from` | `#0b1222` | `#0b1222` | Deep Obsidian-Navy Sidebar Rail (Start)                 |
| `--lum-sidebar-mid`  | `#0f172a` | `#0f172a` | Deep Obsidian-Navy Sidebar Rail (Mitte)                 |
| `--lum-sidebar-to`   | `#0b1324` | `#0b1324` | Deep Obsidian-Navy Sidebar Rail (Ende)                  |
| `--lum-success`      | `#04684d` | `#64ebc4` | Bezahlt, Bestätigt, Freigeschaltet                      |
| `--lum-warning`      | `#824b00` | `#ffd773` | Offen, Frist-/Fälligkeits-Warnung, Wartend              |
| `--lum-danger`       | `#a32345` | `#ff9eb6` | Überfällig, Gesperrt, Abgelehnt, Storniert, Fehler      |

---

## 2. Die 8 redaktionellen Töne (KPIs, Kurse, Wiki & Micro-Badges)

Das System bildet den ausgewogenen **Zwischenton** zwischen zu bunten Regenbogen-Flächen und zu schlichtem Weiß: Jede Karte ruht auf einer **100 % deckenden Basis** (`#ffffff` / `#111827`). Auf **KPI-Tiles, Dashboard-Quick-Actions, Kurs-/Stellenbörsen-Karten, Vorlagen und Wiki-Hilfekarten** setzt `.tone-<name>` einen feinen Eck-Schimmer (`--tone-shimmer`), einen zarten Flächenverlauf (`--tone-wash`) und eine dezente Rahmenfarbe (`--tone-border`). Administrative Listen, Tabellen, Tickets, Logs, Settings und Kalenderzellen nutzen **`.tone-slate`** oder **`.lum-card`** und bleiben bewusst ruhig und neutral (`--tone-shimmer: 0%`).

| Ton      | Klasse         | Light Hex | Dark Hex  |
| -------- | -------------- | --------- | --------- |
| `blue`   | `.tone-blue`   | `#0f4fe0` | `#9bc0ff` |
| `sky`    | `.tone-sky`    | `#05619f` | `#66c7ff` |
| `mint`   | `.tone-mint`   | `#046b51` | `#64ebc4` |
| `yellow` | `.tone-yellow` | `#824d00` | `#ffd773` |
| `peach`  | `.tone-peach`  | `#9d4017` | `#ffb27e` |
| `lilac`  | `.tone-lilac`  | `#5e38b8` | `#cbb0ff` |
| `pink`   | `.tone-pink`   | `#a1254e` | `#ff9eb6` |
| `slate`  | `.tone-slate`  | `#3f516c` | `#b4c4de` |

---

## 3. Typografie, Bewegung & View Transitions

| Rolle                  | Font-Stack                                                                                  | Besonderheiten                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Display / Headings** | `'Space Grotesk', 'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, sans-serif` | `h1`, `h2`, `h3`, `.font-display` mit `letter-spacing: -0.025em`                   |
| **Body / UI**          | `'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif`          | `font-feature-settings: 'cv02', 'cv03', 'cv04', 'cv11'`                            |
| **Zahlen / Code**      | `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace`                          | `.font-mono-num` mit `font-variant-numeric: tabular-nums` für Beträge, IDs & Daten |

- **Bewegungskurve & Routenwechsel:** `--ease-spring: cubic-bezier(0.22, 1, 0.36, 1)` kombiniert mit der nativen **View Transitions API** (`experimental.viewTransition: true`).
- **Barrierefreiheit:** `@media (prefers-reduced-motion: reduce)` deaktiviert Animationen und Übergänge; `@media (forced-colors: active)` setzt `1px solid CanvasText`-Rahmen auf allen Karten- und Popover-Flächen.

---

## 4. Oberflächen-Rezepte, Popovers, Sidebar & Scrollbars

- **`.lum-app-canvas` (Ambient Canvas):** Vertikaler Neutral-Verlauf (`#f8fafd` → `#f1f5fb` Light, `#0d1322` → `#090d16` Dark) mit sehr dezenter Blau-/Mint-Atmosphäre oben — **null blurry `blur-*` DOM-Blobs**.
- **Deep Obsidian-Navy Sidebar Rail (`.sidebar-surface` + `.lum-glass-nav-active`):** Aufgeräumte, dunkle Navigationsleiste ([`app/components/organisms/AppNavySidebar.vue`](../app/components/organisms/AppNavySidebar.vue)) mit dezentem dualem Boden-Schimmer (Sky/Indigo), ruhigen Slate-Icon-Chips, klarem aktivem Zustand (`.lum-glass-nav-active`), **6-stelliger Commit-Version im Footer** (`commitHash`, identisch zu `GET /api/health` → `version`) und persistentem Einklapp-Zustand über `lum_sidebar_collapsed`.
- **Deckende Karten mit tonalem Schimmer & 100 % deckende Popovers:**
  - `.lum-glass-topbar`: Klare Kopfzeile mit `1px` Hairline (`#e2e8f0` / `#243044`), Breadcrumb/Kontext, Benachrichtigungsglocke und Profile Pill.
  - `.lum-card` & `.lum-glass-panel`: Rein neutrale, solide `#ffffff` / `#111827`-Flächen für Tabellen, Formulare, Logs & Einstellungen.
  - `.surface-tile`, `.surface-bento`, `.surface-hero`: 100 % deckende `#ffffff` / `#111827`-Basis mit feinem radialem Eck-Schimmer, zartem Flächen-Verlauf und `color-mix`-Rahmenfarbe bei chromatischen `.tone-*`-Klassen (`0%` neutral bei `.tone-slate`).
  - `.lum-orb`: Edelstein-artiger Icon-Chip mit sanftem tonalem Verlauf (`16%` → `6%`), `26%`-Rand und dezentem `inset`-Lichtreflex.
  - `.lum-glass-popover`: **100 % deckend** (`#ffffff` Light / `#111a2e` Dark, `opacity: 1`), `backdrop-filter: none`, ohne Durchscheinen darunterliegender Inhalte; öffnet mit sanftem Trigger-Origin-Pop (`lum-popover-pop`, `160ms var(--ease-spring)`, `transform-origin: top right`).
  - `.lum-glass-pill` & `.btn-brand-gradient`: Taktiles Press-Feedback (`transform: scale(0.98)` auf `:active`).
  - **Mobile-first Auth-Karten (`/login`, `/activate`):** Zentrierte `420px`/`440px`-Karten mit kompakter Kopfzeile, hauchfeiner 3px-Verlaufsakzentkante oben (Blau → Sky → Mint), Passwort-Sichtbarkeitsschalter und direkter Erreichbarkeit von E-Mail, Passwort und Submit ohne Scrollen auf `390×844`.
  - **Container-bewusstes Scaling (Handy · Tablet · Laptop · PC):** `<main>` nutzt Tailwind v4 `@container` (`@xl`/`@2xl`/`@4xl`/`@5xl`), sodass KPI-, Kurs-, Vorlagen-, Wiki-, Verzeichnis-, Finanz- und Log-Raster auf die **tatsächlich verfügbare Inhaltsbreite** (inkl. geöffneter/eingeklappter `AppNavySidebar`) reagieren statt nur auf die rohe Viewport-Breite; weite PC-Monitore atmen mit `2xl:max-w-[92rem] 2xl:px-10`. `viewport-fit=cover`, horizontale/untere `env(safe-area-inset-*)`-Paddings, `scroll-padding` gegen verdeckten Fokus (`WCAG 2.4.11`), `min-h-11`-Touch-Ziele in der mobilen Bottom-Navigation sowie horizontales Scrollen der Kalender-Wochenansicht verhindern Überläufe von `375px` bis `1920px`.
- **Dünne High-Contrast-Scrollbars (`.lum-scrollbar` / `.lum-scrollbar-dark`):**
  - Standardkonformes `scrollbar-width: thin` und `scrollbar-color` mit `>= 3:1` Kontrast (`#64748b` Light / `#7f95bc` Dark) sowie `@media (prefers-contrast: more)` und `@supports not (scrollbar-color: auto)` WebKit-Fallback.
  - **Scroll-State Edge Shadows:** `container-type: scroll-state` blendet über `@container scroll-state(scrollable: block-start | block-end)` dezente Schattenkanten ein, sobald weiterer Inhalt scrollbar ist.

---

## 5. Schlüssel-Komponenten (Filter, Profil-Popover & SVG-Analytics)

1. **`GlassFilterBar` ([`app/components/molecules/GlassFilterBar.vue`](../app/components/molecules/GlassFilterBar.vue)):** Einheitliche Such-, Status-, Themen-Label- (`course_labels`), Zeitraum- und Sortierleiste mit aktivem Filterzähler und Ein-Klick-Reset über Kurse, Stellenbörse, Verzeichnis, Rechnungen und Support hinweg.
2. **Profile Pill Popover ([`app/components/organisms/AppGlassTopbar.vue`](../app/components/organisms/AppGlassTopbar.vue)):** Kompakte Avatar-/Rollen-Pille in der Topbar, deren 100 % deckendes `.lum-glass-popover` Kontoinformationen, Schnellzugriff auf **`/profile`**, den **`DE`/`EN`-Sprachumschalter** (`lum_locale`, 1 Jahr), die **`Light` / `Dark` / `System`-Farbmoduswahl** und den Logout bündelt.
3. **Abhängigkeitsfreie SVG Finance & Utilization Charts ([`app/components/organisms/FinanceAnalyticsCharts.vue`](../app/components/organisms/FinanceAnalyticsCharts.vue)):** Reine, responsive Vektor-Diagramme ohne externe Chart-Bibliotheken für monatliche Umsatz-/Honorar-/Margen-Zeitreihen, Kosten-/Gewinn-Donuts und Dozenten-Auslastungsbalken (220-Arbeitstage-Basis) mit tabellarischen `JetBrains Mono`-Werten und Light/Dark-adaptiven `.tone-*`-Farben.

---

## 6. Die 3 festen Layout-Archetypen & 3-Tier Atomic UI

| Archetyp                        | Struktur                                                                                                                                                                        | Typische Ansichten                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **1. Card Grid + Modal**        | `GlassFilterBar` oben, responsives Kartenraster auf neutralen `#ffffff` / `#111827`-Flächen mit Mikro-Badge-Tönen; Details/Bearbeitung im zentrierten `UModal` (`rounded-3xl`). | Dashboard, Stellenbörse, Kurse & Vorlagen, Verzeichnis (Konten, Firmen, Dateien), Zweisprachiges Wiki, Export-Karten      |
| **2. Table + Slideover**        | Kompakter Tabellenbereich (`.lum-table-region` + `.lum-scrollbar`, Tabular-Zahlen in `JetBrains Mono`); Zeilenklick öffnet seitliches `USlideover` mit Aktionen & Verlauf.      | Rechnungen (mit 8-stufiger Fälligkeits-Dringlichkeit), Support-Tickets, Mail-Outbox & Audit-Logs                          |
| **3. Guided Multi-Step Wizard** | Geführter Schritt-für-Schritt-Prozess mit klarem Fortschritt, Validierung je Schritt, Vorschau und expliziter Bestätigung am Ende.                                              | 3-Schritt-Kursanlage (`Grunddaten & Labels` → `Termine & Zugang` → `Vergütung & Veröffentlichung`), `luminovia.v1`-Import |

- **Atoms:** `@nuxt/ui` v4 Primitives direkt verwenden (`UButton`, `UCard`, `UBadge`, `UModal`, `USlideover`, `UPopover`, `UInput`, `USelect`, …).
- **Molecules (`app/components/molecules/`):** Fokussierte Domänen-Bausteine (`GlassFilterBar`, `ToneAvatarOrb`, `KpiToneTile`, `PageHeroBanner`, `CompanyToneBadge`, `CourseStatusBadge`, `MoneyText`, `StarRatingInput`, `FilePreviewModal`, `ConfirmActionModal`).
- **Organisms (`app/components/organisms/`):** Zusammengesetzte Business-Widgets (`AppNavySidebar`, `AppGlassTopbar`, `FinanceAnalyticsCharts`, `CalendarView`, `CourseWizardModal`, `ImportExportWizard`, `InvoiceTableSlideover`, `SupportTicketSlideover`, `NotificationBellSlideover`).
