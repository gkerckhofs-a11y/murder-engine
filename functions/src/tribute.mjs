import {SESSION_LOCK} from './vote-storage.mjs';

const limits = {T9_CASSIUS:1,T9_ASH:2,T9_FINN:1,T9_AXEL:0,T9_DARIUS:0};
export function talentUsed(runtime,actor,id){
  return (runtime.sessionInteractionUses??[]).some(u=>u.actorCharacterExternalId===actor&&u.interactionExternalId===id);
}
export function requireTalent(loaded,id){
  const {source,runtime,participant:{characterExternalId:actor}}=loaded;
  if(!Object.hasOwn(limits,id)||actor!=='PJ_'+id.slice(3)||
    !source.abilities?.some(a=>a.externalId===id&&a.active!==false)||
    !source.abilityAssignments?.some(a=>a.ownerType==='CHARACTER'&&a.ownerExternalId===actor&&a.abilityExternalId===id&&a.active!==false))
    throw Error('TALENT_UNAVAILABLE');
  if(talentUsed(runtime,actor,id))throw Error('TALENT_USED');
}
export const onceGuard=`onceGuard:query @check(expr:"response.onceGuard.sessionInteractionUses.size() == 0",message:"TALENT_USED") @redact {
  sessionInteractionUses(where:{gameSessionId:{eq:$sessionId},actorCharacterExternalId:{eq:$actor},interactionExternalId:{eq:$talent}},limit:1){id}
}`;

export async function activateTalent(loaded,input,executor,now){
  const {session,participant,runtime,source}=loaded;
  const actor=participant.characterExternalId, talent=input.interactionExternalId;
  requireTalent(loaded,talent);
  const targets=input.targets;
  if(talent==='T9_DARIUS'||input.confirmed!==true||!Array.isArray(targets)||targets.length!==limits[talent]||
    new Set([actor,...targets]).size!==targets.length+1)throw Error('TALENT_INVALID_TARGETS');
  const at=new Date(now).toISOString(), sessionId=session.id;
  const amount=talent==='T9_AXEL'?0:talent==='T9_ASH'?15:20;
  const title=source.abilities.find(a=>a.externalId===talent).name;
  const badge=runtime.sessionObjects?.some(o=>o.objectExternalId==='BADGE_S08'&&o.inPlay&&o.holderType==='CHARACTER'&&o.holderExternalId===actor);
  const body=amount?`Je reçois ${amount} CR grâce au talent « ${title} ».`:
    'Je lis dans le registre que S9, du district 9, est arrivé à 17 h 30 par l’entrée de service. Octavia a payé le trajet.'+
    (badge?' Avec le badge S-08, je peux passer par les couloirs du personnel. Je ne peux pas commander un bracelet.':'');
  const vars={sessionId,actor,talent,token:participant.playerAccessToken,participantId:participant.id,
    use:{gameSessionId:sessionId,interactionExternalId:talent,actorCharacterExternalId:actor,targetType:targets.length?'CHARACTER':'NONE',
      targetExternalId:targets[0]??null,resolution:'AUTO',success:true,abilityLevel:1,costValue:0,createdAt:at}};
  const args=['$sessionId:UUID!','$actor:String!','$talent:String!','$token:String!','$participantId:UUID!','$use:SessionInteractionUse_Data!'];
  let guards=`${SESSION_LOCK}
    live:query @check(expr:"response.live.gameSession.status == 'LIVE'",message:"PLAYER_ACTIONS_NOT_LIVE") @redact {gameSession(id:$sessionId){status}}
    access:query @check(expr:"response.access.sessionParticipant.gameSessionId == vars.sessionId && response.access.sessionParticipant.active == true && response.access.sessionParticipant.playerAccessEnabled == true && response.access.sessionParticipant.playerAccessToken == vars.token && response.access.sessionParticipant.characterExternalId == vars.actor",message:"SEARCH_ACCESS_CHANGED") @redact {sessionParticipant(id:$participantId){gameSessionId active playerAccessEnabled playerAccessToken characterExternalId}}
    ${onceGuard}\n`;
  if(!amount&&badge)guards+=`badge:query @check(expr:"response.badge.sessionObject.inPlay == true && response.badge.sessionObject.holderType == 'CHARACTER' && response.badge.sessionObject.holderExternalId == vars.actor",message:"BADGE_MOVED") @redact {sessionObject(key:{gameSessionId:$sessionId,objectExternalId:"BADGE_S08"}){inPlay holderType holderExternalId}}\n`;
  let writes='sessionInteractionUse_insert(data:$use)\n';
  if(amount){args.push('$at:Timestamp!');vars.at=at;}
  for(const [i,who] of [actor,...targets].entries()){
    if(!session.sessionParticipants_on_gameSession.some(p=>p.active!==false&&p.characterExternalId===who)||
      !source.characters.some(c=>c.externalId===who&&c.playable!==false))throw Error('TALENT_INVALID_TARGETS');
    if(amount){
      args.push(`$who${i}:String!`);vars['who'+i]=who;
      guards+=`member${i}:query @check(expr:"response.member${i}.sessionParticipants.size() == 1 && response.member${i}.sessionResource != null",message:"TALENT_INVALID_TARGETS") @redact {sessionParticipants(where:{gameSessionId:{eq:$sessionId},active:{eq:true},characterExternalId:{eq:$who${i}}}){id} sessionResource(key:{gameSessionId:$sessionId,characterExternalId:$who${i},resourceExternalId:"RES_CASH"}){currentValue}}\n`;
      writes+=`credit${i}:sessionResource_update(key:{gameSessionId:$sessionId,characterExternalId:$who${i},resourceExternalId:"RES_CASH"},data:{currentValue_update:{inc:${amount}},updatedAt:$at})\n`;
    }
    args.push(`$note${i}:SessionPlayerNotification_Data!`,`$log${i}:SessionActionLog_Data!`);
    vars['note'+i]={gameSessionId:sessionId,characterExternalId:who,kind:'INTERACTION',title,body,priority:'NORMAL',refExternalId:talent,createdAt:at};
    vars['log'+i]={gameSessionId:sessionId,characterExternalId:who,actionType:'INTERACTION_EXECUTE',refExternalId:talent,afterValue:'SUCCESS',deltaValue:amount,note:title,createdAt:at};
    writes+=`note${i}:sessionPlayerNotification_insert(data:$note${i}) log${i}:sessionActionLog_insert(data:$log${i})\n`;
  }
  await executor(`mutation TributeTalent(${args.join(',')}) @transaction {${guards}${writes}}`,vars);
  return {success:true,body};
}
