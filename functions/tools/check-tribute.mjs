import assert from 'node:assert/strict';
import {getPlayerPortal,executePlayerInteraction,executePlayerLocationAction,examinePlayerDocument} from '../src/player.mjs';

// The executor records proposed mutations in memory only.
export async function checkTribute(session,source,runtime){
 const ps=session.sessionParticipants_on_gameSession;
 assert.equal(ps.length,8);
 assert.equal(source.documentAnalysisDefinitions.length,12);
 const gameSession={...session,status:'LIVE'};
 for(const participant of ps){
  const actor=participant.characterExternalId, id=actor.replace('PJ_','T9_');
  const rt=structuredClone(runtime);
  rt.sessionInteractionUses??=[];
  rt.sessionClueDiscoveries??=[];
  const reader=async(q,v)=>v.token?{sessionParticipants:[{...participant,gameSession}]}:v.versionId?source:rt;
  const calls=[];
  const executor=async(q,v)=>{calls.push({q,v});return {}};
  const opts={reader,executor,trackOpen:false}, token=participant.playerAccessToken;
  const portal=await getPlayerPortal(token,opts);
  assert.equal(portal.abilities.length,1);
  assert.equal(portal.abilities[0].externalId,id);
  const input={interactionExternalId:id,confirmed:true,targets:ps.map(p=>p.characterExternalId).filter(x=>x!==actor).slice(0,id==='T9_ASH'?2:id==='T9_AXEL'?0:1)};
  const act=(data=input)=>executePlayerInteraction(token,data,opts);
  gameSession.status='PAUSED';
  await assert.rejects(act(),/NOT_LIVE/);
  gameSession.status='LIVE';
  await assert.rejects(act({...input,interactionExternalId:id==='T9_ASH'?'T9_AXEL':'T9_ASH'}),/UNAVAILABLE/);
  if(['T9_VOLT','T9_NOX','T9_ELI'].includes(id)){
   const notes=source.documentAnalysisDefinitions.filter(d=>d.abilityExternalId===id);
   assert.equal(notes.length,4);
   for(const d of notes){
    const clue=source.clues.find(c=>c.documentExternalId===d.targetExternalId);
    rt.sessionClueDiscoveries=rt.sessionClueDiscoveries.filter(c=>c.clueExternalId!==clue.externalId);
    const examine=()=>examinePlayerDocument(token,{targetType:'CLUE',targetExternalId:clue.externalId},opts);
    await assert.rejects(examine(),/NOT_IN_INVENTORY/);
    rt.sessionClueDiscoveries.push({characterExternalId:actor,clueExternalId:clue.externalId});
    const result=await examine();
    assert.equal(result.results.length,1);
    assert.equal(result.results[0].factExternalId,d.factExternalId);
    assert(!calls.at(-1).q.includes('sessionResource_update'));
    rt.sessionKnowledges.push({characterExternalId:actor,factExternalId:d.factExternalId});
    assert.equal((await examine()).newFactCount,0);
   }
  }else if(id==='T9_DARIUS'){
   const search=(loc='L03')=>executePlayerLocationAction(token,{locationExternalId:loc,interactionExternalId:'SYSTEM_LOCATION_SEARCH',talent:id},opts);
   rt.sessionInteractionUses=[];
   await assert.rejects(search(),/UNAVAILABLE/);
   rt.sessionInteractionUses.push({actorCharacterExternalId:actor,interactionExternalId:'SYSTEM_LOCATION_SEARCH',createdAt:new Date().toISOString(),targetExternalId:'L01'});
   await assert.rejects(search('L02'),/OWNED/);
   await search();
   assert(calls[0].q.includes('dec:1'));assert.equal(calls[0].v.rapidUse.interactionExternalId,id);
   rt.sessionInteractionUses.push(calls[0].v.rapidUse);
   await assert.rejects(search(),/TALENT_USED/);
  }else{
   await assert.rejects(act({...input,confirmed:false}),/INVALID_TARGETS/);
   if(input.targets.length)await assert.rejects(act({...input,targets:input.targets.map(()=>actor)}),/INVALID_TARGETS/);
   if(id==='T9_ASH')await assert.rejects(act({...input,targets:Array(2).fill(input.targets[0])}),/INVALID_TARGETS/);
   const res=await act();
   const {q,v}=calls[0];
   assert(q.includes('onceGuard')&&q.includes('@transaction'));
   assert.equal(q.split('sessionResource_update').length-1,id==='T9_AXEL'?0:input.targets.length+1);
   if(id==='T9_AXEL'){
    assert(!res.body.includes('S-08'));
    rt.sessionObjects.push({objectExternalId:'BADGE_S08',inPlay:true,holderType:'CHARACTER',holderExternalId:actor});
    assert((await act()).body.includes('S-08'));
   }else assert(q.includes(id==='T9_ASH'?'inc:15':'inc:20'));
   rt.sessionInteractionUses.push(v.use);
   await assert.rejects(act(),/TALENT_USED/);
   assert((await getPlayerPortal(token,opts)).abilities[0].used);
  }
  console.log('PASS',id);
 }
}
