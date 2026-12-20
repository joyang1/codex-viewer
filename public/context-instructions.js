import { getLocale } from './i18n.js';

const ui = (zh, en) => getLocale() === 'en' ? en : zh;

// Only interpret complete instruction blocks, never tags quoted in a user
// message, a tool result, or a prose example. Retain the original source node.
export function instructionLayers(text, removed) {
  const block = /^<([a-z_]+)(?:\s[^>]*)?>([\s\S]*)<\/\1(?: instructions)?>$/i.exec(text.trim());
  if (!block) return [];
  const tag = block[1].toLowerCase();
  const body = block[2].trim();
  if (['skills_instructions', 'skill_instructions', 'available_skills', 'skill'].includes(tag)) {
    // Skill catalog entries and their exact source ranges are indexed separately.
    return [{ group: 'source', title: ui('技能声明', 'Skill instructions') }];
  }
  if (tag === 'permissions' || tag === 'permissions_instructions') {
    return [{ group: 'permissions', title: ui('沙箱与审批策略', 'Sandbox and approvals') }];
  }
  if (tag === 'multi_agent_role') return [{ group: 'agents', title: ui('多 Agent 角色', 'Multi-agent role') }];
  if (tag === 'multi_agent_mode') return [{ group: 'agents', title: ui('多 Agent 协作模式', 'Multi-agent mode') }];
  if (tag !== 'tools') return [];

  // Codex can render both changes in one fragment, in either order.
  // Interpret only line headers, never phrases in a namespace description.
  // Names-only catalogs may shorten the headings to "Removed:" and "Added:".
  const headers = [...body.matchAll(/^[ \t]*(?:(Added|Removed)(?:[ \t]+deferred tool namespaces)?|deferred tool namespaces)[ \t]*:[ \t]*\r?$/gim)];
  if (headers[0]?.index !== 0) return [registryLayer(body, null, removed)];
  if (headers.length === 1) return [registryLayer(body, headers[0], removed)];
  const offset = text.indexOf(body, text.indexOf('>') + 1);
  return headers.map((header, index) => {
    const value = body.slice(header.index, headers[index + 1]?.index).trimEnd();
    const start = offset + header.index;
    return { ...registryLayer(value, header, removed), value, start, end: start + value.length };
  });
}

function registryLayer(body, header, removed) {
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
    add: ui('新增声明', 'Declaration added'),
    remove: ui('移除声明', 'Declaration removed'),
    restore: ui('恢复声明', 'Declaration restored'),
    notice: ui('工具说明', 'Tool instructions')
  }[action];
  const subject = names.length === 1 && action !== 'initial' ? names[0]
    : names.length ? ui(`${names.length} 个命名空间`, `${names.length} namespace${names.length === 1 ? '' : 's'}`) : '';
  return { group: 'registry', action, label, names, title: [label, subject].filter(Boolean).join(' · ') };
}
