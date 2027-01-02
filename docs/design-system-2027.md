# Luminovia Design System 2027 — Pastel-Tinted Verwaltungs-CMS

**Leitmotiv:** _Full Pastel-Tinted Surfaces · Luminous Radial Sheen · Deep Obsidian-Navy Rail · Electric Brand Blue CTA · Opaque High-Contrast Overlays · Readable ≥ 12 px Typography_

Die verbindlichen CSS-Tokens liegen in [`app/assets/css/tokens.css`](../app/assets/css/tokens.css), die Oberflächen-Rezepte und `.lum-disclosure`/`.wiki-table`-Regeln in [`app/assets/css/main.css`](../app/assets/css/main.css), die `@nuxt/ui` v4 Komponenten-Defaults in [`app/app.config.ts`](../app/app.config.ts) und die Nuxt-4-View-Transition-Konfiguration (`experimental.viewTransition: true`) in [`nuxt.config.ts`](../nuxt.config.ts).

---

## 1. Farbpalette & Pastel-Tinted Tokens (`luminovia_design_system.html`)

### Core Surfaces & Contrast Tokens (Light & Dark)

| Token                        | Light (Crisp Porcelain)     | Dark (Navy Obsidian)        | Verwendung                                                                                                                   |
| ---------------------------- | --------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `--lum-canvas`               | `#f3f5f9`                   | `#161b26`                   | Seitenhintergrund mit dezentem ambientem Blau-/Mint-Schimmer oben (null blurry Neon-Blobs)                                   |
| `--lum-surface`              | `#ffffff`                   | `#212838`                   | 100 % deckende Basisfläche für neutrale Karten (`.lum-card`), Tabellen-Innencontainer & Inputs                               |
| `--lum-surface-glass`        | `rgba(255, 255, 255, 0.92)` | `rgba(33, 40, 56, 0.92)`    | Topbar mit dezentem `blur(12px)`                                                                                             |
| `--lum-surface-glass-strong` | `#ffffff`                   | `#262e40`                   | Stark kontrastierende Container & Auth-Flächen (Popovers & `.lum-overlay-surface` sind 100 % deckend: `#ffffff` / `#2c3548`) |
| `--lum-surface-muted`        | `#eef2f7`                   | `#262e40`                   | Subtile Container, Hover-Flächen & Shimmer-Basis                                                                             |
| `--lum-elevated`             | `#ffffff`                   | `#2c3548`                   | Abgehobene Modals / Slideovers                                                                                               |
| `--lum-hairline`             | `#d5ddea`                   | `#3a4660`                   | Klare 1px-Haarlinien & neutrale Rahmen                                                                                       |
| `--lum-glass-border`         | `#d5ddea`                   | `#3a4660`                   | Einheitliche Karten- und Panel-Rahmen                                                                                        |
| `--lum-glass-highlight`      | `rgba(255, 255, 255, 0.88)` | `rgba(255, 255, 255, 0.06)` | Subtiler oberer `inset`-Kantenreflex (u. a. in `.surface-tile`, `.surface-bento`, `.lum-orb`)                                |
| `--lum-wash`                 | `1.5%`                      | `2.5%`                      | Sehr dezenter Glasschimmer für `.surface-bento` (sekundäre/wiederkehrende Karten & Panels; `1.2%` auf `.tone-slate`)         |
| `--lum-wash-strong`          | `7.5%`                      | `11%`                       | Abgestimmte Tönung für `.surface-tile` (obere KPI-Tiles & Hero-Fokusbereiche; `4%` auf `.tone-slate`)                        |
| `--lum-fg`                   | `#14233b`                   | `#f1f4fb`                   | Primärtext (hoher WCAG-Kontrast)                                                                                             |
| `--lum-muted`                | `#4a5870`                   | `#b6c3d8`                   | Sekundärtext & Labels                                                                                                        |
| `--lum-primary`              | `#1749b5`                   | `#a8c6ff`                   | Primärfarbe für Links, Icons, Fokusringe & aktive Akzente                                                                    |
| `--lum-primary-fg`           | `#ffffff`                   | `#122341`                   | Text auf Primärfarbe                                                                                                         |
| `--lum-accent`               | `#dfe9ff`                   | `#30446d`                   | Dezenter Akzent-Hintergrund für aktive Selektionen                                                                           |

### Brand, Obsidian-Navy Sidebar Rail & Semantische Statusfarben

| Token                | Light                | Dark                   | Verwendung                                             |
| -------------------- | -------------------- | ---------------------- | ------------------------------------------------------ |
| `--lum-brand`        | `#0758ff`            | `#0758ff`              | Electric Brand Blue (`.btn-brand-gradient` Primär-CTA) |
| `--lum-brand-deep`   | `#0648d8`            | `#0648d8`              | Tiefer Blauton für den `135deg`-Button-Verlauf         |
| `--lum-brand-glow`   | `rgba(7,88,255,.35)` | `rgba(88,140,255,.45)` | Brand-Glow-Schatten auf `.btn-brand-gradient`          |
| `--lum-sidebar-from` | `#0b1222`            | `#0b1222`              | Deep Obsidian-Navy Sidebar Rail (Start — unverändert)  |
| `--lum-sidebar-mid`  | `#0f172a`            | `#0f172a`              | Deep Obsidian-Navy Sidebar Rail (Mitte — unverändert)  |
| `--lum-sidebar-to`   | `#0b1324`            | `#0b1324`              | Deep Obsidian-Navy Sidebar Rail (Ende — unverändert)   |
| `--lum-success`      | `#047857`            | `#5eead4`              | Bezahlt, Bestätigt, Freigeschaltet                     |
| `--lum-warning`      | `#9a5a00`            | `#fcd34d`              | Offen, Frist-/Fälligkeits-Warnung, Wartend             |
| `--lum-danger`       | `#be123c`            | `#fb7185`              | Überfällig, Gesperrt, Abgelehnt, Storniert, Fehler     |

---

## 2. Die 8 redaktionellen Töne & Automatische Farbvergabe

Alle **oberen Hero-Banner & KPI-Kacheln** nutzen lebendige `.surface-hero`- / `.surface-tile`-Flächen, während **wiederkehrende Arbeitsbereiche** (Finanz-Charts, Verzeichniskarten, Export-Karten, Kalender-/Kurs-Panels) einen ruhigen, linearen Glasschimmer (`.surface-bento`) und **reine Werkzeug-/Protokollflächen** (Unterlagen & Skripte, System & SMTP, Import-Wizard & „Beliebiges JSON“, Audit-Logs, Mail-Outbox) neutrale `.lum-card`-Flächen einsetzen. Beide Varianten nutzen das **duale Token-Modell**: `var(--tone-*-vivid)` steuert Tönung, Rand, Orb & Status-Dot, `var(--tone)` garantiert WCAG-konforme Text- und Icon-Farbe. Innerhalb getönter Karten bleiben `.lum-subtile`-Blöcke (`88%` / `78%` Surface) sowie Tabellen-Innencontainer (`bg-[var(--lum-surface)]`) hell, ruhig und kontrastreich.

| Ton      | Klasse         | Ink (Light / Dark)    | Vivid Surface (Light / Dark) | Primärer Domänen-Einsatz                       |
| -------- | -------------- | --------------------- | ---------------------------- | ---------------------------------------------- |
| `blue`   | `.tone-blue`   | `#1749b5` / `#a8c6ff` | `#2563eb` / `#60a5fa`        | Kurse, Stellenbörse, Management-Profil         |
| `sky`    | `.tone-sky`    | `#0e5e96` / `#70c1ff` | `#0284c7` / `#38bdf8`        | Kalender, Nächste Termine, Materialien, Outbox |
| `mint`   | `.tone-mint`   | `#08664e` / `#72eac6` | `#059669` / `#34d399`        | Dozenten, Teilnehmer, Gewinn, Honorare         |
| `yellow` | `.tone-yellow` | `#805100` / `#ffd57b` | `#d97706` / `#fbbf24`        | Finanzen, Offene Rechnungen, Warnhinweise      |
| `peach`  | `.tone-peach`  | `#9b4519` / `#ffb985` | `#ea580c` / `#fb923c`        | Quick-Actions, Support- & Log-Akzente          |
| `lilac`  | `.tone-lilac`  | `#6643ac` / `#cfb6ff` | `#7c3aed` / `#a78bfa`        | Firmen, Tickets, Vorlagen                      |
| `pink`   | `.tone-pink`   | `#9c364b` / `#ffa5b7` | `#e11d48` / `#fb7185`        | Gefahrenzone, Sperren, Storno                  |
| `slate`  | `.tone-slate`  | `#485972` / `#b4c2d8` | `#64748b` / `#94a3b8`        | Dezente System-/Skeleton-Kacheln (`7%`/`10%`)  |

**Automatische Farbvergabe (keine manuellen Farbpicker in Formularen):** Labels, Unternehmen, Wiki-Artikel und persönliche Kalendereinträge erhalten ihre Farben automatisch im Backend und Frontend über [`resolveAutoTone`](../shared/schemas/common.ts) (semantische Schlagwort-Regeln + ausgeglichene Verteilung über `CHROMATIC_TONES` unter Vermeidung bereits häufig genutzter Töne) bzw. `wikiCategoryTone`. Optionale `tone`-/`labelTone`-Felder bleiben im `luminovia.v1`-Schema für Importe erhalten.

---

## 3. Typografie, Mindestgrößen & Bewegung

| Rolle                  | Font-Stack                                                                                  | Verbindliche Größen                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Page H1 (Hero)**     | `'Space Grotesk', 'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, sans-serif` | `text-2xl sm:text-3xl font-bold` (`24–30 px`, `letter-spacing: -0.025em`)                             |
| **KPI-Zahlen**         | `'JetBrains Mono'` / `'Space Grotesk'`                                                      | `text-2xl sm:text-3xl font-bold` (`tabular-nums`)                                                     |
| **Karten-Titel / H2**  | `'Space Grotesk', ...`                                                                      | `text-base sm:text-lg font-bold` (`16–18 px`)                                                         |
| **Standard-Fließtext** | `'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif`          | `text-sm` (`14 px`, `line-height: 1.5`) — Standard für Beschreibungen & Untertitel                    |
| **Labels / Meta**      | `'Inter'` / `'JetBrains Mono'`                                                              | **Strikte Mindestgröße `text-xs` (`12 px`)** — kein `text-[10px]` / `text-[11px]` in lesbarem UI-Text |

- **Bewegungskurve & Routenwechsel:** `--ease-spring: cubic-bezier(0.22, 1, 0.36, 1)` kombiniert mit der nativen **View Transitions API** (`experimental.viewTransition: true`).
- **Barrierefreiheit:** `@media (prefers-reduced-motion: reduce)` deaktiviert Animationen und Übergänge; `@media (forced-colors: active)` setzt `1px solid CanvasText`-Rahmen auf allen Karten- und Popover-Flächen.

---

## 4. Oberflächen-Rezepte, Popovers, Sidebar & Scrollbars

- **`.lum-app-canvas` (Ambient Canvas):** Vertikaler Neutral-Verlauf (`#f6f8fc` → `#eef2f8` Light, `#1a2130` → `#141923` Dark) mit dezenter Blau-/Mint-Atmosphäre oben — **null blurry `blur-*` DOM-Blobs**.
- **Deep Obsidian-Navy Sidebar Rail (`.sidebar-surface` + `.lum-glass-nav-active`):** Unverändert beibehaltene dunkle Navigationsleiste ([`app/components/organisms/AppNavySidebar.vue`](../app/components/organisms/AppNavySidebar.vue)) mit dualem Boden-Schimmer (Sky/Indigo), **klickbarer 6-stelliger Commit-Version im Footer** (`commitHash`, identisch zu `GET /api/health` → `version`, öffnet das integrierte Update-Log `ChangelogModal.vue` inkl. Unseen-Indikator) und persistentem Einklapp-Zustand über `lum_sidebar_collapsed`. Webapp & PWA tragen überall einheitlich den Namen **„Luminovia CMS“** (`manifest.webmanifest`, `application-name`, Header, Installationsbanner & `.ics`-Kalender).
- **Pastellgetönte Karten & 100 % deckende Popovers:**
  - `.lum-glass-topbar`: Klare Kopfzeile mit `1px` Hairline (`#d5ddea` / `#3a4660`), Breadcrumb/Kontext, Benachrichtigungsglocke und Profile Pill (inkl. „Update-Log & Neuigkeiten“).
  - `.lum-card` & `.lum-glass-panel`: Neutrale, solide `#ffffff` / `#212838`-Flächen für Formulare, Filter, Unterlagen & Skripte, System & SMTP, Import-Dropzones, Protokolle & Tabellen-Innencontainer.
  - `.surface-tile`: Abgestimmt getönt (`--lum-wash-strong`: `7.5%` Light / `11%` Dark) + radialer Schimmer + Rahmenfarbe + `20px` Radius (`rounded-2xl`/`rounded-3xl`) für obere KPI-Kacheln & Fokus-Tiles.
  - `.surface-bento`: Ruhige Fläche mit sanftem linearem Top-Down-Glasschimmer (`--lum-wash`: `1.5%` Light / `2.5%` Dark) + `13%`-Haarlinienrahmen (`24%` Hover) + `20px` Radius.
  - `.surface-hero`: Lebendig getönter Hero-Banner mit `--tone-vivid`-Radial-Glows, `38%`-Rahmenfarbe und `24px` Radius.
  - `.surface-tile .lum-subtile`, `.surface-bento .lum-subtile`, `.surface-hero .lum-subtile`: Aufgehellte, klar abgesetzte Innenkacheln (`color-mix(in oklab, var(--lum-surface) 88%, transparent)` Light / `78%` Dark).
  - `.lum-orb`: Tonaler Icon-Chip (`18%` Tint + `32%` Rand + `inset`-Lichtreflex).
  - `.lum-pill-tone`: Kontrastreiche Ton-Pille (`14%` Tint + `30%` Rand).
  - `.lum-glass-popover`: **100 % deckend** (`#ffffff` Light / `#212838` Dark, `opacity: 1`), `backdrop-filter: none`, ohne Durchscheinen darunterliegender Inhalte; öffnet mit sanftem Trigger-Origin-Pop (`lum-popover-pop`, `160ms var(--ease-spring)`, `transform-origin: top right`).
  - `.btn-brand-gradient`: Electric Brand Blue Verlauf (`linear-gradient(135deg, #0758ff, #0648d8)`) mit dezentem Brand-Glow.
  - **Mobile-first Auth-Karten (`/login`, `/activate`):** Zentrierte `420px`/`440px`-Karten (`rounded-[24px]`) mit feiner Blau-zu-Mint-Verlaufsakzentkante oben, dezentem Blau-/Mint-Eckschimmer, Passwort-Sichtbarkeitsschalter und direkter Erreichbarkeit von E-Mail, Passwort und Submit ohne Scrollen auf `390×844`.
  - **Container-bewusstes Scaling (Handy · Tablet · Laptop · PC):** `<main>` nutzt Tailwind v4 `@container` (`@xl`/`@2xl`/`@4xl`/`@5xl`), sodass KPI-, Kurs-, Vorlagen-, Wiki-, Verzeichnis-, Finanz- und Log-Raster auf die **tatsächlich verfügbare Inhaltsbreite** (inkl. geöffneter/eingeklappter `AppNavySidebar`) reagieren statt nur auf die rohe Viewport-Breite; weite PC-Monitore atmen mit `2xl:max-w-[92rem] 2xl:px-10`. `viewport-fit=cover`, horizontale/untere `env(safe-area-inset-*)`-Paddings, `scroll-padding` gegen verdeckten Fokus (`WCAG 2.4.11`), `min-h-11`-Touch-Ziele in der mobilen Bottom-Navigation sowie horizontales Scrollen der Kalender-Wochenansicht verhindern Überläufe von `375px` bis `1920px`.
- **Dünne High-Contrast-Scrollbars (`.lum-scrollbar` / `.lum-scrollbar-dark`):**
  - Standardkonformes `scrollbar-width: thin` und `scrollbar-color` mit `>= 3:1` Kontrast (`#64748b` Light / `#7f95bc` Dark) sowie `@media (prefers-contrast: more)` und `@supports not (scrollbar-color: auto)` WebKit-Fallback.
  - **Scroll-State Edge Shadows:** `container-type: scroll-state` blendet über `@container scroll-state(scrollable: block-start | block-end)` dezente Schattenkanten ein, sobald weiterer Inhalt scrollbar ist.

---

## 5. Schlüssel-Komponenten (Filter, Profil-Popover & SVG-Analytics)

1. **`GlassFilterBar` ([`app/components/molecules/GlassFilterBar.vue`](../app/components/molecules/GlassFilterBar.vue)):** Einheitliche Such-, Status-, Themen-Label- (`course_labels`), Zeitraum- und Sortierleiste mit aktivem Filterzähler und Ein-Klick-Reset über Kurse, Stellenbörse, Verzeichnis, Rechnungen und Support hinweg.
2. **Profile Pill Popover ([`app/components/organisms/AppGlassTopbar.vue`](../app/components/organisms/AppGlassTopbar.vue)):** Kompakte Avatar-/Rollen-Pille in der Topbar, deren 100 % deckendes `.lum-glass-popover` Kontoinformationen, Schnellzugriff auf **`/profile`**, den **`DE`/`EN`-Sprachumschalter** (`lum_locale`, 1 Jahr), den **Währungsumschalter (`EUR`/`USD`/`AUD`/`CHF`)**, die **`Light` / `Dark` / `System`-Farbmoduswahl** und den Logout bündelt.
3. **Abhängigkeitsfreie SVG Finance & Utilization Charts ([`app/components/organisms/FinanceAnalyticsCharts.vue`](../app/components/organisms/FinanceAnalyticsCharts.vue)):** Reine, responsive Vektor-Diagramme ohne externe Chart-Bibliotheken für monatliche 3-Balken-Umsatz-/Honorar-/Margen-Zeitreihen inkl. kumulativer YTD-Kurve, Kosten-/Gewinn-Donuts und Dozenten-Auslastungsbalken (220-Arbeitstage-Basis), ergänzt durch `FinanceOperationalOverview`, `FinancePipelineAndLeaderboards`, `FinanceCourseLedgerTable` und `FinanceBreakdownGrids` mit tabellarischen `JetBrains Mono`-Werten und WCAG-AA-abgedunkelten Light-Tönen (`--tone-yellow: #853b04`, `--tone-peach: #9a3412`).

---

## 6. Die 3 festen Layout-Archetypen & 3-Tier Atomic UI

| Archetyp                        | Struktur                                                                                                                                                                                                     | Typische Ansichten                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| **1. Card Grid + Modal**        | `GlassFilterBar` oben, responsives Kartenraster auf pastellgetönten `.surface-tile`/`.surface-bento`-Flächen mit hellen `.lum-subtile`-Blöcken; Details/Bearbeitung im zentrierten `UModal` (`rounded-3xl`). | Dashboard, Stellenbörse, Kurse & Vorlagen, Verzeichnis (Konten, Firmen, Dateien), Zweisprachiges Wiki, Export-Karten      |
| **2. Table + Slideover**        | Kompakter Tabellenbereich (`.lum-table-region` + `.lum-scrollbar`, Tabular-Zahlen in `JetBrains Mono`); Zeilenklick öffnet seitliches `USlideover` mit Aktionen & Verlauf.                                   | Rechnungen (mit 8-stufiger Fälligkeits-Dringlichkeit), Support-Tickets, Mail-Outbox & Audit-Logs                          |
| **3. Guided Multi-Step Wizard** | Geführter Schritt-für-Schritt-Prozess mit klarem Fortschritt, Validierung je Schritt, Vorschau und expliziter Bestätigung am Ende.                                                                           | 3-Schritt-Kursanlage (`Grunddaten & Labels` → `Termine & Zugang` → `Vergütung & Veröffentlichung`), `luminovia.v1`-Import |

- **Atoms:** `@nuxt/ui` v4 Primitives direkt verwenden (`UButton`, `UCard`, `UBadge`, `UModal`, `USlideover`, `UPopover`, `UInput`, `USelect`, …).
- **Molecules (`app/components/molecules/`):** Fokussierte Domänen-Bausteine (`GlassFilterBar`, `InfoDisclosureStrip` u. a. auf `/courses`, `/finance`, `/calendar` & `/materials`, `ToneAvatarOrb`, `KpiToneTile`, `PageHeroBanner`, `CompanyToneBadge`, `CourseStatusBadge`, `MoneyText`, `StarRatingInput`, `FilePreviewModal`, `ConfirmActionModal`).
- **Organisms (`app/components/organisms/`):** Zusammengesetzte Business-Widgets (`AppNavySidebar`, `AppGlassTopbar`, `FinanceAnalyticsCharts`, `FinanceExecutiveInsights`, `FinanceInvoiceUploadModal`, `CalendarView`, `CourseWizardModal`, `CourseLabelsModal`, `CourseLifecycleActionPanels`, `DirectoryCompanyModal`, `LecturerGovernancePanels`, `ImportExportWizard`, `InvoiceTableSlideover`, `SupportTicketSlideover`, `NotificationBellSlideover`).
