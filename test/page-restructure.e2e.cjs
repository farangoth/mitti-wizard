// Browser test: the restructure proposal in migration mode. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'rs-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve(process.env.PAGE_SRC||'docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1200,height:1000}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(600);
 await p.evaluate(()=>{ S.account={source:'bridge',orgName:'Acme',sites:[{id:'n1',name:'North',path:['North'],label:'area',members:7},{id:'l1',name:'Leeds',path:['North','Leeds'],label:'location',members:3}],groups:[],users:[],permissionSets:[],levelNames:{},typeIds:{}};
  S.sheets=[{file:'f.csv',name:'Users',headers:['Email','Region','Depot'],rows:[['a@x.test','Yorkshire','Leeds'],['b@x.test','Yorkshire','Hull']]}]; S.mapping=profileSheets(); buildPlan(); S.cleanOk=true; S.step=4; S.tab='sites'; S.mode='migration'; render(); });
 ok(await p.evaluate(()=>!!document.querySelector('#restructurecard')),'migration mode: the restructure card is on the Sites tab');
 await p.evaluate(()=>{ document.querySelector('#restructurecard').open=true; }); await p.click('[data-act=proprestructure]'); await p.waitForTimeout(200);
 const P=await p.evaluate(()=>S.restructure);
 ok(P.moves.some(m=>m.id==='l1'&&m.newParentPath.join('>')==='Acme>Yorkshire'),'Leeds is moved under Yorkshire (below the new top site), not created twice: '+JSON.stringify(P.moves.map(m=>m.name+'->'+m.newParentPath)));
 ok(P.creates.some(c=>c.path.join('>')==='Acme>Yorkshire')&&P.creates.some(c=>c.path.join('>')==='Acme>Yorkshire>Hull'),'Yorkshire and Hull are new');
 ok(P.retire.some(r=>r.id==='n1'&&r.members===7),'North is listed to empty, with its 7 people');
 ok(await p.evaluate(()=>/this tool never deletes a site/.test(document.querySelector('#restructurecard').innerText)),'the card says old sites are emptied and archived by hand');
 await p.click('[data-act=applyrestructure]'); await p.waitForTimeout(200);
 const pj=await p.evaluate(()=>JSON.parse(planJson('')));
 ok(pj.changes.some(c=>c.type==='move'&&c.id==='l1'&&JSON.stringify(c.newParentPath)==='["Acme","Yorkshire"]'),'the move is in the plan changes, to be applied by the restructure stage');
 ok(pj.retire.length===1&&pj.retire[0].id==='n1','the plan lists what to empty and archive');
 ok(await p.evaluate(()=>S.allowRestructure===true&&/restructure/.test(curStages())),'the restructure stage is switched on (own dry run)');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs[0]:''));
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
