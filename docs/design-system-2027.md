# Luminovia Design System 2027 — Luminous Glassmorphism

**Leitmotiv:** _Ambient Aurora Mesh Canvas · Floating Midnight Glass Rail · Frosted Optical Glass · 8 Editorial Tones_

Die verbindlichen CSS-Tokens und Glas-Rezepte liegen in [`app/assets/css/main.css`](../app/assets/css/main.css), die `@nuxt/ui` v4 Komponenten-Defaults in [`app/app.config.ts`](../app/app.config.ts) und die Nuxt-4-View-Transition-Optimierungen (`experimental.viewTransition: true`) in [`nuxt.config.ts`](../nuxt.config.ts).

---

## 1. Farbpalette & Luminous Glass Tokens

### Core & Frosted Glass Tokens (Light & Dark)

| Token                        | Light (Aurora Porcelain)    | Dark (Midnight Obsidian)    | Verwendung                                                                                    |
| ---------------------------- | --------------------------- | --------------------------- | --------------------------------------------------------------------------------------------- |
| `--lum-canvas`               | `#eef3fb`                   | `#080d1a`                   | Basis des `.lum-app-canvas` Aurora-Hintergrunds                                               |
| `--lum-bg`                   | `#f6f9fe`                   | `#0c1324`                   | Weicher Arbeitsbereich                                                                        |
| `--lum-surface`              | `#ffffff`                   | `#131c31`                   | Solide Referenzfläche                                                                         |
| `--lum-surface-glass`        | `rgba(255, 255, 255, 0.72)` | `rgba(17, 25, 45, 0.66)`    | Transluzente Karten, Topbar & Bento-Flächen                                                   |
| `--lum-surface-glass-strong` | `rgba(255, 255, 255, 0.86)` | `rgba(20, 30, 54, 0.84)`    | Hover-Zustände & Auth-Flächen (schwebende Popovers sind 100 % deckend: `#ffffff` / `#111a2e`) |
| `--lum-surface-muted`        | `#ebf1fa`                   | `#1b2640`                   | Subtile Container & Shimmer-Basis                                                             |
| `--lum-elevated`             | `#ffffff`                   | `#1f2d4b`                   | Abgehobene Modals / Slideovers                                                                |
| `--lum-hairline`             | `rgba(20, 35, 59, 0.10)`    | `rgba(186, 206, 240, 0.14)` | Feine Haarlinien                                                                              |
| `--lum-glass-border`         | `rgba(255, 255, 255, 0.82)` | `rgba(255, 255, 255, 0.12)` | Lichtbrechende Glaskante                                                                      |
| `--lum-glass-highlight`      | `rgba(255, 255, 255, 0.94)` | `rgba(255, 255, 255, 0.16)` | Oberer `inset`-Glanzlichtsaum                                                                 |
| `--lum-fg`                   | `#101e36`                   | `#f2f5fc`                   | Primärtext                                                                                    |
| `--lum-muted`                | `#42516b`                   | `#b2c1db`                   | Sekundärtext & Labels                                                                         |
| `--lum-primary`              | `#0f4fe0`                   | `#9bc0ff`                   | Primäraktion & Fokusringe                                                                     |
| `--lum-primary-fg`           | `#ffffff`                   | `#0b1a36`                   | Text auf Primärfarbe                                                                          |

### Brand, Floating Midnight Glass Rail & Semantische Statusfarben

| Token                | Light     | Dark      | Verwendung                                                                |
| -------------------- | --------- | --------- | ------------------------------------------------------------------------- |
| `--lum-brand`        | `#0758ff` | `#0758ff` | Optical Cobalt (einziger CTA-Verlauf pro Seite via `.btn-brand-gradient`) |
| `--lum-brand-deep`   | `#4f46e5` | `#4f46e5` | Indigo-Endpunkt von `.btn-brand-gradient`                                 |
| `--lum-sidebar-from` | `#0a1736` | `#0a1736` | Floating Midnight Glass Rail (Start)                                      |
| `--lum-sidebar-mid`  | `#0e1f47` | `#0e1f47` | Floating Midnight Glass Rail (Mitte)                                      |
| `--lum-sidebar-to`   | `#0b1838` | `#0b1838` | Floating Midnight Glass Rail (Ende)                                       |
| `--lum-success`      | `#04684d` | `#64ebc4` | Bezahlt, Bestätigt, Freigeschaltet                                        |
| `--lum-warning`      | `#824b00` | `#ffd773` | Offen, Frist-/Fälligkeits-Warnung, Wartend                                |
| `--lum-info`         | `#065d91` | `#6ec6fa` | Information, Laufend                                                      |
| `--lum-danger`       | `#a32345` | `#ff9eb6` | Überfällig, Gesperrt, Abgelehnt, Storniert, Fehler                        |

---

## 2. Die 8 redaktionellen Töne (Editorial Tones — WCAG AA auf Glas)

Jedes Unternehmen (`companies.labelTone`), Themen-Label (`course_labels.tone`), persönlicher Kalendereintrag (`calendar_events.tone`) und Wiki-Thema (`wiki_articles.tone`) referenziert einen der 8 semantischen Töne über `.tone-<name>`:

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

| Rolle                  | Font-Stack                                                                   | Besonderheiten                                                                     |
| ---------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Display / Headings** | `'Space Grotesk', 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif` | `h1`, `h2`, `h3`, `.font-display` mit `letter-spacing: -0.025em`                   |
| **Body / UI**          | `'Inter', ui-sans-serif, system-ui, -apple-system, sans-serif`               | `font-feature-settings: 'cv02', 'cv03', 'cv04', 'cv11'`                            |
| **Zahlen / Code**      | `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace`           | `.font-mono-num` mit `font-variant-numeric: tabular-nums` für Beträge, IDs & Daten |

- **Bewegungskurve & Routenwechsel:** `--ease-spring: cubic-bezier(0.22, 1, 0.36, 1)` kombiniert mit der nativen **View Transitions API** (`experimental.viewTransition: true`).
- **Barrierefreiheit:** `@media (prefers-reduced-motion: reduce)` reduziert sämtliche Animationen und Übergänge auf `0.01ms`; `@media (forced-colors: active)` setzt `1px solid CanvasText`-Rahmen auf allen Glas- und Bento-Flächen.

---

## 4. 2027 Luminous Glassmorphism Rezepte & Scrollbars

- **`.lum-app-canvas` (Calm Aurora Mesh):** Dezentes, fixiertes `::before`-Verlaufsgeflecht in Luminovia-Blau & Slate für ruhige Tiefe ohne unruhigen Farbmix.
- **Floating Midnight Glass Rail (`.sidebar-surface` + `.lum-glass-nav-active`):** Schwebende, abgerundete Navigation (`AppNavySidebar.vue`) mit den **4 spielerischen, weich gefederten Luminovia-Pastelltropfen** am unteren Rand, feinem `inset`-Glanzlicht, dezenten Pastell-Icon-Badges (ruhiges Slate für Protokolle/Einstellungen/Profil) und hinterleuchteter aktiver Glas-Pille (`backdrop-filter: blur(12px)`).
- **Optical Glass Primitives & 100 % Deckkraft auf Popovers:**
  - `.lum-glass-topbar`: Schwebende Kopfzeile (`blur(22px) saturate(180%)`) mit Breadcrumb/Kontext, Benachrichtigungsglocke und Profile Glass Pill.
  - `.lum-glass-panel` & `.lum-card` / `.lum-card-interactive`: Gefrostete Karten (`blur(20px–22px)`, `border-radius: 1.5rem`) mit Lichtkante und sanftem Hover-Lift.
  - `.lum-glass-popover` & `.lum-glass-pill`: Schwebende Popovers sind **100 % deckend** (`#ffffff` Light / `#111a2e` Dark, `opacity: 1`, `z-[70]`) ohne Durchscheinen darunterliegender Inhalte und öffnen per sanftem Trigger-Origin-Pop; `.lum-glass-pill` und `.btn-brand-gradient` bieten taktiles `scale(0.98)` Press-Feedback.
  - `.surface-hero` / `.surface-tile` / `.surface-bento` & `.lum-bento-glow`: Ausbalancierte Ton-Flächen (`color-mix(in oklab, ...)`, `4 %–12 %` Wash) — KPI-Kacheln & Hero-Banners setzen elegante Akzente, Inhaltslisten (`/logs`, `/support`) bleiben ruhiges Porcelain/Obsidian (`tone-slate`).
- **Dünne High-Contrast-Scrollbars (`.lum-scrollbar` / `.lum-scrollbar-dark`):**
  - Nutzt standardkonformes `scrollbar-width: thin` und `scrollbar-color` mit `>= 3:1` Kontrast (`#64748b` Light / `#7f95bc` Dark) sowie `@media (prefers-contrast: more)` Maximal-Kontrast und einem gekapselten `@supports not (scrollbar-color: auto)` WebKit-Fallback (`6px` Pillen-Thumb).
  - **Scroll-State Edge Shadows:** `container-type: scroll-state` blendet über `@container scroll-state(scrollable: block-start | block-end)` (mit `animation-timeline: scroll()` Fallback) dezente, klebrige Schattenkanten oben und unten ein, sobald weiterer Inhalt scrollbar ist.

---

## 5. Schlüssel-Komponenten (Filter, Profil-Popover & SVG-Analytics)

1. **`GlassFilterBar` ([`app/components/molecules/GlassFilterBar.vue`](../app/components/molecules/GlassFilterBar.vue)):** Einheitliche, gefrostete Such-, Status-, Themen-Label- (`course_labels`), Zeitraum- und Sortierleiste mit aktivem Filterzähler und Ein-Klick-Reset über Kurse, Stellenbörse, Verzeichnis, Rechnungen und Support hinweg.
2. **Profile Glass Pill Popover ([`app/components/organisms/AppGlassTopbar.vue`](../app/components/organisms/AppGlassTopbar.vue)):** Kompakte Avatar-/Rollen-Glas-Pille in der Topbar, deren `.lum-glass-popover` Kontoinformationen, Schnellzugriff auf **`/profile`**, den direkten **`DE`/`EN`-Sprachumschalter** sowie die **`Light` / `Dark` / `System`-Farbmoduswahl** und den Logout bündelt.
3. **Abhängigkeitsfreie SVG Finance & Utilization Charts ([`app/components/organisms/FinanceAnalyticsCharts.vue`](../app/components/organisms/FinanceAnalyticsCharts.vue)):** Reine, responsive Vektor-Diagramme ohne externe Chart-Bibliotheken für monatliche Umsatz-/Honorar-/Margen-Zeitreihen, Kosten-/Gewinn-Donuts und Dozenten-Auslastungsbalken (220-Arbeitstage-Basis) mit tabellarischen `JetBrains Mono`-Werten und Light/Dark-adaptiven `.tone-*`-Farben.

---

## 6. Die 3 festen Layout-Archetypen & 3-Tier Atomic UI

| Archetyp                        | Struktur                                                                                                                                                                              | Typische Ansichten                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **1. Card Grid + Modal**        | `GlassFilterBar` oben, responsives Glas-Bento-Kartenraster mit `.tone-*`-Akzenten; Detailansicht, Konditionsbestätigung oder Bearbeitung öffnet zentriertes `UModal` (`rounded-3xl`). | Dashboard, Stellenbörse, Kurse & Vorlagen, Verzeichnis (Konten, Firmen, Dateien), Zweisprachiges Wiki, Export-Karten      |
| **2. Table + Slideover**        | Kompakter Tabellenbereich (`.lum-table-region` + `.lum-scrollbar`, Tabular-Zahlen in `JetBrains Mono`); Zeilenklick öffnet seitliches `USlideover` mit Aktionen, Zuweisung & Verlauf. | Rechnungen (mit 8-stufiger Fälligkeits-Dringlichkeit), Support-Tickets, Mail-Outbox & Audit-Logs                          |
| **3. Guided Multi-Step Wizard** | Geführter Schritt-für-Schritt-Prozess mit klarem Fortschritt, Validierung je Schritt, Vorschau und expliziter Bestätigung am Ende.                                                    | 3-Schritt-Kursanlage (`Grunddaten & Labels` → `Termine & Zugang` → `Vergütung & Veröffentlichung`), `luminovia.v1`-Import |

- **Atoms:** `@nuxt/ui` v4 Primitives direkt verwenden (`UButton`, `UCard`, `UBadge`, `UModal`, `USlideover`, `UPopover`, `UInput`, `USelect`, …).
- **Molecules (`app/components/molecules/`):** Fokussierte Domänen-Bausteine (`GlassFilterBar`, `ToneAvatarOrb`, `KpiToneTile`, `PageHeroBanner`, `CompanyToneBadge`, `CourseStatusBadge`, `MoneyText`, `StarRatingInput`, `FilePreviewModal`, `ConfirmActionModal`).
- **Organisms (`app/components/organisms/`):** Zusammengesetzte Business-Widgets (`AppNavySidebar`, `AppGlassTopbar`, `FinanceAnalyticsCharts`, `CalendarView`, `CourseWizardModal`, `ImportExportWizard`, `InvoiceTableSlideover`, `SupportTicketSlideover`, `NotificationBellSlideover`).
