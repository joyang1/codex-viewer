import { getLocale } from './i18n.js';

const ui = (zh, en) => getLocale() === 'en' ? en : zh;

// Only interpret complete instruction blocks, never tags quoted in a user
// message, a tool result, or a prose example. Retain the original source node.
export function instructionLayer(text, removed) {
  const block = /^<([a-z_]+)(?:\s[^>]*)?>([\s\S]*)<\/\1(?: instructions)?>$/i.exec(text.trim());
  if (!block) return null;
  const tag = block[1].toLowerCase();
  const body = block[2].trim();
  if (['skills_instructions', 'skill_instructions', 'available_skills', 'skill'].includes(tag)) {
    // Skill catalog entries and their exact source ranges are indexed separately.
    return { group: 'source', title: ui('技能声明', 'Skill instructions') };
  }
  if (tag === 'permissions' || tag === 'permissions_instructions') {
    return { group: 'permissions', title: ui('沙箱与审批策略', 'Sandbox and approvals') };
  }
  if (tag === 'multi_agent_role') return { group: 'agents', title: ui('多 Agent 角色', 'Multi-agent role') };
  if (tag === 'multi_agent_mode') return { group: 'agents', title: ui('多 Agent 协作模式', 'Multi-agent mode') };
  if (tag !== 'tools') return null;

  const header = /^(?:(Added|Removed)\s+)?deferred tool namespaces\s*:/i.exec(body);
  const names = [...body.matchAll(/^[ \t]*[-*][ \t]+`?([\w.-]+)`?(?=[ \t]*:|[ \t]*\r?$)/gm)].map(match => match[1]);
  let action = 'notice';
  if (header) {
    const verb = header[1]?.toLowerCase();
    if (!verb) {
      action = 'initial';
      removed.clear();
    } else if (verb === 'removed') {
      action = 'remove';
      for (const name of names) removed.add(name);
    } else {
      action = names.length && names.every(name => removed.has(name)) ? 'restore' : 'add';
      for (const name of names) removed.delete(name);
    }
  }
  const label = {
    initial: ui('初始工具目录', 'Initial catalog'),
    add: ui('注册', 'Register'),
    remove: ui('移除', 'Remove'),
    restore: ui('重新注册', 'Re-register'),
    notice: ui('工具说明', 'Tool instructions')
  }[action];
  const subject = names.length === 1 && action !== 'initial' ? names[0]
    : names.length ? ui(`${names.length} 个命名空间`, `${names.length} namespace${names.length === 1 ? '' : 's'}`) : '';
  return { group: 'registry', action, label, names, title: [label, subject].filter(Boolean).join(' · ') };
}
