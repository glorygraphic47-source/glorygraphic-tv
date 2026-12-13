import type { CollectedMatch, PortalSource } from '../types/tv';
export const STREAM_PORTALS: PortalSource[] = [
  {id:'huhu',name:'Huhu.to',url:'https://huhu.to/#/channels',description:'Portail principal intégré en direct dans la Zone Foot & TV Sport',searchUrl:()=> 'https://huhu.to/#/channels'},
  {id:'kool',name:'Kool.to',url:'https://kool.to/#/channels',description:'Miroir IPTV multi-pays connecté automatiquement en secours',searchUrl:()=> 'https://kool.to/#/channels'},
  {id:'oha',name:'Oha.to',url:'https://oha.to/#/channels',description:'Catalogue IPTV relié en failover sur la Zone Foot 2 000+',searchUrl:()=> 'https://oha.to/#/channels'},
  {id:'vavoo',name:'Vavoo.to',url:'https://www2.vavoo.to/',description:'Bouquet chaînes sport & football européen relié en secours',searchUrl:()=> 'https://www2.vavoo.to/'},
  {id:'famelack',name:'Famelack TV',url:'https://famelack.com/tv',description:'Catalogue mondial TV par pays & chaînes sport HLS/YouTube',searchUrl:()=> 'https://famelack.com/tv'},
  {id:'fctv33',name:'FCTV33',url:'https://www.fctv33go.monster/fr',description:'Portail externe de programmes et directs football',searchUrl:()=> 'https://www.fctv33go.monster/fr'},
  {id:'ruru',name:'Ruru.to',url:'https://ruru.to',description:'Site partenaire externe football & directs sportifs',searchUrl:()=> 'https://ruru.to'},
  {id:'iptvorg',name:'iptv-org Sports',url:'https://iptv-org.github.io/',description:'Index mondial de chaînes publiques & sportives classées par langue',searchUrl:()=> 'https://iptv-org.github.io/'},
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
