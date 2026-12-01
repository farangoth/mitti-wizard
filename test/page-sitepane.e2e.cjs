// Browser test: site details pane (source, similar sites, actions), merge and rename, account-only cards. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'pane-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1300,height:900}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 await p.evaluate(()=>{
   const H=['Email','Nom','Prénom','Pays','Ville'];
   const rows=[['a@ex.fr','A','A','France','Lyon'],['b@ex.fr','B','B','France','Lyon Centre'],['c@ex.fr','C','C','France','Marseille'],['d@ex.fr','D','D','Spain','Madrid']];
   S.sheets=[{file:'f.xlsx',name:'Export',headers:H,rows}]; S.ctx.sel=null; S.mapping=profileSheets();
   S.account={source:'bridge',orgId:'o',orgName:'Acme',typeIds:{site:'t',group:'g'},rootLabels:['country'],levelNames:{},sites:[{id:'s1',name:'Marseille Port',description:'',parentId:'',ancestors:[],members:4,path:['Marseille Port'],label:'country'}],groups:[],users:[],permissionSets:[]};
   S.api.connected=true; buildPlan(); S.cleanOk=true; S.step=4; S.tab='sites'; render();
 });
 // a plan card
 await p.evaluate(()=>{ const c=[...document.querySelectorAll('.hcard[data-act=sedit]')].find(x=>/Madrid/.test(x.textContent)); c.click(); });
 await p.waitForTimeout(200);
 let pane=await p.evaluate(()=>{ const e=document.querySelector('.hpane'); return e?e.innerText.replace(/\s+/g,' '):''; });
 ok(/Madrid/.test(pane)&&/Source: From your file/.test(pane)&&/People: 1 in the plan/.test(pane)&&/Save/.test(pane)&&/Remove/.test(pane),'clicking a card opens a details pane with source, people and actions: '+pane.slice(0,200));
 ok(await p.evaluate(()=>getComputedStyle(document.querySelector('.hpane')).position==='fixed'),'the pane floats over the page');
 // similar sites: Lyon ~ Lyon Centre? (different words) vs Marseille ~ Marseille Port (extra word) -> not similar
 await p.evaluate(()=>{ const c=[...document.querySelectorAll('.hcard[data-act=sedit]')].find(x=>/Marseille/.test(x.textContent)); c.click(); }); await p.waitForTimeout(200);
 pane=await p.evaluate(()=>document.querySelector('.hpane').innerText.replace(/\s+/g,' '));
 ok(/No similar site found/.test(pane),'"Marseille" is not offered as similar to "Marseille Port" (extra word): '+pane.slice(0,160));
 // account-only card
 await p.evaluate(()=>{ const c=[...document.querySelectorAll('.hcard[data-act=sinfo]')].find(x=>/Marseille Port/.test(x.textContent)); c&&c.click(); }); await p.waitForTimeout(200);
 pane=await p.evaluate(()=>{ const e=document.querySelector('.hpane'); return e?e.innerText.replace(/\s+/g,' '):''; });
 ok(/Already in the account \(read only\)/.test(pane)&&/4 in the account/.test(pane)&&!/Remove/.test(pane),'an account-only card opens a read-only pane: '+pane.slice(0,200));
 // merge: two plan sites with typo names
 await p.evaluate(()=>{ S.info=null; S.edit=null; snapshot(); const fr=S.plan.sites.find(n=>n.name==='France'); fr.children.push({id:uid(),name:'Lyon Centre',description:'',children:[],src:'file',open:true}); fr.children.push({id:uid(),name:'Lyon Centr',description:'',children:[],src:'file',open:true}); S.plan.users[0].sites=['France > Lyon Centr']; annotateMigration(); render(); });
 const idx=await p.evaluate(()=>flatView(siteView()).find(v=>v.name==='Lyon Centr').p);
 await p.evaluate((i)=>{ const c=document.querySelector('.hcard[data-act=sedit][data-p="'+i+'"]'); c.click(); },idx); await p.waitForTimeout(200);
 ok(await p.evaluate(()=>/Lyon Centre/.test(document.querySelector('.hpane').innerText)&&!!document.querySelector('[data-act=smerge]')),'the typo twin is listed as similar with a merge button');
 await p.evaluate(()=>document.querySelector('[data-act=smerge]').click()); await p.waitForTimeout(300);
 const after=await p.evaluate(()=>({names:flatSites().map(f=>f.n.name),u:S.plan.users[0].sites}));
 ok(!after.names.includes('Lyon Centr')&&after.names.includes('Lyon Centre')&&JSON.stringify(after.u)==='["France > Lyon Centre"]','merge removes the twin and moves its people: '+JSON.stringify(after.u));
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
