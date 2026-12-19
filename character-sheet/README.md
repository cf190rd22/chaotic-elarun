# Character sheet (new)

The player-facing character sheet is being rebuilt here. So far: the rules core, the **play screen**
(`index.html`) and **levelling up and down**. Building from scratch, GitHub sync and the party panel come next.

Open `index.html` from a web server (GitHub Pages, or `python3 -m http.server` in the repository root), then:
1. **Load library**: a saved copy of the DM database (or its JSON export). Only player content is kept.
2. **Import character**: an old sheet file such as `../lemmy.json`, or a file saved from this sheet.

Everything is saved on the device straight away (IndexedDB), works offline, and keeps a **History** of
earlier versions (before rests, imports, restores and other big changes; the last 50 per character).

The DM database is the source of all game content. This code **only reads** it and never changes it.

| File | What it does |
|---|---|
| `lib/engine.js` | `derive(character, library)`: works out every number on the sheet (proficiency bonus, saves, skills, passives, HP, hit dice, spell slots including multiclass and Pact Magic, spell DC and attack, initiative, speed, AC, class table columns, features, trackers) |
| `lib/character.js` | The character record; `addLevel` and `removeLastLevel`, each returning a summary of what changed (for the level-up pop-up) |
| `lib/library.js` | Read-only look-ups in the DM database export: class tables, hit dice, saves, features by level, caster type, spellcasting ability |
| `lib/formula.js` | Tracker formulas (`CHA`, `LVL*5`, `LVL>=6?3:2`, `TIER(...)`), read safely and giving the same results as the old sheet |
| `lib/migrate-old.js` | Reads a character from the old sheet's files into the new record (old data kept under `legacy`) |
| `lib/text.js`, `lib/uses.js` | Text clean-up and limited-use helpers, copied from the DM database |
| `lib/levelup.js` | Level up and down: what each level gives (read from the class table and feature text), the choices it asks for (subclass, feats and Ability Score Improvement, Expertise, skills, new spells, options such as maneuvers), new trackers (Rages, Second Wind, Superiority Dice...), and undoing all of it on a level down |
| `lib/play.js` | Play actions: damage, healing, temporary HP, death saves, casting, slots, concentration, trackers, hit dice, rests, conditions, exhaustion |
| `lib/spells.js` | The character's spells resolved against the database; class spell lists; prepared limits |
| `lib/store.js`, `lib/dice.js` | Local saving with history; dice |
| `app/main.js`, `app.css`, `index.html` | The play screen (phone, tablet and laptop layouts; light and dark) |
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
