// Browser test: migration matching of the file's bottom-level sites with the account, proposals and optional changes. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'match-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1300,height:900}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 await p.evaluate(()=>{
   const H=['Email','Nom','Prénom','Pays','Ville'];
   const rows=[['a@ex.fr','A','A','France','Lyon'],['b@ex.fr','B','B','France','Warehouse'],['c@ex.fr','C','C','Spain','Madrid']];
   S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel=null; S.mapping=profileSheets();
   const mk=(id,path,label,members=0)=>({id,name:path[path.length-1],description:'',parentId:'',ancestors:path.slice(0,-1),members,path,label});
   S.account={source:'bridge',orgId:'o',orgName:'Acme',typeIds:{site:'t',group:'g'},rootLabels:['country'],levelNames:{},
     sites:[mk('11111111-1111-4111-8111-111111111111',['France'],'country'),mk('22222222-2222-4222-8222-222222222222',['France','Entrepôt'],'state',4),mk('33333333-3333-4333-8333-333333333333',['Iberia'],'country'),mk('44444444-4444-4444-8444-444444444444',['Iberia','Madrid'],'state',2)],groups:[],users:[],permissionSets:[]};
   S.api.connected=true; buildPlan(); S.cleanOk=true; S.step=4; S.tab='sites'; render();
 });
 const f=await p.evaluate(()=>siteMatchFindings().map(x=>x.v.path.join('>')+' -> '+x.acct.path.join('>')+' ['+x.kind+']'));
 ok(f.some(x=>/France>Warehouse -> France>Entrepôt \[similar\]/.test(x))&&f.some(x=>/Spain>Madrid -> Iberia>Madrid \[elsewhere\]/.test(x)),'a translated name and a same-name-other-place site are found: '+JSON.stringify(f));
 ok(!f.some(x=>/France>Lyon/.test(x)),'a site with no counterpart is not flagged');
 const txt=await p.evaluate(()=>document.querySelector('.card.ask').innerText.replace(/\s+/g,' '));
 ok(/Match with the account/.test(txt)&&/Only the bottom-level sites carry data/.test(txt),'the Sites tab opens with the matching card: '+txt.slice(0,120));
 // one prompt only: the choice is applied at once in the main pane, there is no second proposal in the chat
 await p.evaluate(()=>{ S.chat.pending=null; S.chat.msgs=[]; S.chatOpen=false; const i=siteMatchFindings().findIndex(x=>x.kind==='elsewhere'); document.querySelector('[data-act=smatch][data-w=use][data-i="'+i+'"]').click(); }); await p.waitForTimeout(300);
 ok(await p.evaluate(()=>!document.getElementById('proposal')&&!S.chatOpen&&!(S.chat.pending&&S.chat.pending.ops.length)&&S.chat.msgs.length===0),'"Use the account\'s site" asks nothing in the chat: no second prompt');
 const st=await p.evaluate(()=>{ const v=flatAll().find(x=>x.name==='Madrid'); return {path:v.path.join('>'),status:v.status,q:S.mqueue.map(d=>d.act)}; });
 ok(st.path==='Iberia>Madrid'&&(st.status==='exists'||st.status==='modified'),'the file site is the account\'s site at once (in account, gets its people): '+JSON.stringify(st));
 ok(JSON.stringify(st.q)==='["use"]','the decision is in the queue');
 ok(await p.evaluate(()=>/Decided/.test(document.querySelector('.card').parentElement.innerText)||[...document.querySelectorAll('details[data-mk=decided]')].length===1),'it is listed under Decided');
 // the queue survives a rebuild of the plan
 await p.evaluate(()=>{ buildPlan(); render(); });
 ok(await p.evaluate(()=>{ const v=flatAll().find(x=>x.name==='Madrid'); return v.path.join('>')==='Iberia>Madrid'&&S.mqueue.length===1; }),'after the plan is rebuilt the queued decision is applied again');
 // keep both
 await p.evaluate(()=>{ const i=siteMatchFindings().findIndex(x=>x.kind==='similar'); document.querySelector('[data-act=smatch][data-w=both][data-i="'+i+'"]').click(); }); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>S.mqueue.some(d=>d.act==='both')&&!siteMatchFindings().some(x=>x.kind==='similar')&&flatAll().some(v=>v.name==='Warehouse')&&flatAll().some(v=>v.name==='Entrepôt')),'"Keep both": the pair stops asking and both sites stay');
 await p.evaluate(()=>{ const i=S.mqueue.findIndex(d=>d.act==='both'); undoDecision(i); render(); });
 ok(await p.evaluate(()=>siteMatchFindings().some(x=>x.kind==='similar')),'Undo brings the question back');
 // optional change to an existing site
 await p.evaluate(()=>{ const i=siteMatchFindings().findIndex(x=>x.kind==='similar'); document.querySelector('[data-act=smatch][data-w=rename][data-i="'+i+'"]').click(); }); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>S.siteChanges.length===1&&S.siteChanges[0].type==='rename'&&S.siteChanges[0].from==='Entrepôt'&&S.siteChanges[0].name==='Warehouse'),'"Rename the account\'s site" is recorded as a change');
 ok(await p.evaluate(()=>!JSON.parse(planJson('')).changes.length&&!/restructure/.test(curStages())),'not in the plan or the stages until the user allows it');
 await p.evaluate(()=>{ const c=document.getElementById('allowre'); c.checked=true; c.dispatchEvent(new Event('change',{bubbles:true})); }); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>{ const j=JSON.parse(planJson('')); return j.changes.length===1&&j.changes[0].id==='22222222-2222-4222-8222-222222222222'&&/restructure/.test(curStages()); }),'once allowed, the change is in the plan and the restructure stage is added');
 // plan a rename and a move from the details pane of an account-only site; drag and drop; top site over the existing top-level sites; move people
 await p.evaluate(()=>{ S.siteChanges=[]; S.allowRestructure=false; const mk=(id,path,label,members=0)=>({id,name:path[path.length-1],description:'',parentId:'',ancestors:path.slice(0,-1),members,path,label});
   S.account={source:'bridge',orgId:'o',orgName:'Acme',typeIds:{site:'t',group:'g'},rootLabels:['region'],levelNames:{},
     sites:[mk('a1',['Europe'],'region'),mk('a2',['Asia'],'region'),mk('a3',['Europe','Spain'],'area'),mk('a4',['Asia','Japan'],'area'),mk('a5',['Europe','Spain','Madrid'],'location',2)],groups:[],users:[],permissionSets:[]};
   S.ctx.sel=null; buildPlan(); S.cleanOk=true; S.step=4; S.tab='sites'; S.info=null; render(); });
 await p.evaluate(()=>{ S.treeOpen={}; flatView(siteView()).forEach(v=>S.treeOpen[v.key]=true); render(); });
 await p.evaluate(()=>{ const c=[...document.querySelectorAll('.hcard[data-act=sinfo]')].find(x=>/Spain/.test(x.textContent)); c.click(); }); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>{ const sel=document.getElementById('ac-parent'); return !!sel&&[...sel.options].some(o=>/Asia/.test(o.textContent))&&![...sel.options].some(o=>/Madrid/.test(o.textContent)); }),'the pane of an account site offers only valid new parents (one level up)');
 await p.evaluate(()=>{ document.getElementById('ac-name').value='Spain (ES)'; document.getElementById('ac-parent').value='a2'; document.querySelector('[data-act=achg]').click(); }); await p.waitForTimeout(250);
 ok(await p.evaluate(()=>S.siteChanges.length===2&&S.siteChanges.some(c=>c.type==='rename'&&c.name==='Spain (ES)')&&S.siteChanges.some(c=>c.type==='move'&&c.newParentId==='a2')&&S.allowRestructure),'a rename and a move are planned from the pane');
 // drag and drop: Japan (level 4) onto Europe (level 3) is allowed; onto a level-4 site is refused
 await p.evaluate(()=>{ S.siteChanges=[]; S.allowRestructure=false; render(); });
 const drag=(from,to)=>p.evaluate(([f,t])=>{ const find=(n)=>[...document.querySelectorAll('.hcard[data-act=sinfo]')].find(x=>x.querySelector('.hc-name').textContent.trim()===n); const a=find(f),b=find(t); const dt=new DataTransfer(); a.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt})); b.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt})); b.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt})); return S.siteChanges.length; },[from,to]);
 await p.evaluate(()=>{ S.treeOpen={}; flatView(siteView()).forEach(v=>S.treeOpen[v.key]=true); render(); });
 ok(await drag('Japan','Spain')===0,'dropping a level-4 site on another level-4 site is refused (levels cannot be skipped)');
 ok(await drag('Japan','Europe')===1&&await p.evaluate(()=>S.siteChanges[0].type==='move'&&S.siteChanges[0].id==='a4'&&S.siteChanges[0].newParentId==='a1'),'dropping Japan on Europe plans a move under Europe');
 // top site over the existing top-level sites
 await p.evaluate(()=>{ S.siteChanges=[]; S.mqueue=[]; S.reTouched=false; S.allowRestructure=false; buildPlan(); render(); });
 ok(await p.evaluate(()=>S.scan.some(f=>f.id==='top'&&f.act==='topwrap')),'the file check lists the organisation site above the existing top-level sites');
 const tw=await p.evaluate(()=>{ const j=JSON.parse(planJson('')); const acme=j.sites.find(x=>x.path.join()==='Acme'); return {acme:acme&&acme.metaLabel,lvl:acme&&acme.level,moves:j.changes.map(c=>c.type+':'+c.id+'>'+c.newParentPath.join('/')),stages:curStages()}; });
 ok(tw.acme==='state'&&tw.lvl===2&&tw.moves.length===2&&/restructure/.test(tw.stages),'by default the plan has the organisation site one level above the existing top-level sites (state, level 2), a move for each, and the restructure stage: '+JSON.stringify(tw));
 await p.evaluate(()=>{ document.body.insertAdjacentHTML('beforeend','<button id="tw" data-act="topwrap"></button>'); document.getElementById('tw').click(); }); await p.waitForTimeout(300);
 ok(await p.evaluate(()=>!JSON.parse(planJson('')).sites.some(x=>x.path.join()==='Acme')&&!/restructure/.test(curStages())),'the button turns it off: no organisation site, no restructure stage');
 await p.evaluate(()=>{ document.getElementById('tw').click(); }); await p.waitForTimeout(300);
 ok(await p.evaluate(()=>JSON.parse(planJson('')).sites.some(x=>x.path.join()==='Acme')),'and on again');
 await p.evaluate(()=>{ S.step=4; S.mode='migration'; render(); }); await p.evaluate(()=>{ const c=document.getElementById('moveusers'); c.checked=true; c.dispatchEvent(new Event('change',{bubbles:true})); }); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>/removeold/.test(curStages())&&!/removeold/.test((S.structureOnly=true,curStages()))),'moving people adds the removeold stage, and never in a sites-and-groups-only run');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
