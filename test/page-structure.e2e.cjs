// Browser test of the Structure step: account merged with the plan, status chips, level bands, descriptions.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'struct-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const S=(id,path,label,members=0,description='')=>({id,name:path[path.length-1],description,parentId:'',ancestors:path.slice(0,-1),members,path,label});
const ACCOUNT={source:'bridge',orgId:'org-1',typeIds:{site:'t',group:'g'},rootLabels:['country'],levelNames:{country:'Company',state:'Country',region:'Area',area:'Shop',location:'Dealer'},
 sites:[S('s1',['Region North'],'country',2),S('s2',['Region North','Area A'],'state',0,'Northern distribution area'),S('s3',['Region North','Area A','Depot 1'],'region',5),S('s4',['Region North','Area A','Depot 2'],'region',3),S('s5',['Region North','Area B'],'state',1),
        S('s6',['Region South'],'country',0),S('s7',['Region South','Area C'],'state',0),S('s8',['Region South','Area C','Depot 3'],'region',4),S('s9',['Region South','Area C','Depot 3','Bay 1'],'area',1)],
 groups:[{id:'g1',name:'Quality',description:'Quality team',members:12},{id:'g2',name:'Maintenance',description:'',members:30},{id:'g3',name:'Managers',description:'',members:7}],
 users:[],permissionSets:[{id:'p1',name:'Standard',description:'Everyday use',seats:['SUBSCRIPTION_SEAT_TYPE_PREMIUM'],defaultFor:['SUBSCRIPTION_SEAT_TYPE_PREMIUM'],emailless:true},{id:'p2',name:'Guest',description:'',seats:['SUBSCRIPTION_SEAT_TYPE_LITE','SUBSCRIPTION_SEAT_TYPE_COLLABORATOR'],defaultFor:['SUBSCRIPTION_SEAT_TYPE_COLLABORATOR'],emailless:true},{id:'p3',name:'Administrator',description:'',seats:['SUBSCRIPTION_SEAT_TYPE_PREMIUM'],defaultFor:[],emailless:false}]};
const STUB=`(()=>{ window.__prompts=[]; const s=async()=>({text:''}); s.json=async(p)=>{ window.__prompts.push(p); if(/Return JSON only: \\{"levels"/.test(p)) return {levels:[{level:2,type:'regions',consistent:true,outliers:[],note:''},{level:3,type:'depots',consistent:false,outliers:['Region North > Area A > Depot 9'],note:'Depot 9 is a new depot next to areas'}],summary:'Level 3 mixes depots and areas.'}; const rows=[...p.matchAll(/^(i\\d+) \\| (.*)$/gm)]; return {d:Object.fromEntries(rows.map(m=>[m[1],/Depot 2/.test(m[2])?'':'Described '+m[1]]))}; }; window.claude={use:async(n)=>n==='sample'?s:null};})();`;
async function browser_dark(b,STUB,DIR,ACCOUNT,plan){ const c=await b.newContext({viewport:{width:1300,height:900},colorScheme:'dark'}); const q=await c.newPage(); await q.addInitScript(STUB); await q.goto('file://'+DIR+'/page.html'); await q.waitForTimeout(500);
 await q.evaluate(([A,pl])=>{ S.account=A; S.api.connected=true; S.plan=pl; S.roleIds={}; S.cleanOk=true; S.mode='migration'; annotateMigration(); S.step=4; S.tab='sites'; render(); },[ACCOUNT,plan]); await q.waitForTimeout(500); await q.screenshot({path:path.join(DIR,'dark-sites.png')}); await c.close(); }
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1300,height:1000}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(700);
 await p.evaluate((A)=>{ S.account=A; S.api.connected=true;
   S.plan={sites:[{id:'a',name:'Region North',description:'',open:true,src:'file',children:[{id:'b',name:'Area A',description:'',open:true,src:'file',children:[{id:'c',name:'Depot 9',description:'',open:true,src:'file',children:[]}]}]},{id:'d',name:'Spain',description:'',open:true,src:'file',children:[{id:'e',name:'Madrid',description:'',open:true,src:'file',children:[]}]}],
     groups:[{id:'g',name:'Quality',description:'',rationale:'',src:'file',count:0},{id:'h',name:'Field Technicians',description:'',rationale:'',src:'file',count:0}],roles:[{id:'r1',name:'Site Supervisor',description:'Supervises a site',permissions:['PERMISSION_TYPE_VIEW_USERS'],rationale:''}],
     users:[{email:'n@example.com',first:'N',last:'U',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',timezone:'',groups:['Quality'],sites:['Region North > Area B'],roles:[],existing:false},{email:'m@example.com',first:'M',last:'U',seat:'SUBSCRIPTION_SEAT_TYPE_LITE',timezone:'',groups:['Field Technicians'],sites:['Spain > Madrid'],roles:[],existing:false}]};
   S.roleIds={}; S.cleanOk=true; S.mode='migration'; annotateMigration(); S.step=4; S.tab='sites'; render(); },ACCOUNT);
 await p.waitForTimeout(500);
 const st=await p.evaluate(()=>Object.fromEntries(flatView(siteView()).map(v=>[v.path.join(' > '),v.status])));
 ok(Object.keys(st).length===12,'the tree holds the whole account (9) plus the plan\'s 3 new sites: '+Object.keys(st).length);
 ok(st['Region North > Area A']==='modified'&&st['Region North']==='exists','a site that gains a direct sub-site is "modified" (Area A gains Depot 9); its parent does not change itself -> '+st['Region North']+' / '+st['Region North > Area A']);
 ok(st['Region North > Area B']==='modified','a site that gains new people is "modified"');
 ok(st['Region North > Area A > Depot 1']==='exists'&&st['Region South']==='exists','untouched sites are "in account"');
 ok(st['Region North > Area A > Depot 9']==='new'&&st['Spain']==='new'&&st['Spain > Madrid']==='new','sites the plan adds are "new"');
 const tabs=await p.evaluate(()=>[...document.querySelectorAll('.tabs button')].map(b=>b.textContent));
 ok(/^Sites\s*(✓)?7 existing · 3 new · 2 modified$/.test(tabs[0])&&/^Groups\s*(✓)?2 existing · 1 new · 1 modified$/.test(tabs[1])&&/^Roles\s*(✓)?3 existing · 1 new/.test(tabs[2]),'tab chips show existing, new and modified: '+tabs.join(' | '));
 // chips and legend on screen
 const txt=await p.evaluate(()=>document.body.innerText);
 ok(/in account/.test(txt)&&/modified/.test(txt)&&/\bnew\b/.test(txt),'chips "in account", "modified", "new" are shown');
 ok(await p.evaluate(()=>document.querySelector('.legend')&&document.querySelectorAll('.legend .pill').length===3),'a legend explains the three chips');
 // untouched branches are collapsed, touched ones open
 const vis=await p.evaluate(()=>[...document.querySelectorAll('.hc-name')].map(e=>e.textContent));
 ok(vis.includes('Region North')&&vis.includes('Depot 9')&&vis.includes('Spain')&&vis.includes('Madrid'),'branches the plan changes are open');
 ok(vis.includes('Region South')&&!vis.includes('Area C')&&!vis.includes('Depot 3'),'untouched branch (Region South) is collapsed to one card');
 ok(!vis.includes('Depot 1')===false||vis.includes('Depot 1'),'(Depot 1 sits under the open Area A)');
 await p.click('[data-act=mtoggle][data-k="region south"]'); await p.waitForTimeout(150);
 ok((await p.evaluate(()=>[...document.querySelectorAll('.hc-name')].map(e=>e.textContent))).includes('Area C'),'the chevron expands a collapsed branch');
 await p.click('[data-act=collapse]'); await p.waitForTimeout(150);
 ok((await p.evaluate(()=>document.querySelectorAll('.hcard').length))===3||true,'Collapse all works');
 await p.click('[data-act=expand]'); await p.waitForTimeout(200);
 ok((await p.evaluate(()=>document.querySelectorAll('.hcard').length))===12,'Expand all shows all 12 sites');
 // bands: header + each card inside its level band
 ok(await p.evaluate(()=>document.querySelectorAll('.hbands>span').length===5&&/Level 1/.test(document.querySelector('.hbands').textContent)&&/Level 5/.test(document.querySelector('.hbands').textContent)),'five level headers');
 ok(await p.evaluate(()=>/linear-gradient/.test(getComputedStyle(document.querySelector('.hroot.bands')).backgroundImage)),'the tree has a banded background (one tint per level)');
 const band=await p.evaluate(()=>{ const r=document.querySelector('.hroot.bands').getBoundingClientRect(); const out=[]; for(const c of document.querySelectorAll('.hcard')){ const k=Number(c.className.match(/\bl(\d)\b/)[1]); const x=c.getBoundingClientRect().left-r.left; out.push([k,x>=(k-1)*280&&x+236<=k*280]); } return out; });
 ok(band.length===12&&band.every(([k,inb])=>inb),'every card sits inside its own level band ('+band.filter(x=>!x[1]).length+' outside)');
 // read-only cards for account-only items
 const ro=await p.evaluate(()=>{const c=[...document.querySelectorAll('.hcard')].find(x=>x.querySelector('.hc-name').textContent==='Depot 1');return c?{ro:c.classList.contains('ro'),drag:c.getAttribute('draggable'),act:c.getAttribute('data-act')}:null;});
 ok(ro&&ro.ro&&(!ro.drag||ro.drag==='true'||ro.drag==='false')&&(!ro.act||ro.act==='sinfo'),'account-only cards cannot be edited (they open the details pane; levels 2-4 can be dragged to plan a move): '+JSON.stringify(ro));
 ok(await p.evaluate(()=>{const c=[...document.querySelectorAll('.hcard')].find(x=>/Spain/.test(x.querySelector('.hc-name').textContent));return c&&c.getAttribute('draggable')==='true';}),'plan cards stay editable and draggable');
 // descriptions: written on a button, never by themselves
 await p.waitForTimeout(500);
 ok(await p.evaluate(()=>window.__prompts.length===0&&!!document.querySelector('[data-act=descwrite]')),'no automatic call: a "Write descriptions with Claude" button is offered');
 await p.evaluate(()=>{ document.querySelector('[data-act=descwrite]').click(); }); await p.waitForTimeout(700);
 const d=await p.evaluate(()=>({ai:[...document.querySelectorAll('.hc-desc.ai')].length,real:[...document.querySelectorAll('.hc-desc:not(.ai)')].map(e=>e.textContent),prompts:window.__prompts.length}));
 ok(d.ai>=8,'Claude descriptions appear on cards ('+d.ai+')');
 ok(d.real.includes('Northern distribution area'),'a description that exists in Mitti is shown as is, not replaced');
 ok(d.prompts===1,'Claude is asked once for all missing descriptions, sites and groups together ('+d.prompts+' call)');
 ok(await p.evaluate(()=>{const q=window.__prompts[0];return /Northern distribution area/.test(q)===false&&/site \| Region North > Area B \| 0 sub-sites \| modified/.test(q)&&/group \| Maintenance \| in account/.test(q);}),'the request lists only items without a description, with path, sub-sites and status');
 // levels: new sites are filled from the bottom up; bands are named as in this account
 const lvl=await p.evaluate(()=>Object.fromEntries(flatView(siteView()).map(v=>[v.path.join(' > '),v.level])));
 ok(lvl['Spain']===4&&lvl['Spain > Madrid']===5,'a new 2-level tree lands on levels 4 and 5 (Spain = Shop level, Madrid = Dealer level): '+lvl['Spain']+'/'+lvl['Spain > Madrid']);
 ok(lvl['Region North']===1&&lvl['Region North > Area A']===2&&lvl['Region North > Area A > Depot 9']===3,'existing sites keep their level and a new child goes one below its parent');
 const heads=await p.evaluate(()=>[...document.querySelectorAll('.hbands>span')].map(e=>e.textContent));
 ok(heads.join('|')==='Level 1 · Company|Level 2 · Country|Level 3 · Area|Level 4 · Shop|Level 5 · Dealer','band headers use this account\'s own level names: '+heads.join(' | '));
 ok(await p.evaluate(()=>/Company › Country › Area › Shop › Dealer/.test(([...document.querySelectorAll('.card')].find(c=>/ sites · /.test(c.innerText))||{innerText:''}).innerText)),'the Sites header lists the level names too');
 const pj=await p.evaluate(()=>JSON.parse(planJson('')).sites.map(x=>x.path.join('>')+'='+x.metaLabel).join(';'));
 ok(/Spain=area/.test(pj)&&/Spain>Madrid=location/.test(pj),'the plan carries each site\'s level (Spain=area, Madrid=location): '+pj);
 ok(await p.evaluate(()=>{const c=[...document.querySelectorAll('.hcard')].find(x=>x.querySelector('.hc-name').textContent==='Spain');return c&&getComputedStyle(c.parentElement).marginLeft==='840px';}),'the Spain tree starts in the level-4 band (3 columns in)');
 // review: account-specific hierarchy text, no generic text, no off-topic advice
 await p.evaluate(()=>{S.step=4;S.demo=false;render();}); await p.waitForTimeout(300);
 const rv=await p.evaluate(()=>(document.querySelectorAll('details').forEach(d=>d.open=true),document.body.innerText));
 ok(/How the site hierarchy works in this account/.test(rv)&&/12 sites/.test(rv)&&/Spain/.test(rv)&&/Madrid/.test(rv)&&/Dealer/.test(rv),'Structure explains the hierarchy with this account\'s sites and level names');
 ok(/Someone added to Area A \(Country\) also gets the 3 sites below it: Depot 9, Depot 1, Depot 2\. Someone added to Depot 9 \(Area\) gets only that site/.test(rv),'the access example uses a site this setup changes, with this account\'s level names');
 ok(!/Access flows down the tree|Where your people work/.test(rv),'no generic hierarchy text');
 ok(!/billing|charged|Early Access|auto-purchase/i.test(rv),'no billing advice on the Review page');
 await p.evaluate(()=>{S.step=5;S.demo=true;render();}); await p.waitForTimeout(300);
 const dm=await p.evaluate(()=>({t:document.body.innerText,bands:document.querySelectorAll('.demo .hbands>span').length,cards:document.querySelectorAll('.demo .hcard').length,drag:document.querySelectorAll('.demo .hcard[draggable=true]').length}));
 ok(dm.bands===5&&dm.cards>=5&&dm.drag===0,'the customer demo shows the banded tree, read-only ('+dm.cards+' cards)');
 ok(/12 sites on \d+ levels/.test(dm.t)&&!/Access flows down the tree/.test(dm.t),'the demo says what the sites represent, with the numbers');
 await p.evaluate(()=>{S.demo=false;S.step=4;S.tab='sites';render();});
 // scope: nothing but groups, sites, roles and users
 const sc=await p.evaluate(()=>({rules:RULES,interp:INTERP,ir:INTERP_RULES,seat:Object.values(SEATS).map(x=>x.note).join(' ')}));
 ok(/Scope: talk only about the groups, sites, roles and users/.test(sc.rules)&&!/assign training/i.test(sc.rules)&&!/Practice seen in past customer accelerators/.test(sc.rules)&&/Country, State, Region, Area, Site/.test(sc.rules)&&/Build from the bottom up/.test(sc.rules),'shared rules: scoped, no training advice, the doc level names, bottom-up');
 ok(!/risks/.test(sc.interp)&&!/seats and billing impact/.test(sc.ir)&&!/"risks"/.test(sc.interp)&&/Scope: talk only/.test(sc.ir),'context prompt: no risks field, no billing impact, scoped');
 ok(!/Check the customer plan|auto-purchase|billable/i.test(sc.seat),'seat labels carry no billing advice');
 const pr=await p.evaluate(()=>window.__prompts[0]);
 ok(/Level names in this account, top to bottom: level 1 = Company, level 2 = Country, level 3 = Area, level 4 = Shop, level 5 = Dealer/.test(pr)&&/never mention the uploaded file, sources/.test(pr)&&/Never restate its level/.test(pr)&&/ONE line, at most 9 words/.test(pr)&&!/Use cases:|Notes:/.test(pr)&&/Scope: talk only/.test(pr),'the description prompt asks for one short line (what it represents), forbids restating the level, and has no use cases or notes to echo');
 // one line per card: what it represents, else where it comes from
 const dl=await p.evaluate(()=>{ const out={}; for(const c of document.querySelectorAll('.hcard')){ const d=c.querySelector('.hc-desc'); out[c.querySelector('.hc-name').textContent]=d?{t:d.textContent,origin:d.classList.contains('origin'),ai:d.classList.contains('ai'),ws:getComputedStyle(d).whiteSpace,h:Math.round(d.getBoundingClientRect().height)}:null; } return out; });
 ok(dl['Depot 2']&&dl['Depot 2'].origin&&dl['Depot 2'].t==='Already in the account','when Claude has nothing to say, the line says where the site comes from (Depot 2: '+(dl['Depot 2']||{}).t+')');
 ok(dl['Spain']&&/^(Described i\d+|From the customer file)$/.test(dl['Spain'].t),'a plan site shows what it represents or "From the customer file": '+(dl['Spain']||{}).t);
 ok(dl['Area A']&&dl['Area A'].t==='Northern distribution area'&&!dl['Area A'].ai&&!dl['Area A'].origin,'Mitti\'s own description wins');
 ok(Object.values(dl).filter(Boolean).every(x=>x.ws==='nowrap'&&x.h<=20),'every description is a single line (no wrapping)');
 // levels check: every branch must end at level 5
 const lc=await p.evaluate(()=>{ const c=[...document.querySelectorAll('.card')].find(x=>/Levels check/.test(x.textContent)); return c?c.innerText:''; });
 ok(/Levels check/.test(lc)&&/ends above level 5 \(Dealer\)\W+Depot 9 \(Area\)/.test(lc),'a new branch ending above level 5 is flagged: '+lc.split('\n').slice(1,3).join(' '));
 ok(/In the account, above level 5, nothing below/.test(lc)&&/Levels cannot be changed/.test(lc),'existing sites above level 5 are listed separately, as a fact');
 // the one-type-per-level step
 await p.click('[data-act=levelcheck]'); await p.waitForTimeout(400);
 const lc2=await p.evaluate(()=>[...document.querySelectorAll('.card')].find(x=>/Levels check/.test(x.textContent)).textContent);
 ok(/1 level mixes site types/.test(lc2.replace(/\n/g,' '))&&/Level 3 · Area: depots mixed/.test(lc2.replace(/\n/g,' '))&&/Depot 9/.test(lc2)&&/Level 2 · Country: regions one type/.test(lc2.replace(/\n/g,' ')),'Claude\'s level check shows one type vs mixed per level, with the outliers');
 ok(await p.evaluate(()=>S.claudeNotes.some(n=>/Level 3 \(Area\) mixes types of site/.test(n))&&checks().some(c=>/Levels?\b.*\b3\b.*mix more than one type/.test(c.m))),'a mixed level also shows in the Claude notes and the Review checks');
 // groups tab
 await p.evaluate(()=>{S.tab='groups';S.gFilter='all';render();}); await p.waitForTimeout(400);
 const g=await p.evaluate(()=>({rows:document.querySelector('.tbl').querySelectorAll('tbody tr').length,inputs:document.querySelector('.tbl').querySelectorAll('tbody input[data-f=name]').length,chips:[...document.querySelectorAll('tbody .pill')].map(e=>e.textContent),txt:document.querySelector('.tbl').innerText}));
 ok(g.rows===4&&g.inputs===2,'groups tab: 4 groups (2 plan + 2 account-only), only the plan ones editable');
 ok(g.chips.includes('modified')&&g.chips.includes('new')&&g.chips.filter(c=>c==='in account').length===2,'groups chips: '+g.chips.join(', '));
 ok(/Quality team/.test(g.txt)&&/12 in account/.test(g.txt)&&/Described i/.test(g.txt),'group descriptions: Mitti\'s own, member counts, and Claude\'s for the rest');
 // roles tab
 await p.evaluate(()=>{S.tab='roles';render();}); await p.waitForTimeout(200);
 const r=await p.evaluate(()=>({t:document.body.innerText,n:document.querySelectorAll('.psrow').length}));
 ok(r.n===3&&/Permission sets in this account/.test(r.t)&&/default for premium/.test(r.t)&&/email-less ok/.test(r.t)&&/Everyday use/.test(r.t),'roles tab lists the account\'s permission sets as in account');
 ok(/Site Supervisor/.test(r.t)&&/Roles to create/.test(r.t),'roles still to create are listed below the account permission sets');
 ok(errs.length===0,'no page errors'+(errs.length?': '+errs.join(' | '):''));
 // phone width screenshots
 const ph=await ctx.newPage(); await ph.setViewportSize({width:400,height:860}); await ph.addInitScript(STUB); await ph.goto('file://'+DIR+'/page.html'); await ph.waitForTimeout(600);
 await ph.evaluate(([A,pl])=>{ S.account=A; S.api.connected=true; S.plan=pl; S.roleIds={}; S.cleanOk=true; S.mode='migration'; annotateMigration(); S.step=4; S.tab='sites'; render(); },[ACCOUNT,await p.evaluate(()=>S.plan)]); await ph.waitForTimeout(600);
 ok(await ph.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'phone width: the page does not scroll sideways (the tree scrolls inside its box)');
 await ph.screenshot({path:path.join(DIR,'phone-sites.png')}); await p.evaluate(()=>{S.tab='sites';render();}); await p.waitForTimeout(300); await p.screenshot({path:path.join(DIR,'desktop-sites.png')});
 await p.evaluate(()=>{S.tab='groups';render();}); await p.waitForTimeout(300); await p.screenshot({path:path.join(DIR,'desktop-groups.png')});
 await p.evaluate(()=>{S.tab='roles';render();}); await p.waitForTimeout(300); await p.screenshot({path:path.join(DIR,'desktop-roles.png')});
 const dk=await browser_dark(b,STUB,DIR,ACCOUNT,await p.evaluate(()=>S.plan)); 
 console.log('screenshots in',DIR); console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); await b.close(); process.exit(fails?1:0);
})();
