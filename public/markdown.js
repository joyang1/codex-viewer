import MarkdownIt from '/vendor/markdown-it.mjs';

// Conversation content is untrusted. Do not load resources from a model reply.
export const markdown = new MarkdownIt({ html: false, breaks: true });
markdown.validateLink = href => /^(?:https?:\/\/|\/(?![\/\\]))/i.test(href);
const rules = markdown.renderer.rules;
rules.image = (tokens, i) => markdown.utils.escapeHtml(tokens[i].content);
rules.link_open = (tokens, i, options, env, renderer) => {
  tokens[i].attrSet('target', '_blank');
  tokens[i].attrSet('rel', 'noopener noreferrer');
  return renderer.renderToken(tokens, i, options);
};
rules.table_open = () => '<div class="md-table"><table>';
rules.table_close = () => '</table></div>';
for (const type of ['fence', 'code_block']) {
  const render = rules[type];
  rules[type] = (...args) => render(...args).replace('<pre>', '<pre class="md-code">');
}
