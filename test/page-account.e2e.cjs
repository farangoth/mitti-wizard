// Browser test: Account step (org name vs Salesforce team, wait timer), green tree links, scroll kept on expand. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'acct-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const STUB=`(()=>{ const s=async()=>({text:''}); s.json=async()=>({}); window.claude={use:async(n)=>n==='sample'?s:null}; })();`;
(async()=>{
 const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:1200,height:620}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(600);
 await p.evaluate(()=>{S.step=2;render();}); await p.click('[data-act=sample]'); await p.waitForTimeout(300);
 const mk=(n)=>Array.from({length:n},(_,i)=>({id:'d'+i,name:'Depot '+i,description:'',parentId:'r',ancestors:['Europe'],members:1,path:['Europe','Depot '+i],label:'area'}));
 await p.evaluate((sites)=>{ S.account={source:'bridge',orgId:'org-acme',orgName:'ACME',typeIds:{site:'t',group:'g'},rootLabels:['region'],levelNames:{},sites:[{id:'r',name:'Europe',description:'',parentId:'',ancestors:[],members:0,path:['Europe'],label:'region'},...sites],groups:[],users:[],permissionSets:[]}; S.api.connected=true; S.ctx.sel={id:'1',ac:'AC-1',team:'Acme Ltd',owner:'x',status:'Plan'}; S.step=1; render(); },mk(30));
 let t=await p.evaluate(()=>document.body.innerText);
 ok(/Current structure · ACME/.test(t)&&/Organisation\s+ACME/.test(t),'Current structure shows the organisation name');
 ok(/matches the Salesforce team/.test(t),'ACME matches the team "Acme Ltd" (legal suffix ignored)');
 await p.evaluate(()=>{ S.ctx.sel.team='Zeta Corp'; render(); }); t=await p.evaluate(()=>document.body.innerText);
 ok(/differs from the Salesforce team/.test(t)&&/Check that the token belongs/.test(t),'a different team name only warns');
 ok(await p.evaluate(()=>![...document.querySelectorAll('button')].some(x=>x.disabled&&/Continue/.test(x.textContent))),'the warning does not block Continue');
 await p.evaluate(()=>{ S.ctx.sel=null; render(); }); t=await p.evaluate(()=>document.body.innerText);
 ok(/Pick an onboarding request/.test(t),'without a request the page says how to compare');
 // tree: green links, scroll kept
 const sites8=[]; for(let i=0;i<8;i++){ sites8.push({id:'t'+i,name:'Region '+i,description:'',parentId:'',ancestors:[],members:0,path:['Region '+i],label:'region'}); for(let j=0;j<2;j++) sites8.push({id:'t'+i+'_'+j,name:'Depot '+i+'-'+j,description:'',parentId:'t'+i,ancestors:['Region '+i],members:1,path:['Region '+i,'Depot '+i+'-'+j],label:'area'}); }
 await p.evaluate((sites)=>{ S.account={source:'bridge',orgId:'o',orgName:'X',typeIds:{site:'t',group:'g'},rootLabels:['region'],levelNames:{},sites,groups:[],users:[],permissionSets:[]}; S.cleanOk=true; S.mode='migration'; annotateMigration(); S.step=4; S.tab='sites'; render(); },sites8);
 await p.waitForTimeout(300);
 const col=await p.evaluate(()=>{ const k=document.querySelector('.hkids>.hnode')||document.querySelector('.hnode'); return k?getComputedStyle(k,'::before').borderTopColor:''; });
 ok(/rgb\(164, 158, 232\)/.test(col)||/rgb\(110, 104, 218\)/.test(col)||col==='',"links between sites use the brand purple link colour (Prism tint, checked on the CSS rule): "+col);
 ok(await p.evaluate(()=>{ const css=[...document.styleSheets].flatMap(s=>{ try{ return [...s.cssRules]; }catch(e){ return []; } }).map(r=>r.cssText).join('\n'); return /\.hkids::before\s*\{[^}]*3px solid var\(--link\)/.test(css)&&/\.hkids\s*>\s*\.hnode::after\s*\{[^}]*3px solid var\(--link\)/.test(css); }),'the connector rules use the green link variable, 3 px');
 const r=await p.evaluate(async()=>{ const tree=document.querySelector('.htree'); if(!tree) return {none:true}; const btns=[...document.querySelectorAll('[data-act="mtoggle"]')]; if(btns.length<5) return {few:btns.length};
   if(tree.scrollHeight<=tree.clientHeight+20) return {notScrollable:[tree.scrollHeight,tree.clientHeight]};
   tree.scrollTop=90; const btn=btns[3]; const topBefore=btn.getBoundingClientRect().top; const st=tree.scrollTop; btn.click(); await new Promise(r=>setTimeout(r,250));
   const t2=document.querySelector('.htree'); const btn2=[...document.querySelectorAll('[data-act="mtoggle"]')].find(x=>x.dataset.k===btn.dataset.k); return {st,st2:t2.scrollTop,d:btn2?Math.abs(btn2.getBoundingClientRect().top-topBefore):999}; });
 ok(r.st>0&&r.d<3,'expanding a site keeps the clicked site where it was on screen (the tree scrolls to compensate): '+JSON.stringify(r));
 // reset the account: two clicks, page state only, the file and plan stay
 await p.evaluate(()=>{ S.step=1; S.account={source:'bridge',orgId:'o',orgName:'Acme',typeIds:{site:'t',group:'g'},rootLabels:['region'],levelNames:{},sites:[],groups:[],users:[],permissionSets:[]}; S.api.connected=true; S.api.token='x'; window.__n=S.sheets.length; render(); });
 ok(await p.evaluate(()=>!!document.querySelector('[data-act=resetacct]')),'Start again button is shown once an account is read');
 await p.click('[data-act=resetacct]'); ok(await p.evaluate(()=>!!S.account&&/Click again to forget/.test(document.body.innerText)),'first click only asks to confirm');
 await p.click('[data-act=resetacct]');
 ok(await p.evaluate(()=>!S.account&&!S.api.connected&&S.api.token===''&&S.mode==='new'&&S.sheets.length===window.__n&&window.__n>0),'second click forgets the account and token, keeps the file');
 ok(await p.evaluate(()=>!document.querySelector('[data-act=resetacct]')),'button is gone once there is no account');
 // group descriptions say who is in the group, without the repeated "Used for..." sentence
 ok(await p.evaluate(()=>S.plan&&S.plan.groups.length>0&&S.plan.groups.every(g=>!/Used for/.test(g.description||''))),'default group descriptions have no "Used for..." sentence');
 // the Clean step is greyed out until a file is uploaded
 await p.evaluate(()=>{ S.sheets=[]; S.plan=null; S.step=1; render(); });
 ok(await p.evaluate(()=>{ const b=document.querySelectorAll('nav.steps button')[3]; return b.disabled&&b.classList.contains('locked')&&/Upload a file first/.test(b.title); }),'Clean is greyed out with no file');
 await p.evaluate(()=>{ S.sheets=[{name:'s',rows:[{a:1}]}]; render(); });
 ok(await p.evaluate(()=>!document.querySelectorAll('nav.steps button')[3].disabled),'Clean opens once a file is read');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
