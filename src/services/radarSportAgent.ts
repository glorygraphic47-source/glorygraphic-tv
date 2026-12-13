import type { CollectedMatch } from '../types/tv';
import { sameFixture, reconcileFixtures } from './fixtureIdentity';
export interface ScoreChangeEvent {match:CollectedMatch;previousScore:string;newScore:string;}
export interface RadarSportResult {liveMatches:CollectedMatch[];newMatches:CollectedMatch[];scoreChanges:ScoreChangeEvent[];fctv33Count:number;criftyCount:number;changedIds:string[];checkedAt:number;stale:boolean;}
export async function runRadarSportAgent(previous:CollectedMatch[],signal?:AbortSignal):Promise<RadarSportResult> {
 const ctl=new AbortController();const abort=()=>ctl.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,12_000);
 try {
  const res=await fetch('/api/radar-sport',{signal:ctl.signal});if(!res.ok)throw new Error(`Radar HTTP ${res.status}`);
  const d=await res.json();if(!Array.isArray(d.liveMatches))throw new Error('Radar invalide');
  const liveMatches=reconcileFixtures(d.liveMatches),newMatches:CollectedMatch[]=[],scoreChanges:ScoreChangeEvent[]=[],changedIds:string[]=[];
  for(const m of liveMatches){const old=previous.find(p=>sameFixture(p,m));if(!old){newMatches.push(m);changedIds.push(m.id);}else if(!d.stale && old.homeScore!=='' && old.awayScore!=='' && m.homeScore!=='' && m.awayScore!=='' && (old.homeScore!==m.homeScore||old.awayScore!==m.awayScore)){scoreChanges.push({match:m,previousScore:`${old.homeScore} - ${old.awayScore}`,newScore:`${m.homeScore} - ${m.awayScore}`});changedIds.push(m.id);}}
  return {liveMatches,newMatches,scoreChanges,changedIds,checkedAt:d.checkedAt,stale:!!d.stale,fctv33Count:0,criftyCount:0};
 }catch(err){if(signal?.aborted)throw err;return {liveMatches:previous.map(m=>({...m,stale:true})),newMatches:[],scoreChanges:[],changedIds:[],checkedAt:0,stale:true,fctv33Count:0,criftyCount:0};}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
