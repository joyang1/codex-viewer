// Presentation index only. Never replace the request, linked inputs or tool execution log.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])])
  );
}

function catalogLines(text) {
  const entries = [];
  const roots = new Map();
  const explicit = /^#{1,6}[ \t]+Available skills\s*$|<available_skills(?:\s[^>]*)?>/im.test(text);
  let section = explicit ? '' : 'catalog';
  for (const match of text.matchAll(/^([^\r\n]+)/gm)) {
    const line = match[0];
    const heading = /^#{1,6}[ \t]+(.+)/.exec(line)?.[1].trim().toLowerCase();
    if (heading) {
      if (heading === 'skill roots') section = 'roots';
      else if (heading === 'available skills' || (!explicit && heading === 'skills')) section = 'catalog';
      else section = '';
    }
    if (/<available_skills(?:\s[^>]*)?>/i.test(line)) section = 'catalog';
    const current = section;
    if (/<\/available_skills>/i.test(line)) section = '';
    const item = /^[-*][ \t]+([\w][\w:./-]*):[ \t]+(.+)/.exec(line);
    if (!item) continue;
    if (current === 'roots') roots.set(item[1], item[2].trim());
    if (current !== 'catalog') continue;
    const value = line.replace(/<\/(?:skills_instructions|skill_instructions|available_skills|skill)>.*$/i, '');
    // Root aliases are local to a catalog. Identical lines can refer to different files.
    const alias = /\(file:\s*([\w.-]+)\//i.exec(value)?.[1];
    const root = roots.has(alias) ? alias + ': ' + roots.get(alias) : null;
    entries.push({ title: item[1], value, offset: match.index, root });
  }
  return entries;
}

export function declarationNodes(context, sectionTitle) {
  const unique = new Map();
  const variants = new Map();
  function add(node, kind, value) {
    const key = JSON.stringify([kind, node.namespace || '', value]);
    const { requestId, source, origin, start, end } = node;
    const location = { requestId, source, origin, start, end };
    const previous = unique.get(key);
    if (previous) {
      previous.locations.push(location);
      return;
    }
    node.locations = [location];
    unique.set(key, node);
    const label = JSON.stringify([kind, node.title]);
    if (!variants.has(label)) variants.set(label, []);
    variants.get(label).push(node);
  }

  context.skills.forEach((entry, index) => {
    const catalog = catalogLines(entry.text);
    const id = 'skill:' + index;
    add(
      {
        ...entry,
        id,
        group: 'skills',
        title: sectionTitle(entry.text, index),
        value: entry.text,
        container: catalog.length > 0
      },
      'section',
      entry.text
    );
    catalog.forEach(({ title, value, offset, root }, child) => {
      const start = entry.start + offset;
      add(
        {
          id: id + ':' + child,
          group: 'skills',
          title,
          value,
          root,
          catalog: true,
          source: entry.source,
          requestId: entry.requestId,
          origin: entry.origin,
          start,
          end: start + value.length
        },
        'skill',
        [value, root]
      );
    });
  });
  context.toolDefinitions.forEach((entry, index) => {
    add(
      { ...entry, id: 'definition:' + index, group: 'tools', title: entry.name, container: entry.isNamespace },
      entry.isNamespace ? 'namespace' : 'tool',
      canonical(entry.value)
    );
  });
  for (const group of variants.values()) {
    if (group.length > 1)
      group.forEach((node, i) => {
        node.variant = i + 1 + '/' + group.length;
      });
  }
  return [...unique.values()];
}

export function directoryEntries(nodes, group) {
  return nodes.filter((node) => node.group === group && !node.container && !node.child);
}
