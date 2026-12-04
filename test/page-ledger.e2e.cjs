// Browser test of the decision ledger (Context step) with stubbed Gong, transcript and Claude calls. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'led-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(process.env.PAGE_SRC||'docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const ROWS=[{topic:'sites',kind:'siteCount',value:'3',statement:'Acme has about 3 depots',quote:'we only run three depots',source:'https://app.gong.io/call?id=111',status:'decided'},
 {topic:'groups',kind:'groupsFrom',value:'jobs',statement:'Groups follow job titles',quote:'groups by job title',source:'https://app.gong.io/call?id=111',status:'decided'},
 {topic:'migration',kind:'migration',value:'restructure',statement:'Rename the old depots',quote:'tidy the old names',source:'https://app.gong.io/call?id=222',status:'decided'},
 {topic:'users',kind:'none',value:'',statement:'Who are the admins is still open',quote:'',source:'call 222',status:'open'},
 {topic:'bogus',kind:'none',value:'',statement:'dropped: unknown topic',quote:'',source:'',status:'decided'}];
const STUB=`(()=>{ window.__mcp=[]; window.__prompts=[];
 window.claude={use:async(n)=>n==='mcp'?{callTool:async(server,tool,input)=>{ window.__mcp.push({server,tool,urls:input.urls||null});
   if(tool==='read_document') return {payload:'Transcript text of '+input.urls[0]+' '+'we only run three depots '.repeat(6)};
   return {payload:'results https://app.gong.io/call?id=111 and https://app.gong.io/call?id=222 and https://example.com/doc'}; }}
  :n==='sample'?{json:async(prompt)=>{ window.__prompts.push(prompt); return {rows:${JSON.stringify(ROWS)}}; }}:null};})();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1200,height:1000}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(800);
 await p.evaluate(()=>{ S.mode='migration'; S.plan={sites:[{name:'Acme',description:'',status:'new',children:[]}],groups:[{id:'g',name:'Cooks',description:'',status:'new'}],roles:[],users:[]}; S.ctx.raw={'Gong calls':'1) https://app.gong.io/call?id=111 2) https://app.gong.io/call?id=222 3) https://example.com/doc'}; S.step=0; render(); });
 ok(await p.evaluate(()=>!document.querySelector('#migdec')),'migration mode alone adds no question: add only is the default');
 await p.evaluate(()=>buildLedger()); await p.evaluate(()=>render());
 const mc=await p.evaluate(()=>window.__mcp);
 ok(mc.filter(c=>c.tool==='read_document').length===2&&mc.filter(c=>c.tool==='read_document').every(c=>/gong/.test(c.urls[0])),'only the two Gong links are read in full (not the other URL)');
 ok(await p.evaluate(()=>/CALL https:\/\/app.gong.io\/call\?id=111/.test(window.__prompts[0])&&/three depots/.test(window.__prompts[0])),'the full transcript text reaches the extraction prompt');
 ok(await p.evaluate(()=>S.ctx.ledger.length===4&&!S.ctx.ledger.some(r=>r.topic==='bogus')),'rows with an unknown topic are dropped');
 const t=await p.evaluate(()=>document.querySelector('#ledger').innerText);
 ok(/we only run three depots/.test(t)&&/tidy the old names/.test(t),'each row shows its quote');
 ok(await p.evaluate(()=>!!document.querySelector('#ledger a[href="https://app.gong.io/call?id=111"]')),'a URL source is a link');
 ok(/open question/.test(t),'an unanswered question is shown as open');
 ok(!/sites; the file gives/.test(t),'1 site in the plan vs 3 said: a gap of 2 is noise, no conflict');
 ok(/optional step is off/.test(t),'restructure said on the call while the step is off: shown as a note');
 ok(await p.evaluate(()=>!!document.querySelector('#migdec')&&document.querySelector('#migdec').value==='add'),'the calls point to restructure: a choice appears, still defaulting to add only');
 // rows are used without any click; open questions are not
 ok(await p.evaluate(()=>/sites: Acme has about 3 depots/.test(ctxDigest())&&!/still open/.test(ctxDigest())&&JSON.parse(planJson('')).ledger.used.length===3),'rows reach Claude and the plan with no confirmation; the open question does not');
 await p.click('[data-act=ledger][data-v=rejected] >> nth=0'); await p.waitForTimeout(100);
 ok(await p.evaluate(()=>!/Acme has about 3 depots/.test(ctxDigest())),'removing a row takes it out');
 await p.click('[data-act=ledger][data-v=proposed]'); await p.waitForTimeout(100);
 ok(await p.evaluate(()=>/Acme has about 3 depots/.test(ctxDigest())),'Use again brings it back');
 // nothing blocks Review
 const chk=await p.evaluate(()=>checks().map(k=>[k.cls,k.m]));
 ok(chk.some(([c,m])=>c==='warn'&&/disagree with the file/.test(m))&&!chk.some(([c,m])=>c==='bad'&&/disagree|existing structure/i.test(m)),'a disagreement is a warning in Review, never a block');
 ok(await p.evaluate(()=>JSON.parse(planJson('')).ledger.migration==='add'),'the plan says add only by default');
 await p.selectOption('#migdec','restructure'); ok(await p.evaluate(()=>JSON.parse(planJson('')).ledger.migration==='restructure'),'choosing restructure is saved in the plan');
 { const note=await p.evaluate(async()=>{ const old=MCP; MCP={callTool:async()=>{ throw new Error('tool not declared: read_document'); }}; S.ctx.status=[]; S.ctx.raw={'Gong calls':'https://app.gong.io/call?id=111 https://app.gong.io/call?id=222'}; try{ await buildLedger(); }catch(e){} MCP=old; const st=(S.ctx.status||[]).find(x=>x.name==='Call transcripts'); return st&&st.note; });
   ok(/0 of 2 read in full \(first error: tool not declared: read_document\)/.test(note||''),'when no transcript can be read the note says why: '+note); }
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
