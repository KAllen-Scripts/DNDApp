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
];

/** One catalogue entry by its key, or null. */
export const catalogueEntry = (key) => CATALOGUE.find((c) => c.module.key === String(key)) ?? null;
