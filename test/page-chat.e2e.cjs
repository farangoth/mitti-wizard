// Browser test: Claude's side chat proposes changes in a pane with Apply / Reject; nothing changes before Apply. Needs Playwright.
const {chromium}=require('playwright'); const fs=require('fs'); const path=require('path'); const os=require('os');
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
const DIR=fs.mkdtempSync(path.join(os.tmpdir(),'chat-')); fs.writeFileSync(path.join(DIR,'page.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>'+fs.readFileSync(path.resolve('docs/mitti-onboarding-wizard.html'),'utf8')+'</body></html>');
const STUB=`(()=>{ window.__sys=[]; const s=async(hist,opts)=>{ window.__sys.push(hist[0].content); const t=(opts.tools||[]).find(x=>x.name==='edit_plan'); if(t&&/add a site/i.test(hist[hist.length-1].content)){ t.execute({ops:[{op:'add_site',name:'Zed Depot',parentPath:[]},{op:'add_group',name:'Night Shift'}]}); return {text:'I propose a new site and a new group.'}; } return {text:'Ok.'}; }; s.json=async()=>({}); window.claude={use:async(n)=>n==='sample'?s:null}; })();`;
(async()=>{
 const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1300,height:900}})).newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.addInitScript(STUB); await p.goto('file://'+DIR+'/page.html'); await p.waitForTimeout(500);
 await p.evaluate(()=>{S.step=2;render();}); await p.click('[data-act=sample]'); await p.waitForTimeout(300);
 await p.evaluate(()=>{ S.cleanOk=true; S.step=4; S.chatOpen=true; render(); });
 const before=await p.evaluate(()=>({sites:flatSites().length,groups:S.plan.groups.length}));
 await p.fill('#chatin','Please add a site and a group'); await p.click('#chatform button'); await p.waitForTimeout(500);
 ok(await p.evaluate(()=>/Never ask the user for a go/.test(window.__sys[0])),'the chat is told never to ask for a go');
 const mid=await p.evaluate(()=>({sites:flatSites().length,groups:S.plan.groups.length,pane:!!document.getElementById('proposal'),text:document.getElementById('proposal')&&document.getElementById('proposal').innerText.replace(/\s+/g,' ')}));
 ok(mid.pane&&/Claude proposes 2 changes/.test(mid.text)&&/Add site "Zed Depot"/.test(mid.text)&&/Add group "Night Shift"/.test(mid.text),'a proposal pane lists the changes: '+mid.text);
 ok(mid.sites===before.sites&&mid.groups===before.groups,'nothing changed yet');
 ok(await p.evaluate(()=>!!document.querySelector('[data-act=chatapply]')&&!!document.querySelector('[data-act=chatreject]')),'Apply and Reject buttons are there');
 await p.click('[data-act=chatreject]'); await p.waitForTimeout(200);
 const rej=await p.evaluate(()=>({sites:flatSites().length,pane:!!document.getElementById('proposal')}));
 ok(rej.sites===before.sites&&!rej.pane,'Reject changes nothing and clears the pane');
 await p.fill('#chatin','add a site again'); await p.click('#chatform button'); await p.waitForTimeout(500);
 await p.click('[data-act=chatapply]'); await p.waitForTimeout(300);
 const app=await p.evaluate(()=>({sites:flatSites().map(f=>f.n.name),groups:S.plan.groups.map(g=>g.name),pane:!!document.getElementById('proposal')}));
 ok(app.sites.includes('Zed Depot')&&app.groups.includes('Night Shift')&&!app.pane,'Apply makes the changes and clears the pane');
 await p.evaluate(()=>undo()); ok(await p.evaluate(()=>!flatSites().some(f=>f.n.name==='Zed Depot')),'Undo edit reverses an applied proposal');
 ok(errs.length===0,'no page errors '+errs.join(' | '));
 await b.close(); console.log(fails?fails+' FAILED':'ALL PASSED'); process.exit(fails?1:0);
})();
