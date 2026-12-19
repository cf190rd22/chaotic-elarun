# Character sheet (new) - core

The player-facing character sheet is being rebuilt here. This folder holds the **core** so far: no screens yet.

The DM database is the source of all game content. This code **only reads** it and never changes it.

| File | What it does |
|---|---|
| `lib/engine.js` | `derive(character, library)`: works out every number on the sheet (proficiency bonus, saves, skills, passives, HP, hit dice, spell slots including multiclass and Pact Magic, spell DC and attack, initiative, speed, AC, class table columns, features, trackers) |
| `lib/character.js` | The character record; `addLevel` and `removeLastLevel`, each returning a summary of what changed (for the level-up pop-up) |
| `lib/library.js` | Read-only look-ups in the DM database export: class tables, hit dice, saves, features by level, caster type, spellcasting ability |
| `lib/formula.js` | Tracker formulas (`CHA`, `LVL*5`, `LVL>=6?3:2`, `TIER(...)`), read safely and giving the same results as the old sheet |
| `lib/migrate-old.js` | Reads a character from the old sheet's files into the new record (old data kept under `legacy`) |
| `lib/text.js`, `lib/uses.js` | Text clean-up and limited-use helpers, copied from the DM database |
| `tools/compare-old.mjs` | Report: old sheet values against the new engine |

## Tests

```bash
npm test
```

With your database export (read-only), which also checks Lemmy and Ves:

```bash
DM_DB=/path/to/DND_Reference.html npm test
```

Comparison report for old characters:

```bash
node tools/compare-old.mjs /path/to/DND_Reference.html ../lemmy.json ../ves.json ../schmiff.json --library ../library.json
```
