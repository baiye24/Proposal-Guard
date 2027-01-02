import fs from 'node:fs';
import { evidenceRecords, object, snapshotsById } from './evidence.js';
import type { projectPaths } from './util.js';
import type { Profile } from './screen.js';
import { assess, type Transfer } from './assessment.js';
import { inquiryBrief, type Observation, type Hypothesis } from './inquiry.js';
import { claimBrief, type Contribution, type Comparison } from './claims.js';

type Citation = { evidence_refs?: string[] };
export type Reading = {
  title: string; fetch_event_id: string; original_sha256?: string; locator: string; mechanism: string;
  assumptions: string; result: string; limit: string; transfer: string;
  assessment?: Transfer;
};
export type Research = {
  prior_work: { name?: string; fetch_event_id: string; comparison: string; limitations: string; relevance: string }[];
  gaps: (Citation & { description: string; source: string; why_it_matters: string;
    closest_work: { work_id: string; overlap: string; difference: string; locator: string }[] })[];
  innovation?: {
    idea: string;
    goal: string;
    screening?: Profile;
    readings?: Reading[];
    observations?: Observation[];
    hypotheses?: Hypothesis[];
    model?: { feasibility: string; variables: string; objective: string; constraints: string;
      assumptions: string; calibration: string; validation: string };
    transfers: (Citation & { domain: string; mechanism: string; adaptation: string; limit: string })[];
    candidates: { name: string; baseline: string; change: string; tradeoff: string;
      idea_card?: {card:{id:string; sources:string[]; falsification:string; delta:string}; discussion:unknown; blueprint:unknown}; option?: 'pending' | 'recommended' | 'alternative' | 'excluded'; best_for?: string;
      source_refs?: string[];
      hypothesis_ids?: string[];
      claims?: Contribution[];
      recheck: (Citation & { query: string; finding: string; run_id?: string; comparisons?: Comparison[] })[];
      revision?: { closest: string; overlap: string; delta: string; decision: string; increment?: number | null }; experiment: string }[];
    recommendation: string;
    selected_candidate?: string;
  };
};

type Draft = NonNullable<Research['innovation']>;
export type Candidate = Draft['candidates'][number];

// Eligibility is a design judgment, independent of the paper retrieval score.
function eligible(candidate: Candidate): candidate is Candidate & { best_for: string } {
  return (candidate.option === 'recommended' || candidate.option === 'alternative')
    && [candidate.name, candidate.best_for, candidate.change, candidate.tradeoff].every(value => value?.trim())
    && (!!candidate.claims?.length || !(candidate.recheck ?? []).some(row => row.query?.trim() && !row.finding?.trim()));
}

function choices(draft: Draft, ready: Set<string>) {
  const options = (draft.candidates ?? []).filter(eligible).filter(c => ready.has(c.name))
    .sort((a, b) => Number(b.option === 'recommended') - Number(a.option === 'recommended'));
  const lines: string[] = [];
  const stale = draft.candidates.some(c => c.option === 'recommended' && c.name && !options.some(option => option === c));
  if (draft.recommendation || !options.length) lines.push('', stale ? '## 原建议（待核对）' : '## 建议', '',
    draft.recommendation || '尚未选定方案。');
  if (!options.length) return lines;

  const cell = (value: string) => value.trim().replace(/\s*\r?\n\s*/g, ' ').replaceAll('|', '\\|');
  lines.push('', '## 可选方向', '', '| 编号 | 方向 | 适用条件 | 主要改动 | 代价或限制 |',
    '| --- | --- | --- | --- | --- |');
  for (const [index, item] of options.entries()) {
    const label = (item.option === 'recommended' ? '**推荐** ' : '') + item.name;
    lines.push('| ' + [String(index + 1), label, item.best_for, item.change, item.tradeoff].map(cell).join(' | ') + ' |');
  }
  const selected = options.find(item => item.name === draft.selected_candidate);
  if (selected) lines.push('', '**你的选择**　' + selected.name);
  else if (options.length > 1) lines.push('', '可回复编号或方向名称，继续细化对应方案。');
  return lines;
}

// A working design brief can be read before formal review or even before all sources are available.
export function designBrief(paths: ReturnType<typeof projectPaths>, id: string): string {
  const research: Research = JSON.parse(fs.readFileSync(paths.research, 'utf8'));
  const draft = research.innovation;
  const sources = snapshotsById(evidenceRecords(paths.root, id));
  const evaluation = assess(paths, id, research, sources);
  const ready = new Set(evaluation.candidates.filter(c => c.eligible).map(c => c.name));
  for (const item of draft?.candidates ?? []) {
    if (!item.claims?.length && !item.source_refs?.length && item.revision?.increment == null) ready.add(item.name);
  }
  const cite = (refs: string[] = []) => refs.map(ref => {
    const source = object(sources.get(ref)?.payload);
    return source.url ?? source.local_path ?? ref;
  }).join('、');

  const lines = ['# ' + (draft?.idea || '设计调研'), '', draft?.goal || ''];
  if (draft) lines.push(...choices(draft, ready));
  for (const item of draft?.candidates ?? []) {
    const card = item.idea_card?.card;
    if (card) lines.push('', '## 候选构想　' + item.name, item.change, card.delta,
      '证伪条件　' + card.falsification, '待核线索　' + card.sources.slice(0,3).join('、') + (card.sources.length>3 ? '（共 '+card.sources.length+' 条，详见候选 idea_card）' : ''));
  }
  if (draft) lines.push(...inquiryBrief(draft.idea, draft.observations ?? [], draft.hypotheses ?? [],
    new Set([...sources.keys()].map(String))));
  lines.push('', '## 已有方案与可改进之处');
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
    if (draft.readings?.length) lines.push('', '## 论文精读笔记');
    for (const [index, item] of (draft.readings ?? []).entries()) {
      lines.push('', '### ' + item.title, cite([item.fetch_event_id]));
      if (!item.locator || !item.mechanism) { lines.push('已获取正文，待精读。'); continue; }
      lines.push('- 原文位置　' + item.locator, '- 机制　' + item.mechanism, '- 假设　' + item.assumptions,
        '- 结果　' + item.result, '- 局限　' + item.limit, '- 可迁移思路　' + item.transfer);
      if (item.assessment) {
        const result = evaluation.papers[index]!;
        const r = result.transfer !== null ? result.ratings : undefined;
        if (item.assessment.variables) lines.push('- 变量映射　' + item.assessment.variables);
        if (item.assessment.boundary) lines.push('- 失效条件　' + item.assessment.boundary);
        lines.push('- 迁移评估　' + result.status + (r ? '　' + result.transfer + '/90（各项满分 5，结构 ' +
          r.structure + '，技术 ' + r.technique + '，映射 ' + r.mapping + '，可行性 ' + r.feasibility + '，证据 ' + r.evidence + '）' : ''));
      }
    }
    const model = draft.model;
    if (model && Object.values(model).some(Boolean)) {
      lines.push('', '## 建模与可检验性', '', model.feasibility);
      for (const [label, value] of [['变量', model.variables], ['目标', model.objective], ['约束', model.constraints],
        ['假设', model.assumptions], ['参数估计', model.calibration], ['验证', model.validation]]) {
        if (value) lines.push('- ' + label + '　' + value);
      }
    }
    lines.push('', '## 跨领域借鉴');
    for (const item of draft.transfers ?? []) {
      if (item.domain) lines.push('', '### ' + item.domain, item.mechanism, '迁移方式　' + item.adaptation,
        '适用边界　' + item.limit, cite(item.evidence_refs));
    }
    lines.push('', '## 候选方案与二次检索');
    for (const candidate of draft.candidates ?? []) {
      if (!candidate.name?.trim()) continue;
      const status = !candidate.option || (eligible(candidate) && ready.has(candidate.name))
        ? '' : candidate.option === 'excluded' ? '（已排除）' : '（待判定）';
      lines.push('', '### ' + candidate.name + status, '- 对照方案　' + candidate.baseline, '- 改动　' + candidate.change,
        '- 代价　' + candidate.tradeoff);
      const score = evaluation.candidates.find(row => row.name === candidate.name)!;
      if (score.hypotheses.length) lines.push('- 对应假设　' + score.hypotheses.map(h => h.id + '（' + h.status + '）').join('、'));
      if (score.matrix) lines.push(...claimBrief(score.matrix, cite), '');
      if (!candidate.claims?.length) for (const row of candidate.recheck ?? []) {
        if (row.query) lines.push('- 补查「' + row.query + '」　' + (row.finding || (row.run_id ? '已检索，待判读' : '待查')) + ' ' + cite(row.evidence_refs));
      }
      const revision = candidate.revision;
      if (candidate.source_refs?.length) lines.push('- 融合来源　' + cite(candidate.source_refs));
      if (candidate.claims?.length && !score.eligible && (revision?.closest || revision?.decision)) {
        lines.push('- 原方案的对照和取舍待核对，见 research.json 中的 revision。');
      } else if (!score.matrix?.reuse) {
        if (revision?.closest) lines.push('- 最接近的先例　' + revision.closest, '- 已有部分　' + revision.overlap,
          '- 剩余改进　' + revision.delta);
        if (revision?.decision) lines.push('- 取舍　' + revision.decision);
      }
      if (candidate.claims?.length || candidate.source_refs?.length || revision?.increment != null) {
        lines.push('- 创新增量　' + (score.innovation === null ? score.status :
          score.innovation + '/10（限本轮对照，未证明首创）'));
      }
      lines.push('- 对照实验　' + (candidate.experiment || '待设计'));
    }
  }
  return lines.join('\n').replace(/ +$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
