import fs from 'node:fs';
import { evidenceRecords, object, snapshotsById } from './evidence.js';
import type { projectPaths } from './util.js';

type Citation = { evidence_refs?: string[] };
type Research = {
  prior_work: { name?: string; fetch_event_id: string; comparison: string; limitations: string; relevance: string }[];
  gaps: (Citation & { description: string; source: string; why_it_matters: string;
    closest_work: { work_id: string; overlap: string; difference: string; locator: string }[] })[];
  innovation?: {
    idea: string;
    goal: string;
    transfers: (Citation & { domain: string; mechanism: string; adaptation: string; limit: string })[];
    candidates: { name: string; baseline: string; change: string; tradeoff: string;
      recheck: (Citation & { query: string; finding: string })[]; experiment: string }[];
    recommendation: string;
  };
};

// A working design brief can be read before formal review or even before all sources are available.
export function designBrief(paths: ReturnType<typeof projectPaths>, id: string): string {
  const research: Research = JSON.parse(fs.readFileSync(paths.research, 'utf8'));
  const draft = research.innovation;
  const sources = snapshotsById(evidenceRecords(paths.root, id));
  const cite = (refs: string[] = []) => refs.map(ref => {
    const source = object(sources.get(ref)?.payload);
    return source.url ?? source.local_path ?? ref;
  }).join('、');

  const lines = ['# ' + (draft?.idea || '设计调研'), '', draft?.goal || '', '', '## 已有方案与可改进之处'];
  for (const work of research.prior_work ?? []) {
    lines.push('', '### ' + (work.name || work.fetch_event_id), work.comparison, work.relevance, work.limitations,
      '来源　' + cite([work.fetch_event_id]));
  }
  for (const gap of research.gaps ?? []) {
    lines.push('', '**' + (gap.source === 'authors_admit' ? '原作者指出' : '本次推断') + '**　' + gap.description,
      gap.why_it_matters, cite(gap.evidence_refs));
    for (const near of gap.closest_work ?? []) {
      lines.push('- ' + near.work_id + '（' + near.locator + '）　重合点　' + near.overlap + '　差异　' + near.difference);
    }
  }
  if (draft) {
    lines.push('', '## 跨领域借鉴');
    for (const item of draft.transfers ?? []) {
      if (item.domain) lines.push('', '### ' + item.domain, item.mechanism, '迁移方式　' + item.adaptation,
        '适用边界　' + item.limit, cite(item.evidence_refs));
    }
    lines.push('', '## 候选方案与二次检索');
    for (const candidate of draft.candidates ?? []) {
      if (!candidate.name) continue;
      lines.push('', '### ' + candidate.name, '- 对照方案　' + candidate.baseline, '- 改动　' + candidate.change,
        '- 代价　' + candidate.tradeoff);
      for (const row of candidate.recheck ?? []) {
        if (row.query) lines.push('- 补查「' + row.query + '」　' + (row.finding || '待查') + ' ' + cite(row.evidence_refs));
      }
      lines.push('- 对照实验　' + (candidate.experiment || '待设计'));
    }
    lines.push('', '## 建议', '', draft.recommendation || '尚未选定方案。');
  }
  return lines.join('\n').replace(/ +$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
