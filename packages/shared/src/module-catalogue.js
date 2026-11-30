/**
 * Ready-made campaign modules (shared/modules.js) the DM can install and change, and the module builder starts
 * from when one fits. Ideas from popular Foundry VTT modules and the DMG's optional rules (credited in
 * `inspired_by`); the code and the wording are this app's own (research: Foundry modules' licences mostly don't
 * allow copying, and the DMG's tables aren't in the SRD, so the tables here are short summaries the DM can edit).
 * Each one is checked by checkModule in the tests, with a worked example.
 */
const cond = {
  melee: { var: 'attack.melee' },
  pcTarget: { eq: [{ var: 'target.kind' }, 'pc'] },
};

export const CATALOGUE = [
  {
    inspired_by: 'The DMG’s optional flanking rule; Midi-QOL’s optional rules',
    module: {
      key: 'flanking',
      name: 'Flanking',
      summary: 'A creature attacking in melee gets advantage (or +2, a setting) when one of its allies is directly opposite it, within 5 ft of the target.',
      settings: {
        who: { label: 'Who can flank', type: 'choice', options: ['everyone', 'players', 'enemies'], value: 'everyone' },
        bonus: { label: 'What flanking gives', type: 'choice', options: ['advantage', '+2 to hit'], value: 'advantage' },
      },
      rules: [
        {
          when: 'attack.before',
          if: { all: [cond.melee, { var: 'attack.flanking' }, { eq: [{ setting: 'bonus' }, 'advantage'] }, { any: [{ eq: [{ setting: 'who' }, 'everyone'] }, { all: [{ eq: [{ setting: 'who' }, 'players'] }, { eq: [{ var: 'attacker.side' }, 'party'] }] }, { all: [{ eq: [{ setting: 'who' }, 'enemies'] }, { eq: [{ var: 'attacker.side' }, 'enemy'] }] }] }] },
          do: [{ advantage: { reason: 'Flanking' } }],
        },
        {
          when: 'attack.before',
          if: { all: [cond.melee, { var: 'attack.flanking' }, { eq: [{ setting: 'bonus' }, '+2 to hit'] }, { any: [{ eq: [{ setting: 'who' }, 'everyone'] }, { all: [{ eq: [{ setting: 'who' }, 'players'] }, { eq: [{ var: 'attacker.side' }, 'party'] }] }, { all: [{ eq: [{ setting: 'who' }, 'enemies'] }, { eq: [{ var: 'attacker.side' }, 'enemy'] }] }] }] },
          do: [{ add_to_hit: { amount: 2, reason: 'Flanking' } }],
        },
      ],
    },
  },
  {
    inspired_by: 'Critical hit decks and tables (many Foundry modules)',
    module: {
      key: 'critical_table',
      name: 'Critical hit table',
      summary: 'A critical hit also rolls on a table of extra effects. Edit the rows to suit your table.',
      tables: {
        crits: {
          label: 'Critical hit', dice: '1d10',
          rows: [
            { range: [1, 3], text: 'A solid blow: nothing extra.' },
            { range: [4, 5], text: '{target.name} is knocked off balance: the next attack against them has advantage.' },
            { range: [6, 7], text: '{target.name} is staggered and drops whatever they hold in one hand.' },
            { range: [8, 9], text: 'A bleeding wound: {target.name} takes 1d4 more damage at the start of their next turn.' },
            { range: [10, 10], text: 'A devastating strike: {target.name} is knocked prone.', then: [{ add_condition: { who: 'target', condition: 'prone' } }] },
          ],
        },
      },
      rules: [{ when: 'attack.after', if: { var: 'result.critical' }, do: [{ roll_table: { table: 'crits', who: 'target', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'Fumble tables (many Foundry modules)',
    module: {
      key: 'fumbles',
      name: 'Fumbles',
      summary: 'A natural 1 on an attack roll rolls on a fumble table. The rows are mild; edit them to taste.',
      tables: {
        fumbles: {
          label: 'Fumble', dice: '1d6',
          rows: [
            { range: [1, 2], text: '{attacker.name} overextends: nothing worse than a miss.' },
            { range: [3, 4], text: '{attacker.name} loses their footing and gives the target an opening (advantage on its next attack against them).' },
            { range: [5, 5], text: '{attacker.name} drops their weapon (picking it up takes their object interaction).' },
            { range: [6, 6], text: '{attacker.name} stumbles and falls prone.', then: [{ add_condition: { who: 'attacker', condition: 'prone' } }] },
          ],
        },
      },
      rules: [{ when: 'attack.after', if: { all: [{ eq: [{ var: 'attack.kind' }, 'attack'] }, { eq: [{ var: 'result.natural' }, 1] }] }, do: [{ roll_table: { table: 'fumbles', who: 'attacker', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'The DMG’s Lingering Injuries optional rule',
    module: {
      key: 'lingering_injuries',
      name: 'Lingering injuries',
      summary: 'When a player character takes a critical hit or drops to 0 hit points from an attack, roll for a lasting injury; it goes on their sheet until healed (the DM clears it).',
      fields: {
        injuries: { on: 'character', type: 'list', label: 'Lingering injuries', see: 'party' },
      },
      tables: {
        injuries: {
          label: 'Lingering injury', dice: '1d20',
          rows: [
            { range: [1, 1], text: 'Lost an eye', then: [{ set_field: { field: 'injuries', who: 'target', value: 'Lost an eye' } }] },
            { range: [2, 2], text: 'Lost an arm or a hand', then: [{ set_field: { field: 'injuries', who: 'target', value: 'Lost an arm or a hand' } }] },
            { range: [3, 3], text: 'Lost a foot or leg', then: [{ set_field: { field: 'injuries', who: 'target', value: 'Lost a foot or leg' } }] },
            { range: [4, 4], text: 'A limp', then: [{ set_field: { field: 'injuries', who: 'target', value: 'A limp' } }] },
            { range: [5, 7], text: 'An internal injury', then: [{ set_field: { field: 'injuries', who: 'target', value: 'An internal injury' } }] },
            { range: [8, 10], text: 'Broken ribs', then: [{ set_field: { field: 'injuries', who: 'target', value: 'Broken ribs' } }] },
            { range: [11, 13], text: 'A horrible scar', then: [{ set_field: { field: 'injuries', who: 'target', value: 'A horrible scar' } }] },
            { range: [14, 16], text: 'A festering wound', then: [{ set_field: { field: 'injuries', who: 'target', value: 'A festering wound' } }] },
            { range: [17, 20], text: 'A minor scar, nothing lasting' },
          ],
        },
      },
      rules: [
        { when: 'attack.after', if: { all: [cond.pcTarget, { any: [{ var: 'result.critical' }, { var: 'result.down' }] }] }, do: [{ roll_table: { table: 'injuries', who: 'target', to: 'table' } }] },
      ],
    },
  },
  {
    inspired_by: 'Hero points (Pathfinder, many 5e tables); Foundry’s hero point trackers',
    module: {
      key: 'hero_points',
      name: 'Hero points',
      summary: 'Each character has hero points (5 at most). Spend one to add 1d6 to a roll you just made; the DM gives them out, and a long rest can top them up (a setting).',
      settings: { long_rest: { label: 'A long rest gives one back', type: 'check', value: false } },
      fields: { hero_points: { on: 'character', type: 'counter', label: 'Hero points', max: 5, start: 1, see: 'owner' } },
      buttons: [
        { id: 'spend', label: 'Spend a hero point (+1d6)', who: 'player' },
        { id: 'give', label: 'Give a hero point', who: 'dm' },
      ],
      rules: [
        { when: 'button.pressed', button: 'spend', if: { gt: [{ var: 'creature.fields.hero_points' }, 0] }, do: [{ add_field: { field: 'hero_points', who: 'creature', amount: -1 } }, { roll: { dice: '1d6', label: '{creature.name}’s hero point', to: 'table' } }] },
        { when: 'button.pressed', button: 'spend', if: { lte: [{ var: 'creature.fields.hero_points' }, 0] }, do: [{ message: { text: '{creature.name} has no hero points left.', to: 'owner' } }] },
        { when: 'button.pressed', button: 'give', if: { var: 'creature.name' }, do: [{ add_field: { field: 'hero_points', who: 'creature', amount: 1 } }, { message: { text: '{creature.name} gets a hero point.', to: 'owner' } }] },
        { when: 'rest.long', if: { setting: 'long_rest' }, do: [{ add_field: { field: 'hero_points', who: 'creature', amount: 1 } }] },
      ],
    },
  },
  {
    inspired_by: 'The 2024 Monster Manual’s Bloodied; Health Estimate (Foundry)',
    module: {
      key: 'bloodied',
      name: 'Bloodied call-out',
      summary: 'The first time a creature drops to half its hit points or less, the table hears it’s bloodied.',
      fields: { bloodied_said: { on: 'creature', type: 'check', label: 'Called bloodied', see: 'dm' } },
      rules: [
        { when: 'attack.after', if: { all: [{ var: 'target.bloodied' }, { not: { var: 'target.down' } }, { gt: [{ var: 'result.damage' }, 0] }, { not: { var: 'target.fields.bloodied_said' } }] }, do: [{ message: { text: '{target.name} is bloodied!', to: 'table' } }, { set_field: { field: 'bloodied_said', who: 'target', value: true } }] },
      ],
    },
  },
  {
    inspired_by: 'The DMG’s Massive Damage optional rule',
    module: {
      key: 'massive_damage',
      name: 'Massive damage',
      summary: 'A hit of 50 or more damage that’s at least half a creature’s hit point maximum (and doesn’t kill it) calls for a DC 15 Constitution save, or a roll on the system shock table.',
      tables: {
        shock: {
          label: 'System shock', dice: '1d10',
          rows: [
            { range: [1, 1], text: '{target.name} drops to 0 hit points.' },
            { range: [2, 3], text: '{target.name} drops to 0 hit points but is stable.' },
            { range: [4, 5], text: '{target.name} is stunned until the end of their next turn.', then: [{ add_condition: { who: 'target', condition: 'stunned' } }] },
            { range: [6, 7], text: '{target.name} can’t take reactions and has disadvantage on attacks and checks until the end of their next turn.' },
            { range: [8, 10], text: '{target.name} can’t take reactions until the end of their next turn.' },
          ],
        },
      },
      rules: [
        {
          when: 'attack.after',
          if: { all: [{ gte: [{ var: 'result.damage' }, 50] }, { not: { var: 'result.down' } }, { script: 'return facts.target.hp_max != null && facts.result.damage >= facts.target.hp_max / 2;' }] },
          do: [{ message: { text: 'Massive damage! {target.name} makes a DC 15 Constitution save; on a failure, roll on the system shock table (rolled below).', to: 'table' } }, { roll_table: { table: 'shock', who: 'target', to: 'dm' } }],
        },
      ],
    },
  },
  {
    inspired_by: 'The DMG’s Morale optional rule',
    module: {
      key: 'morale',
      name: 'Morale',
      summary: 'When an enemy falls, the DM is reminded to check the others’ morale (a DC 10 Wisdom save, or they flee).',
      rules: [{ when: 'creature.down', if: { eq: [{ var: 'creature.side' }, 'enemy'] }, do: [{ message: { text: '{creature.name} is down. Morale: its allies make a DC 10 Wisdom save or try to flee.', to: 'dm' } }] }],
    },
  },
  {
    inspired_by: 'A common house rule (“going down costs you”)',
    module: {
      key: 'down_exhaustion',
      name: 'Going down is exhausting',
      summary: 'A player character who drops to 0 hit points gains a level of exhaustion (the DM sets the level on the sheet; the token shows it).',
      rules: [{ when: 'creature.down', if: { eq: [{ var: 'creature.kind' }, 'pc'] }, do: [{ add_condition: { who: 'creature', condition: 'exhaustion' } }, { message: { text: '{creature.name} gains a level of exhaustion from going down.', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'The DMG’s Sanity score',
    module: {
      key: 'sanity',
      name: 'Sanity',
      summary: 'Characters have a Sanity score (10 to start). The DM presses Sanity check for a character: a d20 plus their Sanity modifier, rolled for the table to see.',
      fields: { sanity: { on: 'character', type: 'number', label: 'Sanity', start: 10, see: 'party' } },
      buttons: [{ id: 'check', label: 'Sanity check', who: 'dm' }],
      rules: [
        {
          when: 'button.pressed', button: 'check', if: { var: 'creature.name' },
          do: [{ script: 'const score = Number(facts.creature.fields.sanity ?? 10);\nconst mod = Math.floor((score - 10) / 2);\nconst d20 = roll("1d20");\nreturn { message: { text: `${facts.creature.name} makes a Sanity check: ${d20} ${mod >= 0 ? "+" : "-"} ${Math.abs(mod)} = ${d20 + mod}`, to: "table" } };' }],
        },
      ],
    },
  },
  {
    inspired_by: 'Dice So Nice’s special effects (Foundry), in words',
    module: {
      key: 'nat20_cheer',
      name: 'Natural 20 cheer',
      summary: 'A natural 20 on any roll the party sees gets a cheer from the table.',
      rules: [{ when: 'roll.made', if: { eq: [{ var: 'roll.natural' }, 20] }, do: [{ message: { text: 'Natural 20 for {creature.name}!', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'The DMG’s Honor score',
    module: {
      key: 'honor',
      name: 'Honor',
      summary: 'Characters have an Honor score (10 to start) the DM raises and lowers. The DM presses Honor check for a character: a d20 plus their Honor modifier, for the table to see.',
      fields: { honor: { on: 'character', type: 'number', label: 'Honor', start: 10, see: 'party' } },
      buttons: [{ id: 'check', label: 'Honor check', who: 'dm' }],
      rules: [
        {
          when: 'button.pressed', button: 'check', if: { var: 'creature.name' },
          do: [{ script: 'const score = Number(facts.creature.fields.honor ?? 10);\nconst mod = Math.floor((score - 10) / 2);\nconst d20 = roll("1d20");\nreturn { message: { text: `${facts.creature.name} makes an Honor check: ${d20} ${mod >= 0 ? "+" : "-"} ${Math.abs(mod)} = ${d20 + mod}`, to: "table" } };' }],
        },
      ],
    },
  },
  {
    inspired_by: 'Inspiration trackers (many Foundry modules)',
    module: {
      key: 'inspiration',
      name: 'Inspiration',
      summary: 'Whether each character has Inspiration, on their sheet. The DM gives it; the player spends it, and the table hears.',
      fields: { inspired: { on: 'character', type: 'check', label: 'Inspiration', see: 'party' } },
      buttons: [
        { id: 'give', label: 'Give Inspiration', who: 'dm' },
        { id: 'use', label: 'Use Inspiration', who: 'player' },
      ],
      rules: [
        { when: 'button.pressed', button: 'give', if: { var: 'creature.name' }, do: [{ set_field: { field: 'inspired', who: 'creature', value: true } }, { message: { text: '{creature.name} is inspired!', to: 'table' } }] },
        { when: 'button.pressed', button: 'use', if: { var: 'creature.fields.inspired' }, do: [{ set_field: { field: 'inspired', who: 'creature', value: false } }, { message: { text: '{creature.name} uses their Inspiration.', to: 'table' } }] },
        { when: 'button.pressed', button: 'use', if: { not: { var: 'creature.fields.inspired' } }, do: [{ message: { text: 'You don’t have Inspiration right now.', to: 'owner' } }] },
      ],
    },
  },
  {
    inspired_by: 'Wild magic and spell mishap tables (many Foundry modules)',
    module: {
      key: 'spell_mishaps',
      name: 'Spell mishaps',
      summary: 'A natural 1 on a spell attack rolls on a table of magical mishaps. Mostly harmless; edit the rows to taste.',
      tables: {
        mishaps: {
          label: 'Spell mishap', dice: '1d8',
          rows: [
            { range: [1, 2], text: '{attacker.name}’s spell fizzles with a puff of coloured smoke.' },
            { range: [3, 3], text: '{attacker.name}’s hair stands on end for the next hour.' },
            { range: [4, 4], text: 'A harmless shower of sparks: everyone within 10 ft of {attacker.name} smells of ozone.' },
            { range: [5, 5], text: '{attacker.name} speaks only in rhymes until the end of their next turn.' },
            { range: [6, 6], text: 'Wild light: {attacker.name} glows (dim light, 10 ft) for a minute.' },
            { range: [7, 7], text: 'The magic snaps back: {attacker.name} takes 1d6 force damage.' },
            { range: [8, 8], text: 'The spell goes wide and hits the nearest other creature instead (the DM picks).' },
          ],
        },
      },
      rules: [{ when: 'attack.after', if: { all: [{ var: 'attack.spell' }, { eq: [{ var: 'result.natural' }, 1] }] }, do: [{ roll_table: { table: 'mishaps', who: 'attacker', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'A common way to make fights harder',
    module: {
      key: 'deadly_monsters',
      name: 'Deadly monsters',
      summary: 'Enemies score a critical hit on a lower roll (19 or 20 by default, a setting).',
      settings: { from: { label: 'Enemies crit on', type: 'choice', options: ['19', '18'], value: '19' } },
      rules: [
        { when: 'attack.before', if: { all: [{ eq: [{ var: 'attacker.side' }, 'enemy'] }, { eq: [{ setting: 'from' }, '19'] }] }, do: [{ crit_on: { at: 19 } }] },
        { when: 'attack.before', if: { all: [{ eq: [{ var: 'attacker.side' }, 'enemy'] }, { eq: [{ setting: 'from' }, '18'] }] }, do: [{ crit_on: { at: 18 } }] },
      ],
    },
  },
  {
    inspired_by: 'Combat trackers’ round announcements (Foundry’s Combat Utility Belt and others)',
    module: {
      key: 'round_announcer',
      name: 'Round announcer',
      summary: 'Each new round of a fight is announced to the table.',
      rules: [{ when: 'round.start', do: [{ message: { text: 'Round {combat.round} begins.', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'Concentration helpers (Foundry’s Concentration Notifier and others)',
    module: {
      key: 'concentration_reminder',
      name: 'Concentration reminder',
      summary: 'At the start of a concentrating creature’s turn, its player (or the DM) is reminded.',
      rules: [{ when: 'turn.start', if: { has: [{ var: 'creature.conditions' }, 'concentrating'] }, do: [{ message: { text: '{creature.name} is concentrating on a spell.', to: 'owner' } }] }],
    },
  },
  {
    inspired_by: 'Death save reminders (many Foundry modules)',
    module: {
      key: 'death_saves',
      name: 'Death save call-out',
      summary: 'When a player character starts their turn at 0 hit points, the table hears it’s time for a death saving throw.',
      rules: [{ when: 'turn.start', if: { all: [{ eq: [{ var: 'creature.kind' }, 'pc'] }, { var: 'creature.down' }] }, do: [{ message: { text: '{creature.name} is dying: roll a death saving throw!', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'Spell chat cards and announcements (Foundry’s Midi-QOL and others)',
    module: {
      key: 'spell_announcer',
      name: 'Spell announcer',
      summary: 'When a spell of the chosen level or higher is cast, from the sheet or on the map, the table hears who cast what.',
      settings: { min_level: { label: 'Announce spells of this level and up (0: cantrips too)', type: 'number', value: 1 } },
      rules: [{ when: 'spell.cast', if: { gte: [{ var: 'spell.level' }, { setting: 'min_level' }] }, do: [{ message: { text: '{creature.name} casts {spell.name}.', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'Concentration helpers (Foundry’s Concentration Notifier and others)',
    module: {
      key: 'concentration_switch',
      name: 'One concentration at a time',
      summary: 'Casting a concentration spell reminds the caster’s player that any spell they were already concentrating on ends.',
      rules: [{ when: 'spell.cast', if: { var: 'spell.concentration' }, do: [{ message: { text: '{creature.name} is now concentrating on {spell.name}: an earlier concentration spell ends.', to: 'owner' } }] }],
    },
  },
  {
    inspired_by: 'The Wild Magic sorcerer’s surge (the PHB); the table here is a short one of this app’s own',
    module: {
      key: 'wild_magic',
      name: 'Wild magic surges',
      summary: 'When a sorcerer casts a spell of 1st level or higher, there’s a 5% chance (a 1 on a d20) that wild magic surges, rolled on a short table.',
      tables: {
        surge: {
          label: 'Wild magic surge',
          dice: '1d6',
          rows: [
            { range: [1, 1], text: '{creature.name} turns blue for a minute.' },
            { range: [2, 2], text: 'Butterflies burst out around {creature.name}.' },
            { range: [3, 3], text: '{creature.name} floats a foot off the ground until their next turn.' },
            { range: [4, 4], text: 'Every creature within 30 ft of {creature.name} hears a faint tune for a minute.' },
            { range: [5, 5], text: '{creature.name} regains a spent spell slot of 1st level (the DM’s call).' },
            { range: [6, 6], text: 'A harmless puff of smoke: {creature.name} smells of sulphur for an hour.' },
          ],
        },
      },
      rules: [{ when: 'spell.cast', if: { all: [{ has: [{ var: 'creature.classes' }, 'sorcerer'] }, { not: { var: 'spell.cantrip' } }, { chance: 5 }] }, do: [{ roll_table: { table: 'surge', who: 'creature', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'A common house rule (“tougher heroes”)',
    module: {
      key: 'hardy_heroes',
      name: 'Hardy heroes',
      summary: 'Every player character’s hit point maximum goes up by a few points (a setting), on their sheet.',
      settings: { bonus: { label: 'Extra hit points', type: 'choice', options: ['3', '5', '10'], value: '5' } },
      rules: ['3', '5', '10'].map((n) => ({ when: 'sheet', if: { eq: [{ setting: 'bonus' }, n] }, do: [{ sheet_bonus: { stat: 'hp_max', amount: Number(n), reason: 'Hardy heroes' } }] })),
    },
  },
  {
    inspired_by: 'Heroic grit house rules (the “bloodied” idea from 4th edition)',
    module: {
      key: 'bloodied_grit',
      name: 'Grit when bloodied',
      summary: 'A character at half their hit points or less adds 1d4 to their saving throws rolled from the sheet.',
      rules: [{ when: 'check.before', if: { all: [{ eq: [{ var: 'check.kind' }, 'save'] }, { var: 'creature.bloodied' }] }, do: [{ add_to_roll: { amount: '1d4', reason: 'Grit' } }] }],
    },
  },
  {
    inspired_by: 'Bounty and reward trackers (several Foundry modules)',
    module: {
      key: 'bounties',
      name: 'Bounties',
      summary: 'The DM puts a bounty on a creature (shown on its token for everyone); when it goes down, the table hears what it was worth.',
      fields: { bounty: { on: 'creature', type: 'number', label: 'Bounty (gp)', start: 0, see: 'party', badge: true } },
      rules: [{ when: 'creature.down', if: { gt: [{ var: 'creature.fields.bounty' }, 0] }, do: [{ message: { text: '{creature.name} is down: a bounty of {creature.fields.bounty} gp!', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'Terrain and hazard modules (Foundry’s Enhanced Terrain Layer and others)',
    module: {
      key: 'treacherous_footing',
      name: 'Treacherous footing',
      summary: 'In a fight, a creature that moves 30 ft or more in one go has a small chance (a setting) to trip and fall prone.',
      settings: { chance: { label: 'Chance to trip', type: 'choice', options: ['5%', '10%', '20%'], value: '5%' } },
      rules: [5, 10, 20].map((n) => ({
        when: 'token.moved',
        if: { all: [{ var: 'move.in_combat' }, { gte: [{ var: 'move.feet' }, 30] }, { eq: [{ setting: 'chance' }, `${n}%`] }, { chance: n }] },
        do: [{ add_condition: { who: 'creature', condition: 'prone' } }, { message: { text: '{creature.name} trips and falls prone!', to: 'table' } }],
      })),
    },
  },
  {
    inspired_by: 'Narrated combat (Foundry’s chat narrators and AI storytellers)',
    module: {
      key: 'crit_narrator',
      name: 'Critical hit narrator',
      summary: 'On a critical hit, the AI describes the blow to the table in a sentence or two (a few times an hour at most).',
      rules: [{ when: 'attack.after', if: { var: 'result.critical' }, do: [{ ask_ai: { prompt: 'Describe {attacker.name}’s critical hit on {target.name} with {attack.name} ({result.damage} damage).', to: 'table' } }] }],
    },
  },
  {
    inspired_by: 'Survival trackers (Foundry’s Simple Calendar notes and survival modules)',
    module: {
      key: 'rations',
      name: 'Rations and water',
      summary: 'Each new day on the in-game clock, every character is reminded to eat a ration and drink (the DM tracks who goes without).',
      rules: [{ when: 'day.started', do: [{ message: { text: 'Day {clock.day}: {creature.name} eats a ration and drinks a day’s water.', to: 'owner' } }] }],
    },
  },
  {
    inspired_by: 'Progress clocks (Blades in the Dark; Foundry’s Global Progress Clocks)',
    module: {
      key: 'doom_clock',
      name: 'Doom clock',
      summary: 'A clock of eight segments over the map that everyone sees; the DM fills a segment when danger grows, and the table hears when it’s full.',
      fields: { doom: { on: 'campaign', type: 'counter', label: 'Doom', max: 8, start: 0, see: 'party' } },
      buttons: [{ id: 'advance', label: 'Fill a segment', who: 'dm' }, { id: 'reset', label: 'Empty the clock', who: 'dm' }],
      rules: [
        { when: 'button.pressed', button: 'advance', do: [{ add_field: { field: 'doom', who: 'creature', amount: 1 } }] },
        { when: 'button.pressed', button: 'advance', if: { gte: [{ var: 'campaign.doom' }, 7] }, do: [{ message: { text: 'The doom clock is full!', to: 'table' } }] },
        { when: 'button.pressed', button: 'reset', do: [{ set_field: { field: 'doom', who: 'creature', value: 0 } }] },
      ],
      page: {
        who: 'everyone',
        css: ".doom-pips { display: flex; gap: 0.2rem; } .doom-pip { width: 1rem; height: 1rem; border-radius: 50%; border: 2px solid var(--accent); } .doom-pip.on { background: var(--accent); }",
        script: "const box = app.panel('map', 'Doom clock');\nconst draw = async () => {\n  const { values } = await app.fields();\n  const n = Number(values.c?.doom ?? 0);\n  const max = 8;\n  box.replaceChildren(app.h('div', { class: 'doom-pips', title: `${n} of ${max}` }, ...Array.from({ length: max }, (_, i) => app.h('span', { class: i < n ? 'doom-pip on' : 'doom-pip' }))));\n};\napp.on('data', draw);\nawait draw();",
      },
    },
  },
];

/** One catalogue entry by its key, or null. */
export const catalogueEntry = (key) => CATALOGUE.find((c) => c.module.key === String(key)) ?? null;
