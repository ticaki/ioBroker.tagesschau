# Claude Instructions – ioBroker.tagesschau

Public Adapter: ruft Nachrichten, Eilmeldungen und Videos von `https://www.tagesschau.de/api2u` ab und schreibt sie in States.

## Aufbau

- `src/main.ts` – Adapter: Abruf pro Thema (`updateNews`), Homepage-Eilmeldungen alle 5 Minuten, Videos, Scroll-Steuerung
  (`news.<thema>.controls.*`).
- `src/lib/library.ts` – State-Cache und Schreiblogik. `writedp` schreibt nur bei Änderung gegenüber dem Cache; der Cache
  kennt Nutzereingaben nicht, deshalb Eingaben immer über `confirm()` quittieren.
- `garbageColleting` setzt States zurück, die seit `offset` ms nicht geschrieben wurden; `.controls.` ist ausgenommen.
- `src/lib/definition.ts` – Objektdefinitionen. Felder der API ohne Definition werden generisch angelegt.
- Die API lässt optionale Felder weg. Nach jedem Schreiben müssen nicht gelieferte Felder zurückgesetzt werden.
- `admin/jsonConfig.json` + `admin/i18n/*/translations.json` – Texte immer in allen 11 Sprachen; `library.ts` lädt dieselben
  Dateien für Objektnamen.

## TypeScript

- Nur TypeScript, strict. Kein `any` und keine `as`-Casts in neuem Produktivcode, stattdessen Type Guards (Tests egal).
- Logging über `adapter.log.*`, Timer über `adapter.setTimeout/setInterval`.
- Codekommentare englisch.

## Vor jedem Commit

```
npm run lint
npm run check
npm test
npm run build
npm run test:integration-custom   # bei Änderungen an src/, test/ oder Abhängigkeiten
```
`build/` ist versioniert und gehört mit in den Commit (Installation von GitHub baut nicht).
`test:integration-custom` läuft gegen `test/mock-server.js` (Umgebungsvariable `TAGESSCHAU_API_BASE`).
`test/integration.js` nicht ändern.

## Changelog und Release

- Jede für den Nutzer relevante Änderung: englischer Eintrag in `README.md` unter `### **WORK IN PROGRESS**`,
  Format `- (author) short description`.
- `fixed #123` nur im Changelog; in Commits und PRs nur `#123`.
- Releasevorbereitung: Changelog vervollständigen, `common.news` in 11 Sprachen, Checks. Release, Tag und Version macht Tim.
