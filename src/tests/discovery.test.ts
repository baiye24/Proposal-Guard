import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { families, loadKnowledge, saveKnowledge, type Knowledge } from '../core/knowledge.js';
import { discovery, discoveryCommand } from '../core/discovery.js';
import { createProposal } from '../core/proposal.js';
import { blueprint } from '../core/ideation.js';
import { projectPaths,readJson,writeJson } from '../core/util.js';
import type { Research } from '../core/brief.js';

const a:Knowledge={id:'a',kind:'insight',domain:'检测',topic:'目标定位',statement:'稀疏定位提速',
  mechanism:'稀疏定位',boundary:'小目标易漏检',sources:['A'],year:2015,stance:'supports',conditions:'夜间'};
const b:Knowledge={...a,id:'b',statement:'稠密定位改善召回',mechanism:'稠密定位',sources:['B'],year:2016};
const p:Knowledge={id:'p',kind:'problem',domain:'检测',topic:'目标定位',statement:'小目标漏检',sources:['P'],year:2015};
test('按时间先过滤再聚合，保留分歧及每篇定位，未标年不能泄漏',t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'pg-history-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const paths=projectPaths(dir);
  const rows=[a,b,p,{...a,id:'u',year:undefined,stance:'opposes',sources:['unknown']}];
  saveKnowledge(paths,rows);
  assert.equal(saveKnowledge(paths,rows).changed,false);
  assert.throws(()=>saveKnowledge(paths,[{...a,sources:[]}]));
  assert.deepEqual(loadKnowledge(paths,2015).map(r=>r.id),['a','p']);
  assert.equal(families(loadKnowledge(paths))[0]?.conflict,'comparable');
  assert.equal(families([a,{...a,id:'x',sources:['X']}])[0]?.entries.length,1);
  assert.equal(families([a,{...a,id:'x',locator:'p.9',sources:['X']}])[0]?.entries.length,2);
  const card=discovery(paths,'目标定位',[]).cards.find(c=>c.components)!;
  const plan=blueprint(card);
  assert.equal(plan.claims.length,3);
  assert.deepEqual(plan.claims[2]?.depends_on,plan.claims.slice(0,2).map(c=>c.id));
});

test('评议绑定卡片，修订保留，写入不夹带私有检索式，不覆盖同名或跨题候选',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'pg-panel-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const paths=projectPaths(dir);
  saveKnowledge(paths,[a,p]);
  const proposal=createProposal(paths,'design','目标定位');
  const report=discovery(paths,'目标定位',[]);
  const card=report.cards[0]!.id;
  const f=path.join(dir,'review.json');
  const vote={reviewer:'R',card,decision:'revise',reason:'缺少对照',revision:'改变阈值'};
  const batch=report.discussion.batch;
  writeJson(f,{batch,reviews:[vote,vote]});
  assert.throws(()=>discovery(paths,'目标定位',[],8,undefined,f),/重复/);
  writeJson(f,{batch,reviews:[vote],amendments:[{card,author:'A',response:'加入消融',mechanism:'改变采样阈值',control:'固定阈值',falsification:'未改善'}]});
  const args=['--card',card,'--proposal',proposal.state.proposal_id!,'--adopt','分层','--baseline','原流程','--reviews',f];
  await discoveryCommand(paths,'blueprint',args);
  await assert.rejects(discoveryCommand(paths,'blueprint',args),/同名/);
  const other=discovery(paths,'夜间目标定位',[]).cards[0]!;
  await assert.rejects(discoveryCommand(paths,'blueprint',['--idea','夜间目标定位','--card',other.id,...args.slice(2,-2)]),/选题/);
  const saved=readJson<Research>(proposal.paths.research).innovation!.candidates.at(-1)!;
  assert.equal(saved.change,'改变采样阈值');
  assert.deepEqual(saved.claims![0]!.queries,[]);
  saveKnowledge(paths,[b]);
  assert.throws(()=>discovery(paths,'目标定位',[],8,undefined,f),/批次/);
});

test('重建在生成后读取目标，评分不跨卡拼接',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'pg-replay-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const paths=projectPaths(dir);
  saveKnowledge(paths,[a,b,p]);
  const f=path.join(dir,'target.json'),scores=path.join(dir,'scores.json');
  writeJson(f,{year:2016,source:'B',criteria:['位置','类别']});
  const args=['--idea','目标定位','--until','2015','--target',f];
  const r=await discoveryCommand(paths,'reconstruct',args);
  if(!('assessment' in r)) throw new Error();
  assert.equal(r.report.knowledge.available,2);
  assert.ok(r.assessment.length>=2);
  for(const [i,row] of r.assessment.entries()) row.checks.forEach((c,j)=>{c.judgment=i===j;c.reason='逐项比对';});
  writeJson(scores,r);
  const result=await discoveryCommand(paths,'reconstruct',[...args,'--judgments',scores]);
  assert.ok('best' in result && result.best===1 && result.complete===false);
  await assert.rejects(discoveryCommand(paths,'reconstruct',[...args,'--observation','未来信息']));
});
