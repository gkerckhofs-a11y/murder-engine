import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';

// Fixtures locales. Aucune requête vers Firebase ou une session réelle.
const server=await createServer({root:new URL('../',import.meta.url).pathname,server:{host:'127.0.0.1',port:0}});
await server.listen();
const origin='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const names=['Ash','Axel','Cassius','Darius','Eli','Finn','Nox','Volt'];
const characters=names.map(name=>({name,externalId:name,active:true,playable:true}));
const session={id:'simulation',name:'Session fictive',status:'READY',language:'FR',characters,
  scenarioVersion:{id:'demo',scenario:{title:'Test'},versionLabel:'test'},
  participants:names.map(name=>({id:'id-'+name,displayName:name,characterExternalId:name,active:true})),
  counts:{participants:8,assigned:8,playableCharacters:8,unassignedParticipants:0,unassignedCharacters:0}};
const action={name:'Fouiller',targetType:'LOCATION',externalId:'search',resolution:'AUTO'};
const interactions={sourceReady:true,actors:[{characterExternalId:'Ash',characterName:'Ash',interactions:[action]}],
  objects:[],uses:[],discoveries:[],locations:[{externalId:'L',name:'Poste'}],
  clues:[['A',['Axel']],['B',[]],['C',['Ash']]].map(([id,discoveredBy])=>({
    externalId:id,playerName:id,locationExternalId:'L',discoveredBy}))};
const vote=(id,title,round=1)=>({externalId:id,title,round,question:'Votre choix ?',secret:true,options:[{label:'Choix test',externalId:'option'}]});
const portal={session,participant:session.participants[0],character:characters[0],votes:[vote('a','Accusation')],objectives:[],relationships:[],knowledge:[],clues:[],objects:[],resources:[],notifications:[],abilities:[],interactions:[]};
let frozen=7, freezeCalls=0,live=null;
const page=await browser.newPage({viewport:{width:390,height:850}});
page.setDefaultTimeout(5000);
const errors=[];
page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
await page.addInitScript(()=>{
  window.firebase={apps:[{}],auth:()=>({currentUser:{email:'test@example.invalid',emailVerified:true,getIdToken:async()=>'fake'}})};
  localStorage.setItem('murderIntroSeen:simulation:Ash','1');
});
await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==origin)return route.abort();
  if(u.pathname.startsWith('/__/firebase/'))return route.fulfill({contentType:'application/javascript',body:''});
  if(!u.pathname.startsWith('/api/'))return route.continue();
  const reply=data=>route.fulfill({json:{ok:true,...data}});
  switch(u.pathname.slice(5)){
    case 'organizer/identity':return reply({admin:true,email:'test@example.invalid'});
    case 'library/scenarios':return reply({scenarios:[]});
    case 'sessions/list':return reply({sessions:[session]});
    case 'sessions/detail':return reply({session});
    case 'sessions/runtime':return reply({runtime:{sourceReady:true,initialized:Boolean(live),counts:{characters:8},characters:[]}});
    case 'sessions/live':return reply({live});
    case 'sessions/incarnations':return reply({incarnations:characters.map((character,i)=>({
      participantId:session.participants[i].id,resolved:{character},frozen:i<frozen}))});
    case 'sessions/incarnations/freeze':freezeCalls++;frozen=8;return reply({});
    case 'sessions/setup':return reply({setup:{preparation:{allAssigned:true,progress:100,
      steps:['VERSION','GROUP','PROFILES','CASTING','READY','RUNTIME'].map(id=>({id,label:id,ready:id!=='RUNTIME'||!!live}))},
      proposal:{assignments:[],warnings:[]}}});
    case 'sessions/interactions':return reply({interactions});
    case 'sessions/interactions/execute':return reply({result:{success:true,targetType:'LOCATION',targetExternalId:'L'}});
    case 'player/portal':return reply({portal});
    case 'player/vote':portal.votes=[];return reply({result:{accepted:true}});
    case 'organizer/access':return reply({access:{sessionId:session.id,workingSessionId:session.id,organizerEmail:'test@example.invalid',enabled:true,selfServiceEnabled:false,mode:'PREPARATION'}});
    default:return reply({});
  }
});
const button=name=>page.getByRole('button',{name,exact:typeof name==='string'});
async function open(){
  await page.goto(origin);
  await button('Sessions').click();
  await button('Ouvrir').click();
}
try{
  await open();
  await page.getByText('7/8 fiches figées.').waitFor();
  assert.equal(await button('Initialiser le runtime').isDisabled(),true);
  assert.notEqual(await page.locator('.setupScore strong').innerText(),'100%');
  page.once('dialog',d=>d.accept());
  await button('Figer les fiches').click();
  await page.getByText('8/8 fiches figées.').waitFor();
  assert.equal(freezeCalls,1);
  assert.equal(await button('Initialiser le runtime').isEnabled(),true);
  assert.equal(await page.locator('.setupScore strong').innerText(),'85%');
  console.log('PASS préparation');
  session.runtimeInitializedAt=new Date().toISOString();
  session.status='LIVE';
  live={sourceReady:true,session:{status:'LIVE',elapsedSeconds:1},alerts:{},events:[],characters:[],logs:[],stateDefinitions:[]};
  await open();
  await button(/^Actions, fouilles/).click();
  await page.getByText(/1 sur 3 encore inédits/).waitFor();
  await page.getByRole('combobox',{name:'Cible'}).selectOption('L');
  await button('Résoudre l’action').click();
  const select=page.getByLabel('Indice à remettre');
  await select.waitFor();
  assert.deepEqual(await select.locator('option').allTextContents(),['Inédit · 0 joueur · B · L','1 joueur · A · L']);
  assert.equal(await select.inputValue(),'B');
  await select.selectOption('A');
  assert.equal(await select.inputValue(),'A');
  console.log('PASS indices');
  await page.clock.install();
  await page.goto(origin+'/?player=fake&tab=play');
  await page.getByRole('radio').check();
  assert.equal(await page.locator('.playSkillsDetails').count(),0);
  assert.equal(await page.getByText('Agir sur quelqu’un').count(),0);
  // A new ballot arrives before the eight-second receipt timeout.
  await page.clock.fastForward(17000);
  await button('Voter').click();
  await page.getByText(/Accusation · Tour 1 · Vote enregistré/).waitFor();
  portal.votes=[vote('b','Archives')];
  portal.abilities=[{externalId:'skill',name:'Analyse',level:1}];
  portal.interactions=[{...action,targetType:'CHARACTER',externalId:'discuss',name:'Discuter',targets:[]}];
  await page.clock.fastForward(4000);
  await page.getByText('Archives',{exact:true}).waitFor();
  assert.equal(await page.getByText(/Vote enregistré/).count(),0);
  assert.equal(await page.getByRole('radio').isChecked(),false);
  assert.equal(await page.locator('.playSkillsDetails').count(),1);
  assert.equal(await page.getByText('Agir sur quelqu’un').count(),1);
  await page.getByRole('radio').check();
  portal.votes=[vote('b','Archives',2)];
  await page.clock.fastForward(21000);
  await page.getByText(/Tour 2/).waitFor();
  assert.equal(await page.getByRole('radio').isChecked(),false);
  assert.deepEqual(errors,[]);
  console.log('PASS votes et rubriques mobiles');

  const portrait={externalId:'face',source:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/%3E'};
  const badge={externalId:'badge',source:portrait.source.replace('12','14')};
  Object.assign(portal,{
    otherCharacters:[{portrait}],inventory:[
      {objectExternalId:'plain',name:'Clé',visualCode:'KEY'},
      {objectExternalId:'leak',name:'Montre',visualMedia:{...portrait,externalId:'copy'}},
      {objectExternalId:'badge',name:'Badge',visualMedia:badge}
    ],
    discoveries:[{clueExternalId:'report',clue:{playerName:'Constat',inBag:true,
      visualMedia:portrait,immersiveDocument:{title:'Constat',media:[portrait],textContent:'Rapport'}}}]
  });
  await page.clock.fastForward(21000);
  await button(/^🎒/).click();
  const item=id=>page.locator('[data-read-id="bag:'+id+'"]');
  await item('object:badge').waitFor();
  for(const id of ['object:plain','object:leak','clue:report']){
    assert.equal(await item(id).count(),1);
    assert.equal(await item(id).locator('img').count(),0);
  }
  assert.equal(await item('object:badge').locator('.objectVisualThumb img').getAttribute('src'),badge.source);
  await item('clue:report').getByRole('button',{name:/Examiner/}).click();
  assert.equal(await page.getByRole('dialog').locator('img').getAttribute('src'),portrait.source);
  await button('Fermer le document').click();
  assert.deepEqual(errors,[]);
  console.log('PASS objets sans image, badge et portrait en pièce jointe');
}finally{
  await browser.close();
  await server.close();
}
