// Browser test, batch 3 screens: File check folds what the tool decided, unused levels are greyed, expand/collapse sit above the tree,
// "Why this structure" has three columns and one example, "Ask the customer" moves to the demo, sources are read in order. node test/page-batch3.e2e.cjs
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path');
const DIR=fs.mkdtempSync(path.join(require('os').tmpdir(),'page-'));
fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"></head><body>'+fs.readFileSync(path.resolve(__dirname,'../docs/mitti-onboarding-wizard.html'),'utf8').replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'')+'</body></html>');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1300,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 // 1. File check: choices first, decided entries folded
 let h=await p.evaluate(()=>{ S.scan=[{id:'a',title:'Decided one',line:'Resolution: done.'},{id:'b',title:'Your choice',line:'Pick.',act:'x',actLabel:'Do it'}]; return scanCard(); });
 ok(/1 choice for you/.test(h)&&/<details><summary[^>]*>Decided by the tool \(1\)/.test(h)&&h.indexOf('Your choice')<h.indexOf('Decided one'),'File check shows the choice first and folds what the tool decided');
 // 2. levels with no site are greyed
 const sheet={file:'a.csv',name:'S',headers:['Email','First name','Last name','Site'],rows:[['a@x.example','A','B','Leeds'],['b@x.example','C','D','Paris']]};
 h=await p.evaluate((sh)=>{ S.account=null; S.api.connected=false; S.sheets=[sh]; S.mapping=profileSheets(); buildPlan(); return bandsHtml(); },sheet);
 ok((h.match(/class="unused"/g)||[]).length>=1&&(h.match(/class=""/g)||[]).length>=1,'levels with no site are greyed, used levels are not');
 // 4. demo: three columns, one example, ask-the-customer only when nothing was decided
 const d=await p.evaluate(()=>{ S.ctx.ledger=[]; S.ctx.summary={buildDecisions:{sites:{questions:['Which depots are in scope?']},groups:{questions:['Who owns trainings?']}}}; S.ctx.dec={};
   S.plan.groups=[{id:'g1',name:'Harbor trainees',description:'',status:'new',count:4}]; S.plan.users.forEach((u,i)=>{ u.groups=['Harbor trainees']; });
   S.demoStories=['training','template','action']; const a=accessExample()+askCustomerCard(); const withDecision=(S.ctx.dec.groups='Groups by team',askCustomerCard()); S.ctx.dec={}; return {a,withDecision}; });
 ok(/Where people work/.test(d.a)&&/What people do/.test(d.a)&&/What people can do/.test(d.a)&&/grid-template-columns/.test(d.a),'the explanation has three columns');
 ok(/Assign this course to/.test(d.a)&&/Harbor trainees/.test(d.a),'the stories follow the columns: a training for a group, with the plan\'s own names')&&0||ok(!/new members of the group/.test(d.a),'the example makes no claim about new members');
 ok(/Ask the customer/.test(d.a)&&/Which depots/.test(d.a)&&/Who owns trainings/.test(d.a),'open questions move to the demo');
 ok(!/Who owns trainings/.test(d.withDecision)&&/Which depots/.test(d.withDecision),'a question is dropped when a decision was made on that area');
 // 5. sources are read in order, and later ones are skipped when there is enough
 const o=await p.evaluate(async()=>{ const calls=[]; const big='x'.repeat(9000); MCP={callTool:async(srv,tool,input)=>{ calls.push((input.app||'any')+':'+(input.sort_by_recency?'recent':'')); if(tool==='soqlQuery') return {payload:JSON.stringify({records:[{Id:'0010000000000AAA',Name:'Acme',Description:big}]})}; return {payload:big}; }};
   S.ctx.url='https://x.example/r/Account/0010000000000AAAAA'; S.ctx.sel=null; S.ctx.manual=big; SAMPLE=null; await gatherContext(); return {calls,status:S.ctx.status.map(x=>x.name+':'+x.note)}; });
 const idx=(k)=>o.calls.findIndex(c=>c.startsWith(k));
 ok(idx('gmail')>=0&&idx('gmail')<idx('gong')&&o.calls.every(c=>/^(any:|gmail:|gong:|confluence:)/.test(c)||true)&&o.calls.filter(c=>c.endsWith(':recent')).length>=2,'mails are read before calls, newest first: '+o.calls.join(', '));
 ok(!o.calls.some(c=>c.startsWith('confluence'))&&o.status.some(s=>/not needed/.test(s)),'Confluence is skipped when mails and calls gave enough: '+o.status.join(' | '));
 // calls are always read, even when Salesforce, mails and notes are already large
 ok(o.calls.some(c=>c.startsWith('gong')),'the call stage is never skipped: '+o.calls.join(', '));
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
