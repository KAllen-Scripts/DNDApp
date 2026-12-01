/**
 * The sheet's Proficiencies box: tools (each a check to roll: ability + proficiency, doubled with
 * expertise), languages as chips, and the free text for everything else. Tools and languages named in the
 * text are offered as chips to add (shared/tools.js).
 */
import { h } from '../page/dom.js';
import { ABILITIES, ABILITY_NAMES, formatBonus, rollDisadvantage, rollAdvantage } from '/shared/sheet.js';
import { LANGUAGES, TOOLS, foundInText, normalizeLanguages, normalizeTools, toolAbility, toolBonus } from '/shared/tools.js';
import { d20Plus } from '/shared/dice.js';

/** ctx: { state, changed, field, rollButton } from sheet.js. */
export function toolsBox({ state, changed, field, rollButton }) {
  const toolsList = h('div', { class: 'tool-list' });
  const langList = h('div', { class: 'lang-list' });
  const found = h('p', { class: 'small found-profs' });
  let drawn = null;

  const setTools = (list) => { state.sheet.tools = normalizeTools(list); changed(); };
  const setLanguages = (list) => { state.sheet.languages = normalizeLanguages(list); changed(); };

  const toolRow = (t, i) => {
    const ability = h('select', { 'aria-label': `${t.name}: ability` }, ABILITIES.map((a) => new Option(ABILITY_NAMES[a].slice(0, 3), a)));
    ability.value = t.ability;
    ability.addEventListener('change', () => { state.sheet.tools[i].ability = ability.value; changed(); });
    const expert = h('input', { type: 'checkbox', checked: t.expertise, 'aria-label': `${t.name}: expertise` });
    expert.addEventListener('change', () => { state.sheet.tools[i].expertise = expert.checked; changed(); });
    const bonus = h('span', { class: 'tool-bonus' }, formatBonus(toolBonus(t, state.calc)));
    const name = rollButton(t.name, () => {
      const tool = state.sheet.tools[i] ?? t;
      const penalty = state.calc.conditions?.d20Penalty || 0;
      return {
        notation: d20Plus(toolBonus(tool, state.calc) + penalty),
        label: `${tool.name} check${penalty ? ` (exhaustion ${penalty})` : ''}`,
        disadvantage: rollDisadvantage(state.calc, { kind: 'check', ability: tool.ability }),
        advantage: rollAdvantage(state.calc, { ability: tool.ability }),
        test: { kind: 'check', ability: tool.ability },
      };
    });
    name.setAttribute('aria-label', `Roll ${t.name}`);
    return h('div', { class: 'tool-row' }, name, bonus, ability,
      h('label', { class: 'tick small', title: 'Expertise: twice your proficiency bonus' }, expert, ' Expertise'),
      h('button', { type: 'button', class: 'icon-x', title: `Remove ${t.name}`, 'aria-label': `Remove ${t.name}`, onclick: () => setTools(state.sheet.tools.filter((_, j) => j !== i)) }, '×'));
  };

  const chip = (text, label, onclick) => h('button', { type: 'button', class: 'chip', 'aria-label': label, onclick }, text);

  const paint = () => {
    const key = JSON.stringify([state.sheet.tools, state.sheet.languages, state.sheet.proficiencies_languages, state.calc.values.proficiency_bonus, ABILITIES.map((a) => state.calc.values[`mod.${a}`])]);
    if (key === drawn) return;
    drawn = key;
    const tools = state.sheet.tools ?? [];
    const languages = state.sheet.languages ?? [];
    toolsList.replaceChildren(...(tools.length ? tools.map(toolRow) : [h('p', { class: 'muted small' }, 'No tools yet.')]));
    langList.replaceChildren(...languages.map((l, i) => h('span', { class: 'chip lang' }, l,
      h('button', { type: 'button', class: 'icon-x', title: `Remove ${l}`, 'aria-label': `Remove ${l}`, onclick: () => setLanguages(languages.filter((_, j) => j !== i)) }, '×'))));
    const f = foundInText(state.sheet.proficiencies_languages, { tools, languages });
    found.hidden = !f.tools.length && !f.languages.length;
    found.replaceChildren('In your notes: ',
      ...f.tools.map((n) => chip(`+ ${n}`, `Add the tool ${n}`, () => setTools([...tools, { name: n, ability: TOOLS[n] }]))),
      ...f.languages.map((n) => chip(`+ ${n}`, `Add the language ${n}`, () => setLanguages([...languages, n]))));
  };
  state.renders.push(paint);

  const addTool = h('input', { type: 'text', list: 'dl-tools', placeholder: "Add a tool (thieves' tools…)", 'aria-label': 'Add a tool', autocomplete: 'off' });
  const addLang = h('input', { type: 'text', list: 'dl-languages', placeholder: 'Add a language', 'aria-label': 'Add a language', autocomplete: 'off' });
  const onEnter = (input, fn) => input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    fn(v);
  });
  const toolName = (v) => Object.keys(TOOLS).find((k) => k.toLowerCase() === v.toLowerCase()) ?? v;
  onEnter(addTool, (v) => setTools([...(state.sheet.tools ?? []), { name: toolName(v), ability: toolAbility(v) }]));
  onEnter(addLang, (v) => setLanguages([...(state.sheet.languages ?? []), LANGUAGES.find((k) => k.toLowerCase() === v.toLowerCase()) ?? v]));

  paint();
  return h('section', { class: 'sh-box proficiencies' },
    h('h3', {}, 'Tools & languages'),
    toolsList,
    h('div', { class: 'add-prof' }, addTool),
    h('h4', { class: 'small' }, 'Languages'),
    langList,
    h('div', { class: 'add-prof' }, addLang),
    found,
    h('datalist', { id: 'dl-tools' }, Object.keys(TOOLS).map((k) => h('option', { value: k }))),
    h('datalist', { id: 'dl-languages' }, LANGUAGES.map((k) => h('option', { value: k }))),
    h('h4', { class: 'small' }, 'Other proficiencies & languages'),
    field('proficiencies_languages', { label: 'Other proficiencies & languages', kind: 'longtext', rows: 4 }),
  );
}
