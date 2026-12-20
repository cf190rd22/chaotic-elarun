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

## Offline and the Home Screen

`sw.js` keeps a copy of every file of the sheet on the device the first time it is opened over the web (GitHub Pages or any https host; not when opened as a local file). After that it starts with no signal. With a signal it always fetches the newest files first (falling back to the stored copy after 4 seconds), so updates arrive by themselves. Characters, History and the library are in the browser's database, not in this copy. On iPhone and iPad, Share → Add to Home Screen also stops Safari clearing the data after a week without use.

When adding a file to `app/` or `lib/`, add it to `FILES` in `sw.js` (a test checks this).

## Sync with GitHub

Menu → Sync with GitHub. Each character is one file, `sheet-data/characters/<id>.json`, in the repository you choose; the DM's library updates go in `sheet-data/library/<id>.json`. Every change is saved on the device first, then sent about 8 seconds later; the sheet also checks GitHub every minute while open, when it comes back into view and when the signal returns. With no signal it keeps working and catches up.

- **Both devices changed:** play state (HP, slots, uses, conditions, concentration and so on) is merged field by field, newest change wins; everything else comes from the later save. The version before is kept in History.
- **Sending to one player (DM):** Menu → Send to a player… puts items, gold, a note and library entries (picked ones by type, whole books, or everything) in `sheet-data/library/<id>.json`, that character's inbox, encrypted with the party password. Their sheet takes each send once (the ids it has taken travel with the character), shows what arrived, and syncs the character back. Export for a player → Publish to GitHub puts their library in the same file.
- **Party inventory:** Items → Party. One list for the whole party with who has what ("By item" or "Who has it"), in `sheet-data/party.json`. Each device keeps a copy; two devices' changes are put together item by item, newer winning, and a removed item stays removed. Items move between a character's own items and the party's (→ Party, → To my items).
- **Character codes:** each character has a short code made from its id (Menu and Characters show it), the same on every device and kept when the name changes. Send to a player accepts it.
- **One password per device:** the party password opens the shared library, the player's inbox and the sync settings in the DM's export file.
- **New device, own backup:** a player opens their own backup file on a device with no library; the sheet saves the character and asks for the party password, then takes the shared library and anything the DM sent that character from GitHub (no token, no sync needed). An old-sheet file asks for the library first, as it needs it to be converted.
- **Library updates are manual:** the sheet only checks whether the shared library changed (a folder listing, a few hundred bytes) and says so; it downloads it only from Menu → Update library from GitHub. Things the DM sends to one player (items, gold, messages, picked entries) still arrive by themselves.
- **History:** the device keeps 50 snapshots; "Versions on GitHub" lists every synced version and can restore any of them.
- **Tokens:** the token stays on the device. It is never written to a character, a sync file or a library file (the sheet refuses to send anything containing it). The DM's "Token for players" can go in a player's export file, encrypted with a password (PBKDF2-SHA256, 600,000 rounds, AES-GCM); the player types the password once per device.
- **Use a private repository for the data.** Character files in a public repository can be read by anyone. Give players a fine-grained token limited to that one repository with Contents: read and write.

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
