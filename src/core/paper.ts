import type { DefaultTreeAdapterTypes as Tree } from 'parse5';
import { fetchEvidenceSource } from './evidence.js';
import { sha256 } from './util.js';

const maxBytes = 32 * 1024 * 1024;
const heading = /^h[1-6]$/;
const blocked = new Set(['nav', 'footer', 'script', 'style', 'noscript', 'button', 'aside', 'svg', 'form', 'head']);
const block = new Set(['p', 'div', 'li', 'tr', 'section', 'figcaption', 'pre', 'blockquote', 'br']);

function find(node: Tree.Node, tag: string): Tree.Element | undefined {
  if ('tagName' in node && node.tagName === tag) return node;
  if ('childNodes' in node) {
    for (const child of node.childNodes) {
      const result = find(child, tag);
      if (result) return result;
    }
  }
}

function visible(node: Tree.Node): string {
  if ('value' in node) return node.value.replace(/\s+/g, ' ');
  if (!('tagName' in node) || blocked.has(node.tagName)) return '';
  const tag = node.tagName;
  if (tag === 'math' || tag === 'img') {
    const alt = node.attrs.find(a => a.name === 'alttext' || a.name === 'alt');
    if (alt?.value) return ' ' + alt.value + ' ';
  }
  if (tag === 'annotation') return '';
  const content = node.childNodes.map(visible).join('');
  if (heading.test(tag)) return '\n\n' + '#'.repeat(Number(tag[1])) + ' ' + content.trim() + '\n';
  if (block.has(tag)) return '\n' + content + '\n';
  return tag === 'td' ? content + ' | ' : content;
}

async function htmlPaper(bytes: Buffer) {
  const { parse } = await import('parse5');
  const doc = parse(bytes.toString('utf8'));
  const article = find(doc, 'article') ?? find(doc, 'main') ?? find(doc, 'body');
  const text = article ? visible(article).replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  const sections = Array.from(text.matchAll(/^#+ (.+)$/gm), m => m[1]!);
  // Do not promote an abstract, a references list or a publisher's sign-in page to full text.
  if (text.length < 1500 || sections.length < 2 ||
      !sections.some(s => /introduction|method|model|background|preliminar|引言|绪论|方法|模型/i.test(s)) ||
      !sections.some(s => /conclu|discuss|experiment|evaluation|results|limitations|结论|实验|讨论|结果/i.test(s))) {
    throw new Error('未识别到论文正文的主要章节，可能只有摘要或目录');
  }
  return { text, title: sections[0], sections, pages: undefined };
}

async function pdfPaper(bytes: Buffer) {
  const { getDocument } = await import('unpdf/pdfjs');
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0, disableFontFace: true, useSystemFonts: false });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      const body = items.map(i => 'str' in i ? i.str + (i.hasEOL ? '\n' : '') : '').join('').trim();
      pages.push(body);
      page.cleanup();
    }
    if (pages.join('').replace(/\s/g, '').length < 600 || pages.filter(p => !p).length > pages.length / 2) {
      throw new Error('PDF 缺少可读文字，扫描件请先 OCR');
    }
    return { title: pages[0]?.split('\n')[0], pages: pages.length, sections: [] as string[],
      text: pages.map((p, i) => '## Page ' + (i + 1) + '\n' + p).join('\n\n') };
  } finally {
    await task.destroy();
  }
}

export async function extractPaper(bytes: Buffer) {
  const result = bytes.subarray(0, 1024).includes('%PDF-') ? await pdfPaper(bytes) : await htmlPaper(bytes);
  return { ...result, text: result.text.replace(/\0/g, '') };
}

export function paperUrls(url: string): string[] {
  const id = url.match(/^https?:\/\/(?:www\.)?arxiv\.org\/abs\/([\w./-]+)$/i)?.[1];
  return id ? ['https://arxiv.org/html/' + id, 'https://arxiv.org/pdf/' + id] : [url];
}

export async function fetchPaper(url: string) {
  const raw = await fetchEvidenceSource(url, { maxBytes });
  const { text, sections, title, pages } = await extractPaper(raw.bytes);
  return { title, sections, pages, evidence: {
    ...raw, bytes: Buffer.from(text, 'utf8'), content_type: 'text/plain; charset=utf-8',
    material_kind: 'full_text' as const,
    original_sha256: sha256(raw.bytes), original_pages: pages ? '1-' + pages : undefined,
  } };
}
