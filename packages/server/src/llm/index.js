import { createUsage } from './common.js';
import { createApiProvider } from './api.js';
import { createClaudeCodeProvider } from './claude-code.js';
import { taskSetting } from './settings.js';

export { LLMError, SpendingCapError } from './common.js';

/**
 * Pick the LLM provider from config.llm.provider:
 *   'claude-code'  Claude Code on this machine, using your Claude subscription (default)
 *   'api'          Anthropic API, billed per token to ANTHROPIC_API_KEY
 */
export function createLLM({ db, config }) {
  const usage = createUsage({ db, config });
  // Each call's model and effort: the admin's choice for the campaign, else the task's default.
  const taskFor = (task, campaignId) => taskSetting({ db, config }, task, campaignId);
  const provider =
    config.llm.provider === 'api'
      ? createApiProvider({ config, usage, taskFor })
      : config.llm.provider === 'claude-code'
        ? createClaudeCodeProvider({ config, usage, taskFor })
        : null;
  if (!provider) throw new Error(`Unknown LLM_PROVIDER "${config.llm.provider}" (use "claude-code" or "api").`);
  return provider;
}
