# Luminovia Design System 2027 — Business-Elegant Verwaltungs-CMS

**Leitmotiv:** _Neutral High-Contrast Surfaces · Deep Obsidian-Navy Rail · Executive Royal Blue Accent · 8 Micro-Badge Tones_

Die verbindlichen CSS-Tokens und Oberflächen-Rezepte liegen in [`app/assets/css/main.css`](../app/assets/css/main.css), die `@nuxt/ui` v4 Komponenten-Defaults in [`app/app.config.ts`](../app/app.config.ts) und die Nuxt-4-View-Transition-Konfiguration (`experimental.viewTransition: true`) in [`nuxt.config.ts`](../nuxt.config.ts).

---

## 1. Farbpalette & Neutral Business-Elegant Tokens

### Core Surfaces & Contrast Tokens (Light & Dark)

| Token                        | Light (Crisp Porcelain)     | Dark (Slate Obsidian)       | Verwendung                                                                                          |
| ---------------------------- | --------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------- |
| `--lum-canvas`               | `#f3f5f9`                   | `#090d16`                   | Neutraler Seitenhintergrund mit ruhigem vertikalem Verlauf (keine Aurora-/Neon-Blobs)               |
| `--lum-surface`              | `#ffffff`                   | `#111827`                   | Solide Standardfläche für Karten, Tabellen & Panels (keine Regenbogen-Washes)                       |
| `--lum-surface-glass`        | `rgba(255, 255, 255, 0.94)` | `rgba(17, 24, 39, 0.92)`    | Topbar mit dezentem `blur(12px)`                                                                    |
| `--lum-surface-glass-strong` | `#ffffff`                   | `#172033`                   | Stark kontrastierende Container & Auth-Flächen (Popovers sind 100 % deckend: `#ffffff` / `#111a2e`) |
| `--lum-surface-muted`        | `#f8fafc`                   | `#172033`                   | Subtile Container, Hover-Flächen & Shimmer-Basis                                                    |
| `--lum-elevated`             | `#ffffff`                   | `#1e293b`                   | Abgehobene Modals / Slideovers                                                                      |
| `--lum-hairline`             | `#e2e8f0`                   | `#243044`                   | Klare 1px-Haarlinien & Tabellenränder                                                               |
| `--lum-glass-border`         | `#e2e8f0`                   | `#243044`                   | Einheitliche Karten- und Panel-Rahmen                                                               |
| `--lum-glass-highlight`      | `rgba(255, 255, 255, 0.85)` | `rgba(255, 255, 255, 0.04)` | Subtiler oberer `inset`-Kantenreflex                                                                |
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

## 2. Die 8 redaktionellen Töne (Micro-Badges, Status-Pills & Termin-Chips)

Farbtöne werden **bewusst sparsam** eingesetzt — **keine vollflächigen Regenbogen-Karten**, sondern neutrale `#ffffff` / `#111827`-Karten mit feiner Farbcodierung an Mikro-Badges, Status-Pills, Avataren und Kalender-Chips. Jedes Unternehmen (`companies.labelTone`), Themen-Label (`course_labels.tone`), persönlicher Kalendereintrag (`calendar_events.tone`) und Wiki-Thema (`wiki_articles.tone`) referenziert einen der 8 semantischen Töne über `.tone-<name>`:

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

- **`.lum-app-canvas` (Neutral Canvas):** Ruhiger, vertikaler Neutral-Verlauf (`#f8fafc` → `#f2f5f9` Light, `#0d1320` → `#090d16` Dark) — **null blurry Neon-Blobs**, null Aurora-Farbwolken.
- **Deep Obsidian-Navy Sidebar Rail (`.sidebar-surface` + `.lum-glass-nav-active`):** Aufgeräumte, dunkle Navigationsleiste ([`app/components/organisms/AppNavySidebar.vue`](../app/components/organisms/AppNavySidebar.vue)) mit:
  - **Null Pastelltropfen** und ruhigen, einheitlichen **Slate-Icon-Chips** für alle Menüpunkte.
  - Klarem aktivem Navigationszustand (`.lum-glass-nav-active`, Royal-Blue-Tint `rgba(37, 99, 235, 0.24)` + `1px` Kante).
  - **6-stelliger Commit-Version im Footer** (`commitHash`, z. B. `abc123`, identisch zu `GET /api/health` → `version`) für eindeutige Deployment-Prüfung.
  - Persistentem Einklapp-Zustand über das 1-Jahres-Cookie `lum_sidebar_collapsed`.
- **Solide Karten & 100 % deckende Popovers:**
  - `.lum-glass-topbar`: Klare Kopfzeile mit `1px` Hairline (`#e2e8f0` / `#243044`), Breadcrumb/Kontext, Benachrichtigungsglocke und Profile Pill.
  - `.lum-glass-panel`, `.lum-card`, `.surface-tile`, `.surface-bento`, `.surface-hero`: Solide, hochkontrastige `#ffffff` / `#111827`-Flächen (`backdrop-filter: none`, `background-image: none`) mit feiner `1px`-Hairline und ruhigem Hover-Border-Highlight — **null vollflächige Regenbogen-Washes**.
  - `.lum-glass-popover`: **100 % deckend** (`#ffffff` Light / `#111a2e` Dark, `opacity: 1`), `backdrop-filter: none`, ohne Durchscheinen darunterliegender Inhalte; öffnet mit sanftem Trigger-Origin-Pop (`lum-popover-pop`, `160ms var(--ease-spring)`, `transform-origin: top right`).
  - `.lum-glass-pill` & `.btn-brand-gradient`: Taktiles Press-Feedback (`transform: scale(0.98)` auf `:active`).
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
