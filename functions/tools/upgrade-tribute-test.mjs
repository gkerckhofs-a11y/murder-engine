import {initializeApp} from 'firebase-admin/app';
import {getDataConnect} from 'firebase-admin/data-connect';
import {isDeepStrictEqual} from 'node:util';
import {__playerOps,getPlayerPortal} from '../src/player.mjs';
import {checkTribute} from './check-tribute.mjs';
import {SESSION_LOCK} from '../src/vote-storage.mjs';

const projectId='murder-engine-ludificateur';
if(process.env.FIREBASE_PROJECT_ID!==projectId)throw Error('Wrong project');
initializeApp({projectId});
const db=getDataConnect({location:'europe-west1',serviceId:'murder-engine'});
const name='Le 9ème Tribut — session test';
const oldId='17e58de8-d9ec-5a58-89f1-8028fa8a29ee';
const newId='c874ae62-3411-54d3-b85e-5e9adaf1a0a0';
const check=(condition,label)=>{if(!condition)throw Error(label);};
const read=async(q,variables)=>{
 const r=await db.executeGraphqlRead(q,{variables});
 check(!r.errors?.length,'Read failed');
 return r.data??r;
};
const snapshot=async()=>{
 const data=await read(`query TributeTest($name:String!,$newId:UUID!){
  scenarioVersion(id:$newId){id versionLabel skinId scenario{id}}
  gameSessions(where:{name:{eq:$name},rehearsalOfId:{isNull:true}}){
   id name status runtimeInitializedAt scenarioVersion{id scenario{id}}
   sessionParticipants_on_gameSession(orderBy:{createdAt:ASC}){
    id displayName characterExternalId active playerAccessEnabled playerAccessToken characterSnapshotJson
   }
  }
 }`,{name,newId});
 check(data.gameSessions.length===1,'Ambiguous session');
 const s=data.gameSessions[0],v=data.scenarioVersion;
 check(s.status==='PAUSED'&&s.runtimeInitializedAt&&[oldId,newId].includes(s.scenarioVersion.id),'Unexpected session state');
 check(v?.versionLabel==='0.8.0'&&v.skinId==='FUTURISTIC'&&v.scenario.id===s.scenarioVersion.scenario.id,'Unexpected master');
 const ps=s.sessionParticipants_on_gameSession;
 check(ps.length===8&&ps.every(p=>p.active&&p.playerAccessEnabled&&p.playerAccessToken),'Check player links');
 const runtime=await read(__playerOps.PLAYER_RUNTIME_QUERY,{sessionId:s.id,pageOffset:0,pageLimit:200});
 return {s,v,ps,runtime};
};
const before=await snapshot();
const {s,v,ps,runtime}=before;
console.log('PASS paused test, eight active players',runtime.sessionVotes.length,'votes',runtime.sessionBallots.length,'ballots');
const source=await read(__playerOps.PLAYER_SOURCE_QUERY,{versionId:newId,pageOffset:0,pageLimit:200});
check(source.abilities.length===8&&source.abilityAssignments.length===8&&source.documentAnalysisDefinitions.length===12,'Incomplete abilities');
await checkTribute({...s,scenarioVersion:v},source,runtime);
if(s.scenarioVersion.id===oldId){
 const result=await db.executeGraphql(`mutation UpgradeTributeTest($sessionId:UUID!,$name:String!,$oldId:UUID!,$newId:UUID!) @transaction {
   ${SESSION_LOCK}
   guard:query @check(expr:"response.guard.gameSession.status == 'PAUSED' && response.guard.gameSession.name == vars.name && response.guard.gameSession.scenarioVersionId == vars.oldId",message:"SESSION_CHANGED") @redact {
    gameSession(id:$sessionId){status name scenarioVersionId}
   }
   switched:gameSession_update(id:$sessionId,data:{scenarioVersionId:$newId})
 }`,{variables:{sessionId:s.id,name,oldId,newId}});
 check(!result.errors?.length,'Switch failed');
}
const after=await snapshot();
check(after.s.id===s.id&&after.s.scenarioVersion.id===newId,'Version mismatch');
check(isDeepStrictEqual(after.ps,ps)&&isDeepStrictEqual(after.runtime,runtime),'Runtime changed');
console.log('PASS 0.8.0, unchanged links, inventories, resources, searches and votes');
for(const p of ps){
 const portal=await getPlayerPortal(p.playerAccessToken,{trackOpen:false});
 check(portal.session.id===s.id&&portal.session.status==='PAUSED'&&portal.abilities[0]?.externalId===p.characterExternalId.replace('PJ_','T9_'),'Portal mismatch');
 check(portal.character.portrait,'Missing portrait');
}
console.log('PASS 8 live database portal reads');
