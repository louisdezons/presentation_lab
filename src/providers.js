// Each provider owns its CLI contract; the build pipeline owns validation and publication.
const standardEfforts = ['low','medium','high','xhigh','max'];
const codexEfforts = [...standardEfforts,'ultra'];
export const providers = [
  {id:'codex', name:'Codex', binary:'CODEX_BIN', defaultModel:'CODEX_MODEL', reasoningEfforts:codexEfforts, models:[
    {id:'gpt-6.1-sol', name:'Sol · GPT-6.1'},
    {id:'gpt-6-astra', name:'Astra · GPT-6'},
    {id:'gpt-6-sol', name:'Sol · GPT-6'},
    {id:'gpt-6-luna', name:'Luna · GPT-6', reasoningEfforts:standardEfforts},
    {id:'gpt-5.6-sol', name:'Sol · GPT-5.6'},
    {id:'gpt-5.6-terra', name:'Terra · GPT-5.6'},
    {id:'gpt-5.6-luna', name:'Luna · GPT-5.6', reasoningEfforts:standardEfforts}
  ]},
  {id:'claude', name:'Claude Code', binary:'CLAUDE_BIN', defaultModel:'CLAUDE_MODEL', reasoningEfforts:standardEfforts, models:[
    {id:'opus', name:'Opus'}, {id:'sonnet', name:'Sonnet'}, {id:'haiku', name:'Haiku'}
  ]}
];
export function providerFor(id) {
  const provider = providers.find(provider => provider.id === id);
  if (!provider) throw Object.assign(new Error('Choose a supported build provider.'), {status:400});
  return provider;
}
export function buildOptions() {
  return {providers:providers.map(({id,name,defaultModel,models,reasoningEfforts}) => ({id,name,models,reasoningEfforts,defaultModel:process.env[defaultModel] || ''}))};
}
export function resolveBuildOptions({provider='codex', model='', reasoningEffort=''} = {}) {
  const config = providerFor(provider);
  if (typeof model !== 'string' || (model && !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(model))) {
    throw Object.assign(new Error('Enter a valid model ID (up to 160 characters).'), {status:400});
  }
  model ||= process.env[config.defaultModel] || '';
  const efforts = config.models.find(item => item.id === model)?.reasoningEfforts || config.reasoningEfforts;
  if (typeof reasoningEffort !== 'string' || (reasoningEffort && !efforts.includes(reasoningEffort))) {
    throw Object.assign(new Error('Choose a reasoning strength supported by this provider and model.'), {status:400});
  }
  return {provider:config.id, model, reasoningEffort};
}
export function codexArgs(schemaPath, responsePath, workdir, model=process.env.CODEX_MODEL, reasoningEffort='', sessionId) {
  const args = ['exec', '--sandbox', 'read-only', '--color', 'never', '-C', workdir];
  if (sessionId) args.push('resume');
  args.push('--skip-git-repo-check', '--json', '--output-schema', schemaPath, '--output-last-message', responsePath);
  if (model) args.push('--model', model);
  if (reasoningEffort) args.push('--config', `model_reasoning_effort=${JSON.stringify(reasoningEffort)}`);
  if (sessionId) args.push(sessionId);
  args.push('-');
  return args;
}
export function claudeArgs(schema, model, reasoningEffort='', sessionId) {
  const args = ['--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(schema), '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--settings', '{"disableAllHooks":true}'];
  if (model) args.push('--model', model);
  if (reasoningEffort) args.push('--effort', reasoningEffort);
  if (sessionId) args.push('--resume', sessionId);
  return args;
}
export function claudeResult(event) {
  if (event.is_error || event.subtype !== 'success') throw new Error(event.errors?.join('\n') || event.result || 'Claude Code could not generate the presentation.');
  if (!event.structured_output) throw new Error('Claude Code returned no structured presentation files.');
  return event.structured_output;
}
