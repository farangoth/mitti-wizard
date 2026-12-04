// Browser test: file scan (all-sites markers, >100 groups pattern, org-named top site, Clean step decisions). Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'scan-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 const r=await p.evaluate(()=>{
   const H=['Email','Nom','Prénom','SITE D\'INTERVENTION','TOUS SITES','Départements'];
   const rows=[]; const sites=['Lyon','Paris','Nice']; let i=0;
   for(let reg=0;reg<10;reg++) for(let t=0;t<20;t++){ i++; rows.push(['p'+i+'@ex.fr','Nom'+i,'Prenom'+i,sites[i%3],'', 'EMEA'+reg+'[TEAM '+String.fromCharCode(65+t)+']']); }
   rows.push(['boss@ex.fr','Chef','Big','ALL','','EMEA0[TEAM A]']); rows.push(['vp@ex.fr','Vice','Pres','','oui','EMEA1[TEAM B]']);
   S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel={id:'1',ac:'AC-1',team:'Acme Corp',owner:'x',status:'Plan'};
   S.mapping=profileSheets(); buildPlan();
   const roles=Object.fromEntries(Object.entries(S.mapping.sheets[0].cols).map(([k,v])=>[k,v.as]));
   const boss=S.plan.users.find(u=>u.email==='boss@ex.fr'), vp=S.plan.users.find(u=>u.email==='vp@ex.fr');
   return {roles,groups:S.plan.groups.length,rule:S.groupRule,siteNames:S.plan.sites.map(n=>n.name),kids:S.plan.sites[0]&&S.plan.sites[0].children.map(n=>n.name),boss:boss&&boss.sites,vp:vp&&vp.sites,allSiteCreated:JSON.stringify(S.plan.sites).includes('"ALL"'),scan:S.scan.map(f=>f.id)};
 });
 ok(r.roles['TOUS SITES']==='allsites','TOUS SITES is read as the all-sites column: '+JSON.stringify(r.roles));
 ok(r.groups===20&&r.rule&&r.rule.before===200&&r.rule.after===20&&/brackets/.test(r.rule.kind),'200 groups REGION[TEAM] become 20 teams: '+JSON.stringify(r.rule));
 ok(r.siteNames.length===1&&r.siteNames[0]==='Acme Corp'&&r.kids.length===3,'one top site named after the organisation groups the 3 sites: '+JSON.stringify([r.siteNames,r.kids]));
 ok(!r.allSiteCreated,'the value ALL did not become a site');
 ok(JSON.stringify(r.boss)==='["Acme Corp"]'&&JSON.stringify(r.vp)==='["Acme Corp"]','both all-sites people (the ALL value and the TOUS SITES column) get the top site: '+JSON.stringify([r.boss,r.vp]));
 ok(['allsites','groups','top'].every(x=>r.scan.includes(x)),'the file check lists all three findings: '+r.scan.join(','));
 await p.evaluate(()=>{ S.step=3; render(); }); let t=await p.evaluate(()=>document.body.innerText);
 ok(/File check/.test(t)&&/If you skip: I group by the part in brackets/.test(t)&&/Keep all 200/.test(t),'the Clean step shows the file check with one-line resolutions');
 await p.evaluate(()=>{ S.groupRuleOff=true; S.topSiteOff=true; buildPlan(); });
 const r2=await p.evaluate(()=>({groups:S.plan.groups.length,tops:S.plan.sites.map(n=>n.name),boss:S.plan.users.find(u=>u.email==='boss@ex.fr').sites}));
 ok(r2.groups===200&&r2.tops.length===3&&r2.boss.length===3,'reversing both keeps 200 groups, 3 top sites, and the all-sites person gets all 3: '+JSON.stringify([r2.groups,r2.tops,r2.boss]));
 // Clean decisions: a translation / abbreviation is proposed, never a different word
 await p.evaluate(()=>{
   const H=['Email','Nom','Prénom','Equipe'];
   const names=['Sales Operations','Sales Ops','Sales Managers','Sales Operations','Maintenance','Mantenimiento','Maintenance'];
   const rows=names.map((g,i)=>['q'+i+'@ex.fr','N'+i,'P'+i,g]);
   S.sheets=[{file:'g.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel=null; S.groupRuleOff=false; S.topSiteOff=false; S.overrides={}; S.reviewed={};
   S.mapping=profileSheets(); buildPlan(); S.step=3; S.cleanOk=false; render();
 });
 const cats=await p.evaluate(()=>[...document.querySelectorAll('div.card[data-cat]')].map(c=>c.dataset.cat+': '+[...c.querySelectorAll('tbody tr')].map(r=>r.innerText.replace(/\s+/g,' ').trim()).join(' | ')));
 ok(cats.length===1&&/Sales Ops/.test(cats[0])&&/Mantenimiento/.test(cats[0])&&!/Managers/.test(cats[0]),'proposals: Sales Ops~Sales Operations and Mantenimiento~Maintenance, never Sales Managers: '+JSON.stringify(cats));
 ok(await p.evaluate(()=>!/waiting for your decision/.test(document.body.innerText)&&!document.querySelector('[data-act=jumpask]')&&cleanReady()),'a possible match never blocks: no footer, the step is accepted');
 await p.evaluate(()=>document.querySelector('[data-act=catall][data-v="1"]').click()); await p.waitForTimeout(300);
 const after=await p.evaluate(()=>{ const d=document.querySelector('details.card[data-cat]'); return d?{open:d.open,head:d.querySelector('summary').innerText.replace(/\s+/g,' ')}:null; });
 ok(after&&!after.open&&/decided: merged all/.test(after.head),'after the decision the category collapses and its header says what was decided: '+JSON.stringify(after));
 const hp=await p.evaluate(()=>{ S.scan=[{id:'inactive',title:'Inactive people',n:3,sev:'warn',line:'3 people are marked inactive. Resolution: they are left out of the plan.',act:'keepinactive',actLabel:'Include them'},{id:'allsites',title:'All-sites access',n:2,line:'2 people are marked all sites. Resolution: I give them the top site.'}]; const h=scanCard(); return h; });
 ok(/Input needed:<\/b> Do the people marked inactive get an account\?/.test(hp)&&/Button (&quot;|")Include them(&quot;|") switches between creating them/.test(hp),'a choice line says the input needed and what the button changes');
 ok(/If you skip: They are left out of the plan\./.test(hp),'the line says what happens if you skip');
 ok(/Input needed:<\/b> none, just check\./.test(hp)&&/If you skip: nothing changes/.test(hp),'a line with no button says "none, just check"');
 await p.evaluate(()=>{ const d=document.createElement('div'); d.id='tmpj'; d.innerHTML='<div class="alert warn" id="w1">x</div>'; document.body.appendChild(d); });
 const jr=await p.evaluate(()=>{ const r=jumpToAttention(); return {r,flash:document.getElementById('w1').classList.contains('flash')}; });
 ok(jr.r===true&&jr.flash,'the jump button finds the first open alert and highlights it');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
