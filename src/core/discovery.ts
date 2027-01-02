import { parseArgs } from 'node:util';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { families, learnReadings, loadKnowledge, retrieve, saveKnowledge } from './knowledge.js';
import { importInsightPro } from './insightpro.js';
import { blueprint, ideate } from './ideation.js';
import { suggestDirections } from './directions.js';
import { getProposal } from './proposal.js';
import { type projectPaths, readJson, withLock, writeJson, sha256 } from './util.js';
import type { Research, Candidate } from './brief.js';

type Paths = ReturnType<typeof projectPaths>;
type Card = ReturnType<typeof ideate>['cards'][number];
const json = (name:string) => JSON.parse(readFileSync(name,'utf8').replace(/^\uFEFF/,''));
function number(value:string, max:number) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error('参数范围 1–'+max);
  return n;
}

type Review = { reviewer:string; card:string; decision:'retain'|'revise'|'reject'; reason:string; revision?:string };
function panel(cards:Card[], file?:string) {
  const batch = sha256(JSON.stringify(cards));
  const packet = file ? json(file) : {batch,reviews:[]};
  if (packet?.batch !== batch || !Array.isArray(packet.reviews)) throw new Error('评议批次与当前候选不匹配');
  const seen = new Set<string>();
  for (const r of packet.reviews as Review[]) {
    if (!r || ![r.reviewer,r.reason].every(x=>typeof x==='string' && x.trim()) ||
      !cards.some(c=>c.id===r.card) || !['retain','revise','reject'].includes(r.decision) ||
      (r.decision==='revise' && !(typeof r.revision==='string' && r.revision.trim()))) throw new Error('评议无效或缺少修改意见');
    const key = JSON.stringify([r.card,r.reviewer.trim().toLowerCase()]);
    if (seen.has(key)) throw new Error('同一评议人重复评价同一候选');
    seen.add(key);
  }
  const reviews:Review[]=packet.reviews;
  const order = cards.map(c=>{
    const votes=reviews.filter(v=>v.card===c.id);
    const retain=votes.filter(v=>v.decision==='retain').length;
    const reject=votes.filter(v=>v.decision==='reject').length;
    return {card:c.id,retain,reject,revise:votes.length-retain-reject,disputed:!!(retain && reject),votes};
  }).sort((a,b)=>(b.retain-b.reject)-(a.retain-a.reject));
  const amendments = packet.amendments ?? [];
  if (!Array.isArray(amendments)) throw new Error('amendments 应为数组');
  const edited = new Set<string>();
  const revised = amendments.map(a=>{
    if (!a || !cards.some(c=>c.id===a.card) || edited.has(a.card)
      || ![a.author,a.response,a.mechanism,a.control,a.falsification].every(x=>typeof x==='string' && !!x.trim())) {
      throw new Error('作者修订需要唯一候选、署名、答复、机制、对照和证伪条件');
    }
    edited.add(a.card);
    return {card:String(a.card),author:String(a.author),response:String(a.response),
      mechanism:String(a.mechanism),control:String(a.control),falsification:String(a.falsification)};
  });
  return {batch,order,revised,reviewers:new Set(reviews.map(r=>r.reviewer.trim().toLowerCase())).size,
    note:'仅汇总宿主提供的意见。保留票减否决票排序，平票沿用原序，争议和修改意见交由作者复核。'};
}

export function discovery(p:Paths, idea:string, observations:string[], limit=8, until?:number, reviews?:string) {
  const base=suggestDirections(idea,observations);
  const entries=loadKnowledge(p,until);
  const hits=retrieve(entries,base.idea,observations);
  const grouped=families(hits);
  const result=ideate(base.idea,grouped.flatMap(g=>g.entries),limit);
  const discussion=panel(result.cards,reviews);
  const cards=discussion.order.map(row=>{
    const original=result.cards.find(c=>c.id===row.card)!;
    const amendment=discussion.revised.find(a=>a.card===row.card);
    if (!amendment) return original;
    return {...original,mechanism:amendment.mechanism,control:amendment.control,falsification:amendment.falsification,
      original_mechanism:original.mechanism,queries:[],delta:'作者修订后需重新检查先例和适用条件。',amendment};
  });
  return {...base,...result,cards,discussion,knowledge:{available:entries.length,matched:hits.length,until,
    groups:grouped.map(({entries,...rest})=>({...rest,distinct:entries.length}))}};
}

// The held-out contribution never enters retrieval, generation or ranking.
function reconstruct(report:ReturnType<typeof discovery>,until:number,target?:string, judgments?:string) {
  const holdout = target ? json(target) : undefined;
  if (target && (!holdout || !Number.isInteger(holdout.year) || holdout.year<=until ||
    typeof holdout.source!=='string' || !holdout.source.trim() ||
    !Array.isArray(holdout.criteria) || !holdout.criteria.length ||
    !holdout.criteria.every((s:unknown)=>typeof s==='string' && s.trim()))) throw new Error('目标需含截止年之后的 year、source、criteria');
  const criteria:string[]=holdout?.criteria ?? [];
  const batch=sha256(JSON.stringify([until,report.discussion.batch,holdout]));
  const packet=judgments ? json(judgments) : undefined;
  if (judgments && (!target || packet?.batch!==batch || !Array.isArray(packet.assessment)
    || packet.assessment.length!==report.cards.length)) throw new Error('评分与历史目标或候选批次不匹配');
  const assessment=report.cards.map((c,i)=>{
    const row=packet?.assessment[i];
    if (packet && (row?.card!==c.id || !Array.isArray(row.checks) || row.checks.length!==criteria.length)) throw new Error('评分记录不完整');
    const checks=criteria.map((criterion,j)=>{
      const check=row?.checks[j];
      if (packet && (check?.criterion!==criterion || typeof check.judgment!=='boolean' ||
        typeof check.reason!=='string' || !check.reason.trim())) throw new Error('每项需布尔判断和依据');
      return {criterion,judgment:check?.judgment??null,reason:check?.reason??''};
    });
    return {card:c.id,checks};
  });
  const best=packet ? Math.max(0,...assessment.map(a=>a.checks.filter(x=>x.judgment).length)) : null;
  return {until,report,holdout,batch,assessment,best,complete:best===null?null:best===criteria.length,
    limits:'只按知识记录年份截断，未知年份排除。请独立核查资料版本及预训练泄漏，逐卡评判，不能跨卡拼接。'};
}

export async function discoveryCommand(project:Paths, command:string,args:string[]) {
  const str={type:'string'} as const;
  const {values:v}=parseArgs({args,options:{
    idea:str,observation:{type:'string',multiple:true},proposal:str,domain:str,topic:str,input:str,
    insightpro:str,until:str,limit:str,reviews:str,card:str,adopt:str,baseline:str,target:str,judgments:str,
    kind:str,host:str,'session-id':str,
  }});
  const allowed:Record<string,string[]> = {
    knowledge:['input','insightpro','domain','limit','topic','proposal','idea','until'],
    directions:['idea','observation','proposal','until','limit','reviews','kind','host','session-id'],
    blueprint:['idea','observation','proposal','until','limit','reviews','adopt','baseline','card'],
    reconstruct:['idea','until','target','judgments','limit'],
  };
  for(const key of Object.keys(v)) if(!allowed[command]?.includes(key)) throw new Error(command+' 不支持 --'+key);
  const until=v.until===undefined ? undefined : number(v.until,9999);
  if(command==='knowledge') {
    if ([v.input,v.insightpro,v.proposal].filter(x=>x!==undefined).length>1) throw new Error('一次仅可指定一种知识来源');
    if(v.input!==undefined) return saveKnowledge(project,json(v.input));
    if(v.insightpro!==undefined) {
      const records=await importInsightPro(v.insightpro,v.domain??'',number(v.limit??'40',1000));
      return {...saveKnowledge(project,records),ids:records.map(r=>r.id),origin:'InsightPro'};
    }
    if(v.proposal) {
      const {paths}=getProposal(project,v.proposal);
      return withLock(path.join(paths.directory,'state.lock'),()=>learnReadings(paths,v.proposal!,v.domain,v.topic));
    }
    const all=loadKnowledge(project,until).filter(r=>(!v.domain||r.domain===v.domain)&&(!v.topic||r.topic===v.topic));
    const rows=v.idea ? retrieve(all,v.idea,[]) : all;
    return {available:all.length,matched:rows.length,groups:families(rows).slice(0,number(v.limit??'40',1000))};
  }
  if(command==='reconstruct' && (!until || v.proposal || v.observation || v.reviews)) {
    throw new Error('历史重建只使用 --idea、--until 和有年份的知识，可选 --limit、--target');
  }
  const run=()=>{
    const proposal=v.proposal ? getProposal(project,v.proposal) : undefined;
    const research=proposal ? readJson<Research>(proposal.paths.research) : undefined;
    const draft=research?.innovation;
    const observations=v.observation ?? draft?.observations?.map(o=>o.text) ?? [];
    if(observations.some(s=>!s.trim())) throw new Error('--observation 不能为空');
    const report=discovery(project,v.idea??draft?.idea??'',observations,number(v.limit??'8',50),until,v.reviews);
    if(command==='directions') return report;
    if(command==='reconstruct') return reconstruct(report,until!,v.target,v.judgments);
    const card=report.cards.find(c=>c.id===v.card);
    if(!card) throw new Error('请用相同选题、观察和检索范围下的 --card ID');
    const plan=blueprint(card);
    if ('amendment' in card) plan.claims=[{id:card.id,text:card.mechanism,queries:[],conditions:card.conditions}];
    const discussion={...report.discussion.order.find(r=>r.card===card.id),
      amendment:report.discussion.revised.find(a=>a.card===card.id)};
    if(v.adopt===undefined) return {...plan,discussion};
    if(!proposal || !draft || !v.baseline?.trim() || !v.adopt.trim() || proposal.state.blocked_reason==='paused' ||
      !['research','design'].includes(proposal.state.stage)) throw new Error('写入候选需要可编辑的调研或设计提案、名称和 --baseline');
    if(report.idea!==draft.idea.trim()) throw new Error('写入时选题应与提案一致');
    if(draft.candidates.some(c=>c.name.trim()===v.adopt!.trim())) throw new Error('已存在同名候选，请保留已有记录');
    // Search strings may include local observations. Never implicitly publish
    // them via study --candidate. Only the author supplies public queries.
    const candidate:Candidate={name:v.adopt.trim(),option:'pending',baseline:v.baseline,change:card.mechanism,
      tradeoff:card.failure,source_refs:[],experiment:[plan.experiment,...plan.controls,plan.falsification].join(' '),
      claims:plan.claims.map(c=>({...c,queries:[]})),recheck:[],revision:{closest:'',overlap:'',delta:'',decision:'',increment:null},
      idea_card:{card,discussion,blueprint:plan}};
    draft.candidates.push(candidate);
    writeJson(proposal.paths.research,research);
    return {...plan,discussion,adopted:candidate.name,research:proposal.paths.research,next:'填写公开检索式，再用 study --candidate 查重。外部线索需另行核实全文。'};
  };
  return v.proposal ? withLock(path.join(getProposal(project,v.proposal).paths.directory,'state.lock'),run) : run();
}
