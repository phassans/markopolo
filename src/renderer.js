import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import hljs from 'highlight.js';
import { slugify } from './scanner.js';

const marked = new Marked(
  markedHighlight({
    langPrefix: 'hljs language-',
    highlight(code, lang) {
      if (lang === 'mermaid') return code; // handled separately
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang }).value;
      }
      return hljs.highlightAuto(code).value;
    },
  })
);

// marked v12 renderer: methods receive positional args (text, level, raw), not token objects
marked.use({
  gfm: true,
  breaks: false,
  renderer: {
    // heading(text: string, depth: number, raw: string)
    heading(text, depth) {
      const plain = text.replace(/<[^>]*>/g, '');
      const id = slugify(plain);
      return `<h${depth} id="${id}">${text}</h${depth}>\n`;
    },

    // code(code: string, lang: string, escaped: boolean)
    // code is already highlighted by markedHighlight
    code(code, lang) {
      if (lang === 'mermaid') {
        // code here is the raw mermaid source (highlight returns it as-is)
        const escaped = code
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
        return `<div class="mermaid-block" data-graph="${escaped}">${code}</div>\n`;
      }

      const langBadge = lang ? `<span class="code-lang">${lang}</span>` : '';
      const dataLang = lang ? ` data-lang="${lang}"` : '';
      return `<div class="code-block-wrap"${dataLang}>
        ${langBadge}
        <button class="copy-btn" onclick="window.__copyCode(this)">Copy</button>
        <pre><code class="hljs${lang ? ' language-' + lang : ''}">${code}</code></pre>
      </div>\n`;
    },

    // table(header: string, body: string)
    table(header, body) {
      return `<div class="table-wrap"><table class="md-table"><thead>${header}</thead><tbody>${body}</tbody></table></div>\n`;
    },

    // listitem(text: string, task: boolean, checked: boolean)
    listitem(text, task, checked) {
      if (task) {
        const checkbox = checked
          ? '<input type="checkbox" checked disabled class="task-checkbox">'
          : '<input type="checkbox" disabled class="task-checkbox">';
        // Remove the default checkbox that marked inserts
        const cleanText = text.replace(/<input.*?>\s*/, '');
        return `<li class="task-list-item">${checkbox} ${cleanText}</li>\n`;
      }
      return `<li>${text}</li>\n`;
    },
  },
});

function transformWikilinks(html) {
  return html.replace(/\[\[([^\]]+)\]\]/g, (_, target) => {
    return `<a class="wikilink" data-target="${target}">${target}</a>`;
  });
}

export function renderMarkdown(raw) {
  let html = marked.parse(raw);
  html = transformWikilinks(html);
  return html;
}
