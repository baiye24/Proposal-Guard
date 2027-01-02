// Paired inverse retrieval. Keep full external records local and publish IDs only.
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { importInsightPro } from '../dist/core/insightpro.js';

const domains=['2d-to-3d-supervision-lifting','360-video-adaptive-streaming','abstractive-summarization'];
const [old,current]=process.argv.slice(2).map(s=>path.resolve(s));
assert(old && current,'node scripts/compare-retrieval.mjs <old run.mjs> <new run.mjs>');
const digest=s=>createHash('sha256').update(s).digest('hex');
const bundle=file=>digest(readFileSync(path.join(path.dirname(file),'proposal-guard.mjs')));
const work=mkdtempSync(path.join(tmpdir(),'pg-retrieval-'));
const call=(file,...args)=>{
  const r=spawnSync(process.execPath,[file,...args],{cwd:work,encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024});
  assert.equal(r.status,0,r.stderr);
  return JSON.parse(r.stdout);
};
try {
  const pool=[];
  for (const domain of domains) {
    const rows=await importInsightPro('online',domain,8);
    const problems=rows.filter(r=>r.kind==='problem');
    assert.equal(problems.length,4);
    pool.push(...problems);
  }
  const data=pool.map(r=>({id:r.id,domain:r.domain,topic:r.id,kind:r.kind,statement:r.statement,cause:r.cause,sources:r.sources.slice(0,1)}));
  writeFileSync(path.join(work,'rows.json'),JSON.stringify(data));
  call(current,'knowledge','--input','rows.json');
  const cases=[];
  for(const target of pool) {
    assert(target.topic!==target.statement && !target.topic.includes(target.id));
    const args=['directions','--idea',target.topic,...data.flatMap(r=>['--observation',JSON.stringify(r)])];
    function run(file) {
      const o=call(file,...args);
      const items=[...(o.cards??[]),...o.directions,...o.strategies,...o.investigations.flatMap(r=>r.hypotheses)];
      const links=items.map(v=>{
        const text=JSON.stringify(v,(k,x)=>['observation','idea'].includes(k)||k==='evidence'&&Array.isArray(x)?undefined:x);
        return data.filter(r=>text.includes(r.sources[0])).map(r=>r.id);
      }).filter(ids=>ids.length);
      return links.slice(0,3);
    }
    cases.push({id:target.id,queryHash:digest(target.topic),old:run(old),current:run(current)});
  }
  const count=(key,n)=>cases.filter(c=>c[key].slice(0,n).flat().includes(c.id)).length;
  const report={domains,node:process.version,hash:digest(JSON.stringify(data)),bundles:[bundle(old),bundle(current)],
    summary:{n:cases.length,old:[count('old',1),count('old',3)],current:[count('current',1),count('current',3)]},cases};
  writeFileSync(new URL('../research/benchmark-090/retrieval.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
  console.log(report.summary);
} finally { rmSync(work,{recursive:true,force:true}); }
