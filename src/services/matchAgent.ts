import type { CollectedMatch, PortalSource } from '../types/tv';
export const STREAM_PORTALS: PortalSource[] = [
  {id:'famelack',name:'Famelack TV',url:'https://famelack.com/tv',description:'Catalogue de chaînes — portail général',searchUrl:()=> 'https://famelack.com/tv'},
  {id:'huhu',name:'Huhu.to',url:'https://huhu.to/#/channels',description:'Catalogue de chaînes — portail général',searchUrl:()=> 'https://huhu.to/#/channels'},
  {id:'fctv33',name:'FCTV33',url:'https://www.fctv33go.monster/fr',description:'Portail externe de programmes sportifs',searchUrl:()=> 'https://www.fctv33go.monster/fr'},
];
export interface AgentCollectionResult {
 liveMatches: CollectedMatch[]; upcomingMatches: CollectedMatch[]; recentMatches: CollectedMatch[];
 collectedAt:number; onlineFeedsCount:number; stale?:boolean; failedFeeds?:string[];
}
export async function runMatchCollectorAgent(signal?:AbortSignal):Promise<AgentCollectionResult> {
 const ctl=new AbortController(); const abort=()=>ctl.abort(); signal?.addEventListener('abort',abort,{once:true});
 if(signal?.aborted)ctl.abort(); const timer=setTimeout(abort,12_000);
 try {
  const [res, registry] = await Promise.all([fetch('/api/matches',{signal:ctl.signal}), fetch('/match-broadcasts.json',{signal:ctl.signal,cache:'no-cache'}).then(async r => r.ok ? await r.json() : []).catch(() => [])]);
  if(!res.ok)throw new Error(`Collecteur HTTP ${res.status}`);
  const d=await res.json();
  if(!Array.isArray(d.liveMatches)||!Array.isArray(d.upcomingMatches)||!Array.isArray(d.recentMatches)||!Number.isFinite(d.collectedAt))throw new Error('Programme invalide');
  // Registre explicite publié par l'éditeur ou alimenté par un connecteur événementiel.
  const bindings = Array.isArray(registry) ? registry : [];
  for (const list of [d.liveMatches,d.upcomingMatches,d.recentMatches]) for (const m of list) m.broadcasts = [...(Array.isArray(m.broadcasts) ? m.broadcasts : []), ...bindings.filter((b: any) => b && b.eventId === m.id)];
  return d;
 } finally {clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
