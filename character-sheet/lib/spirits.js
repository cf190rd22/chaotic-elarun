/* Sojourner (a homebrew class): Harmonic Spirits. How many a Sojourner has, which they picked, what each gives
   (bonus cantrip, a benefit for the creature it drifts with, expanded spells by Sojourner level).

   The DM's database is king: when its Sojourner class has a "Spirits" column, or its text holds the spirits ("The
   Companion … Bonus Cantrip. You learn the message cantrip."), those are used. Otherwise the class text the DM gave
   (below, word for word) stands in until the database has it. */
import { fold } from './text.js';

export const SPIRIT_CLASS = 'Sojourner';
/** The Spirits column of the class table, levels 1 to 20. */
export const SPIRIT_COUNTS = [1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 6, 6, 6, 6];
export const SPIRITS_TEXT = "The Companion\nAn essence of friendship, which encourages you to appreciate company.\nBonus Cantrip. You learn the message cantrip.\nRoaming Spirit. The creature the Companion is drifting with gains an aura of popularity. It gains advantage on all charisma checks and saving throws. \nCompanion Expanded Spells\nThe Companion lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tPurify Food and Drink\n5th\tEnthrall\n9th\tCreate Food and Water\n13th\tHallucinatory Terrain\n17th\tMass Cure Wounds\n\nThe Empyrean\nAn agent of light, which guides you to aid others.\nBonus Cantrip. You learn the sacred flame cantrip.\nLuminous Spirit. The creature the empyrean is drifting with can begin shedding bright light on its turn in a 30-foot radius sphere and dim light for an additional 30 feet, or stop shedding the same light (no action required).\nEmpyrean Expanded Spells\nThe Empyrean lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tHealing word\n5th\tPrayer of healing\n9th\tMass healing word\n13th\tAura of Life\n17th\tSummon Celestial\n\nThe Fallen\nA being of death, which reminds you of mortality.\nBonus Cantrip. You learn the chill touch cantrip.\nDying Spirit. The creature the fallen is drifting with has advantage on death saving throws.\nFallen Expanded Spells\nThe Fallen lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tInflict Wounds\n5th\tRay of Enfeeblement\n9th\tSummon Undead\n13th\tDeath Ward\n17th\tContagion\n\nThe Hellion\nAn omen of suffering, who enjoys inflicting misery.\nBonus Cantrip. You learn the poison spray cantrip.\nMerciless Spirit. Once per turn, when the creature the Hellion is drifting with deals damage, it can choose one creature that suffered that damage and deal additional damage to that creature equal to your proficiency bonus.\nHellion Expanded Spells\nThe Hellion lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tHellish Rebuke\n5th\tCrown of Madness\n9th\tStinking Cloud\n13th\tSummon Greater Demon XGE\n17th\tCloudkill\n\nThe Tectonic\nA force of earth, who encourages you to remain steadfast.\nBonus Cantrip. You learn the blade ward cantrip.\nEnduring Spirit. The creature the Tectonic is drifting with gains temporary hit points equal to your proficiency bonus when the tectonic first drifts with it and at the start of each of its turns. These temporary hit points only last while the tectonic is drifting with it.\nTectonic Expanded Spells\nThe Tectonic lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tEarth Tremor XGE\n5th\tEarthbind XGE\n9th\tErupting Earth XGE\n13th\tStoneskin\n17th\tWall of Stone\n\nThe Torrent\nAn essence of water, who teaches you to flow.\nBonus Cantrip. You learn the soak VOY cantrip.\nFlowing Spirit. The creature the torrent is drifting with has a climbing and swimming speed equal to their walking speed, and can breathe air and water.\nTorrent Expanded Spells\nThe Torrent lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tCreate or Destroy Water\n5th\tMoonbeam\n9th\tTidal WaveXGE\n13th\tWatery SphereXGE\n17th\tMaelstromXGE\n\nThe Verdant\nAn agent of nature, who reminds you to appreciate life.\nBonus Cantrip. You learn the thorn whip cantrip.\nLush Spirit. The creature the Verdant is drifting with ignores non-magical difficult terrain.\nVerdant Expanded Spells\nThe Verdant lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tEntangle\n5th\tSpike Growth\n9th\tSummon FeyTCE\n13th\tDominate Beast\n17th\tCircle of Power\n\nThe Wildfire\nAn entity of ember, who encourages you to unleash the flames.\nBonus Cantrip. You learn the fire bolt cantrip.\nBlazing Spirit. The creature the wildfire is drifting with gains a bonus to its initiative rolls. This bonus is equal to your proficiency bonus.\nWildfire Expanded Spells\nThe Wildfire lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you.\nSojourner Level\tSpells\n1st\tBurning Hands\n5th\tPyrotechnics XGE\n9th\tFireball\n13th\tWall of Fire\n17th\tImmolation XGE\n\nThe Wyrm\nAn omen of power, who roars with strength.\nBonus Cantrip. You learn the resistance cantrip.\nPrideful Spirit. The creature the wyrm is drifting with has advantage on saving throws against being charmed or frightened.\nWyrm Expanded Spells\nThe Wyrm lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tChromatic Orb\n5th\tDragons Breath XGE\n9th\tProtection from Energy\n13th\tFire Shield\n17th\tSummon Dragon Spirit FTD\n\nThe Zephyr\nAn essence of wind, who encourages you to run free.\nBonus Cantrip. You learn the gust cantrip.\nRoaming Spirit. The creature the zephyr is drifting with becomes swift and sure-footed. Its speed increases by 5 feet, and opportunity attacks against it have disadvantage.\nZephyr Expanded Spells\nThe Zephyr lets you choose from an expanded list of spells when you learn a Sojourner spell. The following spells are added to the Sojourner spell list for you, which count as Sojourner spells.\nSojourner Level\tSpells\n1st\tLongstrider\n5th\tGust of Wind\n9th\tWind Wall\n13th\tFreedom of Movement\n17th\tControl Winds";
/** The Sojourner spell list, as the class text gives it (book tags such as "XGE" dropped when read). */
export const SOJOURNER_LIST = ["Control FlamesXGE", "Dancing Lights", "FocusVOY", "Friends", "Guidance", "HaltVOY", "Light", "Mage Hand", "Mending", "Message", "Mind SliverTCE", "Minor Illusion", "Mold EarthXGE", "Prestidigitation", "Shape WaterXGE", "Spare the Dying", "Thaumaturgy", "Vicious Mockery", "Absorb ElementsXGE", "Bane", "Bless", "Cause FearXGE", "Charm Person", "Command", "Cure Wounds", "Detect Magic", "Disguise Self", "Dissonant Whispers", "Expeditious Retreat", "Faerie Fire", "Featherfall", "Fog Cloud", "Identify", "Illusory Script", "Mage Armour", "Silent Image", "Sleep", "Shield", "Tasha's Hideous Laughter", "Aid", "Alter Self", "Augury", "Blindness/Deafness", "Blur", "Calm Emotions", "Detect Thoughts", "Enthrall", "Hold Person", "Invisibility", "Locate Object", "Knock", "Mind SpikeXGE", "Misty Step", "Phantasmal Force", "Ray of Enfeeblement", "Rope Trick", "See Invisibility", "Silence", "Suggestion", "Summon BeastTCE", "Tasha's Mind WhipTCE", "Blink", "Clairvoyance", "Counterspell", "Create Food and Water", "Dispel Magic", "Enemies AboundXGE", "Fear", "Fly", "Haste", "Hypnotic Pattern", "Intellect FortressTCE", "Major Image", "Slow", "Tiny ServantXGE", "Water Breathing", "Water Walk", "Arcane Eye", "Banishment", "Charm MonsterXGE", "Compulsion", "Confusion", "Dimension Door", "Fabricate", "Greater Invisibility", "Hallucinatory Terrain", "Locate Creature", "Otiluke's Resilient Sphere", "Phantasmal Killer", "Polymorph", "Summon ElementalTCE", "Contact Other Plane", "Creation", "Dominate Person", "Dream", "Geas", "Hold Monster", "Legend Lore", "Mass Cure Wounds", "Mislead", "Modify Memory", "Rary's Telepathic Bond", "Scrying", "Seeming", "Skill EmpowermentXGE", "Synaptic StaticXGE"];
/** The class text's spellings that differ from the database's. */
const ALIAS = { featherfall: 'Feather Fall', 'mage armour': 'Mage Armor' };
export const cleanSpellName = (n) => { const x = String(n).replace(/\s*(?:XGE|TCE|VOY|FTD)$/, '').trim(); return ALIAS[fold(x)] || x; };

const ORD = (s) => parseInt(s, 10) || 0;
/** Spirits from text: [{ name, blurb, cantrip, benefitName, benefit, spells: [{ level, name }] }]. */
export function parseSpirits(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/^#+\s*/, '').trim());
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^The ([A-Z][a-z]+)$/.exec(lines[i]);
    if (!m) continue;
    // A spirit: within the next few lines, "Bonus Cantrip. You learn the … cantrip."
    const j = lines.slice(i + 1, i + 5).findIndex((l) => /^Bonus Cantrip\./i.test(l));
    if (j < 0) continue;
    const s = { name: m[1], blurb: lines.slice(i + 1, i + 1 + j).join(' ').trim(), cantrip: '', benefitName: '', benefit: '', spells: [] };
    const cm = /learn the (.+?) cantrip/i.exec(lines[i + 1 + j]);
    if (cm) s.cantrip = cleanSpellName(cm[1].replace(/\b\w/g, (x) => x.toUpperCase()).replace(/\b(Of|The|And)\b/g, (x) => x.toLowerCase()));
    for (let k = i + 2 + j; k < lines.length && !/^The [A-Z][a-z]+$/.test(lines[k]); k++) {
      const l = lines[k];
      const b = /^([A-Z][\w’' ]+? Spirit)\.\s*(.+)$/.exec(l);
      if (b && !s.benefit) { s.benefitName = b[1]; s.benefit = b[2].trim(); continue; }
      const r = /^(\d+)(?:st|nd|rd|th)\t(.+)$/.exec(l);
      if (r) for (const n of r[2].split(/\s*,\s*/)) s.spells.push({ level: ORD(r[1]), name: cleanSpellName(n) });
    }
    out.push(s);
  }
  return out;
}

const classEntry = (lib) => lib?.find?.('class', SPIRIT_CLASS) || null;
let cache = { key: null, list: null };
/** The spirits: from the database's Sojourner class when it has them, else the class text above. */
export function spiritDefs(lib) {
  const e = classEntry(lib);
  const key = e ? `${e.id}|${e.updated || ''}` : 'builtin';
  if (cache.key === key) return cache.list;
  let list = [];
  if (e) {
    const texts = [e.text, ...(e.sections || []).flatMap((s) => [s.intro, ...(s.items || []).map((it) => `${it.name}\n${it.text || ''}`)])];
    list = parseSpirits(texts.filter(Boolean).join('\n'));
  }
  if (list.length < 2) list = parseSpirits(SPIRITS_TEXT);
  cache = { key, list };
  return list;
}

/** The character's Sojourner level (0 if none). */
export const sojournerLevel = (c) => (c.levels || []).filter((l) => fold(l.cls || '') === fold(SPIRIT_CLASS)).length;
/** How many spirits they have at their Sojourner level: the database's "Spirits" column, else the class table above. */
export function spiritCount(c, lib) {
  const lv = sojournerLevel(c);
  if (!lv) return 0;
  const t = classEntry(lib)?.table;
  const col = (t?.headers || []).findIndex((h) => /^spirits$/i.test(String(h).trim()));
  if (col >= 0) { const row = (t.rows || []).find((r) => parseInt(r[0], 10) === lv); const n = row ? parseInt(row[col], 10) : NaN; if (Number.isFinite(n)) return n; }
  return SPIRIT_COUNTS[Math.min(20, lv) - 1];
}
/** The spirits picked, in the order shown (names the definitions know). */
export function chosenSpirits(c, lib) {
  const defs = spiritDefs(lib);
  return (c.spirits || []).map((n) => defs.find((d) => fold(d.name) === fold(n))).filter(Boolean);
}
/** Harmonic Nexus (Sojourner 3): a spirit drifting with another creature still gives you its benefit. */
export const hasNexus = (c) => sojournerLevel(c) >= 3;
/** The spirits whose benefit you have now: with you, or anywhere once you have Harmonic Nexus. */
export function spiritsOnYou(c, lib) {
  const away = new Set((c.spiritsAway || []).map(fold));
  return chosenSpirits(c, lib).filter((s) => hasNexus(c) || !away.has(fold(s.name)));
}
/** A spirit's benefit as said of you ("The creature the wyrm is drifting with has advantage…" -> "You have Advantage…"). */
export function benefitForYou(s) {
  return String(s.benefit || '')
    .replace(/\b[Tt]he creature (?:that )?the \w+ is drifting with (has|gains|becomes|ignores|can|deals)\b/g, (_, v) => 'you ' + ({ has: 'have', gains: 'gain', becomes: 'become', ignores: 'ignore', can: 'can', deals: 'deal' })[v])
    .replace(/\b(drifts|drifting) with it\b/g, '$1 with you')
    .replace(/^you/, 'You').replace(/\bIt gains\b/g, 'You gain').replace(/\bIts speed\b/g, 'Your Speed').replace(/\bit can\b/g, 'you can')
    .replace(/\bagainst it\b/g, 'against you').replace(/\bits (turn|initiative|turns)\b/g, 'your $1').replace(/\btheir walking speed\b/g, 'your walking speed')
    .replace(/\badvantage\b/g, 'Advantage').replace(/\bdisadvantage\b/g, 'Disadvantage').replace(/\bcharisma\b/g, 'Charisma');
}
/** What the spirits on you add to numbers the sheet works out: { initiative, speed } (Wildfire: +PB, Zephyr: +5 ft). */
export function spiritNumbers(c, lib, pb) {
  const out = { initiative: 0, speed: 0, why: [] };
  for (const s of spiritsOnYou(c, lib)) {
    const t = s.benefit || '';
    if (/bonus to its initiative rolls[^.]*\.\s*This bonus is equal to your proficiency bonus/i.test(t)) { out.initiative += pb; out.why.push(`The ${s.name}: +${pb} Initiative`); }
    const sp = /speed increases by (\d+) feet/i.exec(t);
    if (sp) { out.speed += +sp[1]; out.why.push(`The ${s.name}: +${sp[1]} ft Speed`); }
  }
  return out;
}
/** Bonus cantrips of the spirits picked: [{ name, from, cls }] (always known, not counted against cantrips known). */
export function spiritCantrips(c, lib) {
  if (!sojournerLevel(c)) return [];
  return chosenSpirits(c, lib).filter((s) => s.cantrip).map((s) => { const e = lib.find('spell', s.cantrip); return { name: e ? e.name : s.cantrip, from: SPIRIT_CLASS, cls: SPIRIT_CLASS, spirit: s.name }; });
}
/** Spells the spirits add to the Sojourner spell list at the character's Sojourner level (names). */
export function spiritListSpells(c, lib) {
  const lv = sojournerLevel(c);
  return chosenSpirits(c, lib).flatMap((s) => s.spells.filter((x) => x.level <= lv).map((x) => x.name));
}
/** The Sojourner spell list's names, from the class text above (used only when no spell in the database names the class). */
export const sojournerBaseList = () => SOJOURNER_LIST.map(cleanSpellName);
