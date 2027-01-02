const POS=['beats','surge','growth','strong','record','upgrade','rally','gain','hawkish','raises'];
const NEG=['misses','plunge','weak','downgrade','fall','loss','dovish','cuts','crisis','sanction'];
export interface Headline { title:string; currency?:string; symbol?:string; timeMs:number; }
export function scoreHeadline(title:string) { const t=title.toLowerCase(); let s=0; for(const w of POS) if(t.includes(w)) s++; for(const w of NEG) if(t.includes(w)) s--; return s; }
export function newsSentiment(headlines:Headline[], symbol:string, nowMs:number, maxAgeHours=12) {
  const clean=symbol.replace(/[^A-Z]/gi,'').toUpperCase();
  const relevant=headlines.filter(h=> nowMs-h.timeMs<=maxAgeHours*3600000 && h.timeMs<=nowMs && (!h.currency&&!h.symbol || (h.currency&&clean.includes(h.currency.toUpperCase())) || (h.symbol&&h.symbol.replace(/[^A-Z]/gi,'').toUpperCase()===clean)));
  const score=relevant.reduce((s,h)=>s+scoreHeadline(h.title),0);
  const label = relevant.length===0 ? 'NO NEWS' : score>=2?'BULLISH':score<=-2?'BEARISH':'MIXED';
  return { score, label, count:relevant.length, headlines:relevant, reason: relevant.length===0?'No fresh relevant headlines. Do not invent sentiment.':`Sentiment ${label} from ${relevant.length} fresh headlines.` };
}
export function sentimentConflicts(direction:'BUY'|'SELL', label:string) { return (direction==='BUY'&&label==='BEARISH')||(direction==='SELL'&&label==='BULLISH'); }
