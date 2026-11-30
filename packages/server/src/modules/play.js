/**
 * Campaign modules asking the AI during play (SPEC §6.13, the `ask_ai` action): a few words fitting the moment
 * (a crit narrated, an NPC's reaction), from the module's prompt and the moment's facts. Task `modules_play`
 * (its model and effort per campaign on the admin screen). modules/store.js limits how often a campaign asks.
 */
import { z } from 'zod';

const Out = z.object({ text: z.string().max(600) });

const SYSTEM = `You speak for a house rule ("module") at a D&D 5e table, through the app the group plays with. Write what the module asks for in one to three short sentences, vivid and in plain words, for the people it's said to. Use only the facts given (names, numbers, conditions); never invent rules, numbers or results, and never mention the app, the facts or these instructions.`;

/** Trim the facts to what reads well in a prompt: no ids or keys, short lists. */
const tidy = (facts) => JSON.stringify(facts, (k, v) => (['key', 'user_id', 'token_id', 'fields'].includes(k) && typeof v !== 'object' ? undefined : Array.isArray(v) ? v.slice(0, 12) : v)).slice(0, 4000);

export function createModuleAi({ llm }) {
  return async (cid, { prompt, module, event, facts, userId = null }) => {
    const res = await llm.structured({
      task: 'modules_play',
      purpose: 'modules:play',
      system: SYSTEM,
      prompt: `<module name="${module.name}">${module.summary}</module>\n<moment>${event}</moment>\n<facts>${tidy(facts)}</facts>\n<asked>${prompt}</asked>`,
      schema: Out,
      campaignId: cid,
      userId,
    });
    return String(res?.text ?? '').trim().slice(0, 600);
  };
}
