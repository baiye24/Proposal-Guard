import path from 'node:path';
import type { Research } from './brief.js';
import { evidenceRecords, snapshotsById, snapshotBytes, object } from './evidence.js';
import { now, type projectPaths, readJson, readJsonIfExists, sha256, withLock, writeJson } from './util.js';

export type Knowledge = {
  id: string; kind: 'problem'|'insight'; domain: string; topic: string; statement: string;
  sources: string[]; mechanism?: string; conditions?: string; boundary?: string; year?: number;
  tags?: string[]; origin?: string; stance?: 'supports'|'opposes'; status?: 'open'|'resolved'|'unknown';
  assumption?: string; tradeoff?: string; checked_at?: string; locator?: string; cause?: string;
  importance?: string; structure?: string; attempted?: string; remaining?: string;
};
type Paths = ReturnType<typeof projectPaths>;
type Store = { version: 1; updated: string; entries: Knowledge[] };
const file = (p: Paths) => path.join(p.guard, 'knowledge.json');
const normalized = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const valid = (s: unknown) => typeof s === 'string' && !!s.trim();
const fields = ['mechanism','conditions','boundary','origin','assumption','tradeoff','checked_at','locator',
  'cause','importance','structure','attempted','remaining'] as const;

export function validateKnowledge(rows: unknown): Knowledge[] {
  if (!Array.isArray(rows)) throw new Error('知识输入应为 JSON 数组');
  const ids = new Set<string>();
  return rows.map((r, i) => {
    if (!r || ![r.id,r.domain,r.topic,r.statement].every(valid) || !['problem','insight'].includes(r.kind)
      || !Array.isArray(r.sources) || !r.sources.length || !r.sources.every(valid)
      || (r.tags !== undefined && (!Array.isArray(r.tags) || !r.tags.every(valid)))
      || (r.year !== undefined && (!Number.isInteger(r.year) || r.year < 1 || r.year > 9999))
      || ![undefined,'supports','opposes'].includes(r.stance)
      || ![undefined,'open','resolved','unknown'].includes(r.status)
      || fields.some(k => r[k] !== undefined && typeof r[k] !== 'string')) {
      throw new Error('知识条目缺少来源或字段无效，第 ' + (i+1) + ' 条');
    }
    if (ids.has(r.id)) throw new Error('重复知识 ID ' + r.id);
    ids.add(r.id);
    const row: Knowledge = {id:r.id,kind:r.kind,domain:r.domain,topic:r.topic,statement:r.statement,
      sources:[...new Set<string>(r.sources)],tags:r.tags,year:r.year,stance:r.stance,status:r.status};
    for (const k of fields) if (r[k]) row[k]=r[k];
    return row;
  });
}

export function loadKnowledge(p: Paths, cutoff?: number) {
  const db = readJsonIfExists<Store>(file(p));
  if (!db) return [];
  if (db.version !== 1) throw new Error('未知知识库版本');
  const rows = validateKnowledge(db.entries);
  return cutoff === undefined ? rows : rows.filter(r => r.year !== undefined && r.year <= cutoff);
}

// Authoritative raw rows are retained. Merging is a view, so a dated query cannot
// accidentally inherit a later paper's statement, source list or resolution.
export function saveKnowledge(p: Paths, input: unknown, partition?: string) {
  const rows = validateKnowledge(input);
  if (!partition && rows.some(r=>r.origin?.startsWith('proposal:'))) throw new Error('提案来源请从精读笔记同步');
  return withLock(file(p)+'.lock', () => {
    const existing = loadKnowledge(p);
    const ids = new Map(existing.filter(r => !partition || r.origin !== partition).map(r => [r.id,r]));
    for (const row of rows) {
      const previous = ids.get(row.id);
      if (previous && previous.origin !== row.origin) throw new Error('知识 ID 与其他来源冲突 ' + row.id);
      ids.set(row.id,row);
    }
    const entries = [...ids.values()];
    const changed = JSON.stringify(existing) !== JSON.stringify(entries);
    if (changed) writeJson(file(p), {version:1, updated:now(), entries});
    return {imported:rows.length,total:entries.length,changed};
  });
}

export function families(rows: Knowledge[]) {
  const groups = new Map<string,Knowledge[]>();
  for (const r of rows) {
    const key = JSON.stringify([r.kind,normalized(r.domain),normalized(r.topic)]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(r);
  }
  return [...groups.values()].map(members => {
    const first = members[0]!;
    const statements = new Map<string,Knowledge>();
    const positive = new Set<string>(), negative = new Set<string>();
    for (const r of members) {
      const k = JSON.stringify({...r, id:undefined, sources:undefined,
        statement:normalized(r.statement)});
      const previous = statements.get(k);
      if (!previous) statements.set(k,{...r});
      else previous.sources = [...new Set([...previous.sources,...r.sources])];
      if (r.stance) (r.stance === 'supports' ? positive : negative).add(normalized(r.conditions ?? ''));
    }
    const conflict = !positive.size || !negative.size ? 'none'
      : [...positive].some(c => c && negative.has(c)) ? 'comparable'
      : positive.has('') || negative.has('') ? 'unknown_conditions' : 'different_conditions';
    return {kind:first.kind,domain:first.domain,topic:first.topic,conflict,
      source_count:new Set(members.flatMap(r=>r.sources)).size,member_ids:members.map(r=>r.id),entries:[...statements.values()]};
  });
}

function tokens(s: string) {
  const words = normalized(s).match(/[a-z0-9]{2,}|[\p{Script=Han}]+/gu) ?? [];
  return new Set(words.flatMap(w => /^[a-z0-9]/.test(w) ? [w] : Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2)))
    .filter(w => !/^(the|of|in|to|for|and|with|as|is|from|cross|under|across|on|by|at|an|or|研究|问题|方案|提升|如何|提高|优化|方法|生成|降低|增加|减少|已有|通过|同时|进行|使用)$/.test(w)));
}

export function retrieve(rows: Knowledge[], query: string, observations: string[], max = 80) {
  const q = tokens(query), obs = tokens(observations.join(' '));
  const score = (s:string, terms:Set<string>) => [...tokens(s)].filter(t=>terms.has(t)).length;
  const ranked = rows.map(r=>{
    const head=[r.topic,...r.tags??[]].join(' ');
    const body=[r.statement,r.mechanism,r.conditions,r.boundary,r.structure,r.cause,r.remaining].join(' ');
    const relevance = (terms:Set<string>)=>3*score(head,terms)+score(body,terms)+score(r.domain,terms);
    return {r,primary:relevance(q),secondary:relevance(obs)};
  }).sort((a,b)=>b.primary-a.primary || b.secondary-a.secondary);
  // Observations break ties or supply context for a vague question. They
  // should not turn an unrelated paper in a reading list into a new problem.
  const best = ranked[0]?.primary ?? 0;
  const seeds = best ? ranked.filter(x=>x.primary*3 >= best) : ranked.filter(x=>x.secondary);
  const related = new Set(seeds.slice(0,10).flatMap(({r})=>[r.topic,...r.tags??[]].map(normalized)));
  const direct = new Set(seeds.map(x=>x.r.id));
  const selected = ranked.filter(({r})=>direct.has(r.id) || [r.topic,...r.tags??[]].some(t=>related.has(normalized(t))));
  // Reserve room for both sides even if one kind dominates the first page.
  const counts = {problem:0,insight:0};
  const hits = selected.filter(({r})=> ++counts[r.kind] <= Math.ceil(max/2)).map(x=>({...x.r,tags:[...x.r.tags??[]]}));
  // Shared topic phrases are retrieval hints, never proof of equivalence.
  for (const a of hits.filter(r=>r.kind==='problem')) {
    for (const b of hits.filter(r=>r.kind==='insight')) {
      if (normalized(a.topic)===normalized(b.topic)) continue;
      const shared = normalized(a.topic).match(/[一-龥]{3,}/g) ?? [];
      const other = normalized(b.topic);
      const phrases = shared.flatMap(word => {

        for (let n=Math.min(12,word.length);n>=3;n--) {
          for (let i=0;i<=word.length-n;i++) if (other.includes(word.slice(i,i+n))) return [word.slice(i,i+n)];
        }
        return [];
      }).filter(w=>!['learning','training','model','classification','研究方法','神经网络'].includes(w));
      const words = tokens(other);
      const common = [...tokens(a.topic)].filter(t=>/^[a-z]{3,}$/.test(t) && words.has(t)
        && !/^(data|training|model|models|learning|using|based|source|target|only|domain|domains|different|between)$/.test(t));
      if (common.length >= 2) phrases.push(common.sort().join(' '));
      for (const t of phrases) for (const r of [a,b]) if (!r.tags.includes(t)) r.tags.push(t);
    }
  }
  return hits;
}

export function learnReadings(paths: Paths, id:string, domain?:string, topic?:string) {
  const draft = readJson<Research>(paths.research).innovation;
  if (!draft) throw new Error('需要带研究目标的提案');
  const byId = snapshotsById(evidenceRecords(paths.root,id));
  const rows: Knowledge[] = [], skipped:string[]=[];
  const origin = 'proposal:'+id;
  for (const note of draft.readings ?? []) {
    const record = byId.get(note.fetch_event_id);
    const source = object(record?.payload);
    if (!record || source.material_kind !== 'full_text' || ![note.mechanism,note.result,note.locator].every(valid)) {
      skipped.push(note.fetch_event_id); continue;
    }
    snapshotBytes(paths.root,record);
    const base = {domain:domain || draft.idea, topic:topic || draft.goal || draft.idea,
      sources:[String(source.url || source.local_path || note.fetch_event_id)],origin,locator:note.locator,
      conditions:note.assumptions,assumption:note.assumptions,boundary:note.limit,tags:[draft.idea]};
    const key = origin+':'+note.fetch_event_id;
    rows.push({...base,id:key+':i',kind:'insight',statement:note.result,mechanism:note.mechanism});
    if (valid(note.limit)) rows.push({...base,id:key+':p',kind:'problem',statement:note.limit,
      attempted:note.mechanism,status:'unknown'});
  }
  for (const o of draft.observations ?? []) {
    const refs=o.evidence_refs ?? [];
    if (!valid(o.text) || !refs.length || refs.some(ref=>!byId.has(ref))) continue;
    const sources=refs.map(ref=>{
      const record=byId.get(ref)!;
      snapshotBytes(paths.root,record);
      const s=object(record.payload);
      return String(s.url || s.local_path || ref);
    });
    rows.push({id:origin+':obs:'+sha256(o.id),kind:'problem',origin,domain:domain||draft.idea,
      topic:topic||draft.goal||draft.idea,statement:o.text,sources,status:'unknown',tags:[draft.idea]});
  }
  return {...saveKnowledge(paths,rows,origin),skipped};
}
