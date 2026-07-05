/* ============================================================================
 *  ThreeTwos — the shared, pure rules engine for the game "Three Twos".
 *  ---------------------------------------------------------------------------
 *  Three Twos is a shedding card game for 3–4 players, derived from Big Two
 *  (author: Eric Hautemont). This file is the one place its *rules* live, so
 *  the single-player (vs-AI) prototype and the networked (P2P) version run the
 *  EXACT same engine. It graduated out of three-twos/index.html the moment a
 *  second page (three-twos/online.html) needed it.
 *
 *  It is a *classic* script on purpose (window.ThreeTwos, no ES module) so a
 *  page still works opened straight off disk via file://.
 *
 *  WHAT IT OWNS  (pure logic + pure render helpers — NO DOM, NO transport)
 *    - The deck (buildDeck), card comparison values, and combo classification
 *      (classify) — singles, pairs, trips, the five-card ladder (straight <
 *      flush < full house < straight flush), trump X-of-a-kinds, the circular-
 *      straight 2/11½ specials, and the Wild.
 *    - Legality: beats(candidate, current) and legalPlays(hand, current).
 *    - A reasonable, non-optimal AI: aiChoose(hand, current).
 *    - Scoring: scoreHand(hand).
 *    - Display constants + a pure card-face HTML helper (cardFaceHTML) and the
 *      .card CSS as a string (CARD_CSS) so both pages render cards identically.
 *
 *  WHAT THE HOST OWNS
 *    - All game *flow* (who deals, turn order, tricks, rounds, the between-round
 *      card exchange, end-of-game), all rendering/DOM, and — in the networked
 *      version — the transport and authority. The engine never reaches out for
 *      globals and never mutates anything it isn't handed.
 *
 *  Card shape (plain JSON, wire-safe):
 *    number: { id, rank:3..10, color:0|1|2, wild:false, special:false }
 *    2/11½ : { id, rank:11,    color:0|1|2, wild:false, special:true  }
 *    wild  : { id, rank:null,  color:null,  wild:true,  special:false }
 *  color: 0 Green(Leaf) < 1 Blue(Water) < 2 Red(Fire).  rank low→high: 3..10, then 2/11½.
 * ==========================================================================*/
(function(){
  "use strict";

  const COLOR_CLASS   = ['c-g','c-b','c-r'];
  const COLOR_NAME    = ['Green','Blue','Red'];
  const GLYPH         = ['🍃','💧','🔥'];          // leaf / water / fire
  const SPECIAL_LABEL = ['LEAF','WATER','FIRE'];

  // comparison value of a concrete card: rank dominates, color breaks ties
  const cv = (rank,color)=> rank*3 + color;        // 9 (G3) .. 35 (R 2/11½)

  let _id = 0;
  function buildDeck(numPlayers){
    const deck = [];
    for(let rank=3; rank<=10; rank++)
      for(let color=0; color<3; color++)
        for(let copy=0; copy<2; copy++)
          deck.push({ id:_id++, rank, color, wild:false, special:false });
    for(let color=0; color<3; color++)                       // three 2/11½ specials
      deck.push({ id:_id++, rank:11, color, wild:false, special:true });
    deck.push({ id:_id++, rank:null, color:null, wild:true, special:false });   // wild
    if(numPlayers===3){                                      // 3p: drop the Green special
      const i = deck.findIndex(c=>c.special && c.color===0);
      deck.splice(i,1);
    }
    return deck;
  }

  // straight runs (cyclic; the 2/11½ wraps from 10 down to low cards)
  const RUNS = [
    [3,4,5,6,7],[4,5,6,7,8],[5,6,7,8,9],[6,7,8,9,10],
    [7,8,9,10,11],[8,9,10,11,3],[9,10,11,3,4],[10,11,3,4,5],[11,3,4,5,6]
  ];
  function straightInfo(cards){                  // cards carry .rank and .cval
    const rset = new Set(cards.map(c=>c.rank));
    if(rset.size !== 5) return null;
    if(!RUNS.some(run=> run.every(r=>rset.has(r)))) return null;
    // Ranked by the rulebook: the highest card in the run (rank, then colour) — which is
    // the 2/11 whenever the straight contains one. cval encodes rank*3 + colour.
    return { hiCval: Math.max(...cards.map(c=>c.cval)) };
  }
  function fullHouseInfo(cards){
    const by = {};
    cards.forEach(c=>{ (by[c.rank]=by[c.rank]||[]).push(c); });
    const ranks = Object.keys(by);
    if(ranks.length !== 2) return null;
    let trip=null, pair=null;
    for(const r of ranks){
      if(by[r].length===3) trip=by[r];
      else if(by[r].length===2) pair=by[r];
    }
    if(!trip||!pair) return null;
    return { tripMaxCval:Math.max(...trip.map(c=>c.cval)), pairMaxCval:Math.max(...pair.map(c=>c.cval)) };
  }

  // classify a CONCRETE set (every card already has .rank/.color/.cval)
  function classifyConcrete(cards){
    const n = cards.length;
    const maxCval = Math.max(...cards.map(c=>c.cval));
    const sameRank = cards.every(c=>c.rank===cards[0].rank);
    // For same-rank combos (pair / trip / trump) the colours break ties level by
    // level: compare the highest-coloured card first, then the next, and so on.
    // So the key is every card's value, sorted high→low — not just the top one.
    const cvalsDesc = cards.map(c=>c.cval).sort((a,b)=>b-a);
    if(n===1) return { cat:'single', count:1, cmpKey:[cards[0].cval] };
    if(n===2) return sameRank ? { cat:'pair', count:2, cmpKey:cvalsDesc } : null;
    if(n===3) return sameRank ? { cat:'trip', count:3, cmpKey:cvalsDesc } : null;
    if(n===4||n===6||n===7) return sameRank ? { cat:'trump', count:n, trumpKey:[n, ...cvalsDesc] } : null;
    if(n===5){
      if(sameRank) return { cat:'trump', count:5, trumpKey:[5, ...cvalsDesc] };
      const flush = cards.every(c=>c.color===cards[0].color);
      const st = straightInfo(cards);
      const fh = fullHouseInfo(cards);
      const five = (typeOrder,key)=>({ cat:'five', count:5, typeOrder, cmpKey:[typeOrder, ...key] });
      if(flush && st) return five(3,[st.hiCval]);                  // straight flush — by highest card
      if(fh)          return five(2,[fh.tripMaxCval, fh.pairMaxCval]); // full house — trip (rank,colour) then pair breaks ties
      if(flush)       return five(1,[cards[0].color, maxCval]);     // flush
      if(st)          return five(0,[st.hiCval]);                  // straight — by highest card
      return null;
    }
    return null;
  }

  // classify a raw selection (may contain the wild). Returns combo or null.
  function classify(rawCards){
    const hasWild = rawCards.some(c=>c.wild);
    if(!hasWild){
      const cc = rawCards.map(c=>({ ...c, cval:cv(c.rank,c.color) }));
      const res = classifyConcrete(cc);
      return res ? attach(res, rawCards, null) : null;
    }
    if(rawCards.length===1) return attach({ cat:'single', count:1, cmpKey:[999] }, rawCards, {rank:11,color:2});
    const wild = rawCards.find(c=>c.wild);
    const nat  = rawCards.filter(c=>!c.wild).map(c=>({ ...c, cval:cv(c.rank,c.color) }));
    let best=null, bestId=null;
    for(let r=3;r<=11;r++) for(let col=0;col<3;col++){
      const wc = { ...wild, rank:r, color:col, cval:cv(r,col)+0.5 };  // wild always beats its twin
      const res = classifyConcrete([...nat, wc]);
      if(res && (!best || beats(res,best))){ best=res; bestId={rank:r,color:col}; }
    }
    return best ? attach(best, rawCards, bestId) : null;
  }
  function attach(combo, rawCards, wildAs){
    combo.cards  = rawCards;
    combo.wildAs = wildAs;
    combo.label  = comboLabel(combo);
    return combo;
  }

  function cmp(a,b){                       // lexicographic compare of numeric arrays
    for(let i=0;i<Math.max(a.length,b.length);i++){
      const x=a[i]??-Infinity, y=b[i]??-Infinity;
      if(x!==y) return x<y?-1:1;
    }
    return 0;
  }

  // does candidate combo beat the current combo in play? (current null = open lead)
  function beats(c, cur){
    if(!cur) return true;
    const ct = c.cat==='trump', pt = cur.cat==='trump';
    if(ct && !pt) return true;             // any trump beats any non-trump
    if(!ct && pt) return false;            // can't beat a trump with a non-trump
    if(ct && pt)  return cmp(c.trumpKey, cur.trumpKey) > 0;
    if(c.cat !== cur.cat) return false;    // non-trumps must match size/category
    return cmp(c.cmpKey, cur.cmpKey) > 0;
  }

  function comboLabel(c){
    const cards = c.cards;
    const rankName = r => r===11 ? '2' : String(r);
    if(c.cat==='single'){
      const card = cards[0];
      if(card.wild) return 'Wild (beats any single)';
      return `Single ${rankName(card.rank)} ${COLOR_NAME[card.color]}`;
    }
    if(c.cat==='pair' || c.cat==='trip'){
      const r = cards.find(x=>!x.wild)?.rank ?? (c.wildAs?c.wildAs.rank:11);
      if(r===11 && c.cat==='trip') return 'Three 2s — the top trip';
      return `${c.cat==='pair'?'Pair':'Three'} of ${rankName(r)}s`;
    }
    if(c.cat==='trump'){
      const names={4:'Four',5:'Five',6:'Six',7:'Seven'};
      const r = cards.find(x=>!x.wild)?.rank ?? 11;
      return `${names[c.count]}-of-a-Kind (${rankName(r)}s)`;
    }
    if(c.cat==='five') return ['Straight','Flush','Full House','Straight Flush'][c.typeOrder];
    return 'Combo';
  }

  // ---- legal-move generation for a hand vs the current combo ----
  function kcombos(arr,k){
    const res=[]; const rec=(start,acc)=>{
      if(acc.length===k){ res.push(acc.slice()); return; }
      for(let i=start;i<arr.length;i++){ acc.push(arr[i]); rec(i+1,acc); acc.pop(); }
    }; rec(0,[]); return res;
  }
  function legalPlays(hand, cur){
    const wild = hand.find(c=>c.wild);
    const nat  = hand.filter(c=>!c.wild);
    const byRank={}; nat.forEach(c=>{ (byRank[c.rank]=byRank[c.rank]||[]).push(c); });
    const sets=[];
    const push = cards => sets.push(cards);

    hand.forEach(c=>push([c]));                                   // singles
    for(const r in byRank){                                       // pairs
      const cs=byRank[r];
      kcombos(cs,2).forEach(push);
      if(wild) cs.forEach(c=>push([c,wild]));
    }
    for(const r in byRank){                                       // trips
      const cs=byRank[r];
      kcombos(cs,3).forEach(push);
      if(wild && cs.length>=2) kcombos(cs,2).forEach(p=>push([...p,wild]));
    }
    if(hand.length>=5) kcombos(hand,5).forEach(push);             // five-card combos
    for(const r in byRank){                                       // trumps
      const cs=byRank[r].slice().sort((a,b)=>cv(b.rank,b.color)-cv(a.rank,a.color));
      const m=cs.length, maxSize=Math.min(7, m+(wild?1:0));
      for(let k=4;k<=maxSize;k++){
        if(k<=m) push(cs.slice(0,k));
        else if(wild && k===m+1) push([...cs, wild]);
      }
    }

    const out=[]; const seen=new Set();
    for(const cards of sets){
      const key = cards.map(c=>c.id).sort((a,b)=>a-b).join(',');
      if(seen.has(key)) continue; seen.add(key);
      const combo = classify(cards);
      if(combo && beats(combo, cur)) out.push(combo);
    }
    return out;
  }

  // ---- AI (reasonable, not optimal) ----
  const usesWild   = m => m.cards.some(c=>c.wild);
  const usesRank11 = m => m.cards.some(c=>c.special);
  const sumCval    = m => m.cards.reduce((s,c)=> s + (c.wild?36:cv(c.rank,c.color)), 0);
  const avgCval    = m => sumCval(m)/m.cards.length;
  function comboStrengthKey(m){
    if(m.cat==='trump') return [4, ...m.trumpKey];
    return [{single:0,pair:1,trip:2,five:3}[m.cat], ...m.cmpKey];
  }

  // ---- "cover the player on their last card" block rule ----
  // When the NEXT player holds exactly one card, the player to act (their immediate
  // predecessor) must play defensively. It never spends a trump: it opens with a
  // non-trump multi-card combo (a one-card hand can't answer one), otherwise plays its
  // strongest single. The Wild counts as the strongest single of all — so when a single
  // is in play and the blocker holds it, the Wild is the forced (and only) block.
  function strongestSingle(hand){
    let best=hand[0];
    for(const c of hand) if(handSortVal(c) > handSortVal(best)) best=c;
    return classify([best]);
  }
  // Returns null = no constraint (a multi-card combo is already in play, so the one-card
  // player can't answer), or { allowed, canPass, pick }:
  //   allowed = every move the blocker may legally choose (recommended first, then optional trumps),
  //   canPass = whether passing is permitted, pick = the recommended block (AI / auto-select; never a trump).
  // A trump is always optional here, never forced. The Wild is the strongest single, so when a single
  // is in play and the blocker holds it, the only non-trump option is the Wild (can't pass, can't play a lesser single).
  function blockMoves(hand, cur){
    const legal  = legalPlays(hand, cur);
    const trumps = legal.filter(m=>m.cat==='trump');                 // optional alternatives, never forced
    if(!cur){                                                        // opening a new trick
      const multi = legal.filter(m=> m.count>=2 && m.cat!=='trump').sort((a,b)=>cmp(comboStrengthKey(a),comboStrengthKey(b)));
      const base  = multi.length ? multi : [strongestSingle(hand)];
      return { allowed:[...base, ...trumps], canPass:false, pick:base[0] };
    }
    if(cur.cat==='single'){                                          // a single is in play
      const ss=strongestSingle(hand);
      if(beats(ss,cur)) return { allowed:[ss, ...trumps], canPass:false, pick:ss };  // must play it (Wild if held) — or a trump by choice
      return { allowed:[...trumps], canPass:true, pick:null };                        // can't beat with a single → may trump, or pass
    }
    return null;                                                     // multi/trump in play → next player already can't play
  }

  function aiChoose(hand, cur, mustBlock){
    if(mustBlock){                                     // forced to cover the next player (on 1 card)
      const bm = blockMoves(hand, cur);
      if(bm!==null) return bm.pick;                    // recommended block (never a trump), or null = pass
    }
    const moves = legalPlays(hand, cur);
    if(moves.length===0) return null;                 // must pass
    const handN = hand.length;

    const finisher = moves.filter(m=>m.count===handN);   // empties the hand → win
    if(finisher.length){
      finisher.sort((a,b)=>cmp(comboStrengthKey(a),comboStrengthKey(b)));
      return finisher[0];
    }
    if(cur){                                             // responding — cheapest winner
      const cheap = moves.filter(m=>!usesWild(m) && m.cat!=='trump');
      const pool = cheap.length ? cheap : moves;
      pool.sort((a,b)=>cmp(comboStrengthKey(a),comboStrengthKey(b)));
      const pick = pool[0];
      if((usesWild(pick) || pick.cat==='trump') && handN>6) return null;   // conserve
      return pick;
    }
    let best=null, bestScore=-1e9;                       // opening — shed wisely
    for(const m of moves){
      let s = m.count*8 - avgCval(m)*0.9;
      if(usesWild(m))     s -= 40;
      if(m.cat==='trump') s -= 26;
      if(usesRank11(m))   s -= 7;
      if(handN<=5)        s += m.count*4;
      if(s>bestScore){ bestScore=s; best=m; }
    }
    return best;
  }

  // ---- scoring ----
  function scoreHand(hand){
    const hasWild = hand.some(c=>c.wild);
    const n = hand.filter(c=>!c.wild).length;
    const per = n<=6 ? 1 : n<=10 ? 2 : 3;
    let pts = n*per;
    if(hasWild) pts += 13;
    return pts;
  }

  // ---- helpers shared by both UIs ----
  const handSortVal = c => c.wild ? 1000 : cv(c.rank,c.color);
  function sortHand(hand){ hand.sort((a,b)=> handSortVal(a)-handSortVal(b)); return hand; }
  function cardText(c){
    if(c.wild) return 'the Wild';
    return `${COLOR_NAME[c.color]} ${c.rank===11?'2':c.rank}`;
  }

  // ---- pure render helpers (return strings; no DOM) ----
  function cardFaceHTML(c){
    if(c.wild){
      return `<div class="corner tl"><span class="r">?</span></div>
              <div class="center-glyph">🌀</div>
              <div class="corner br"><span class="r">?</span></div>`;
    }
    if(c.special){
      return `<div class="corner tl"><span class="r">2</span><span class="g">11</span></div>
              <div class="center-glyph">${GLYPH[c.color]}</div>
              <div class="label">${SPECIAL_LABEL[c.color]}</div>
              <div class="corner br"><span class="r">2</span><span class="g">11</span></div>`;
    }
    return `<div class="corner tl"><span class="r">${c.rank}</span><span class="g">${GLYPH[c.color]}</span></div>
            <div class="center-glyph">${GLYPH[c.color]}</div>
            <div class="corner br"><span class="r">${c.rank}</span><span class="g">${GLYPH[c.color]}</span></div>`;
  }
  function cardClass(c){
    if(c.wild) return 'card wild';
    if(c.special) return 'card special '+COLOR_CLASS[c.color];
    return 'card '+COLOR_CLASS[c.color];
  }

  window.ThreeTwos = {
    // constants
    COLOR_CLASS, COLOR_NAME, GLYPH, SPECIAL_LABEL, RUNS,
    // core
    cv, buildDeck, classify, beats, comboLabel, legalPlays, aiChoose, scoreHand,
    // block rule ("cover the player on their last card")
    blockMoves, strongestSingle,
    // helpers
    cmp, sortHand, handSortVal, cardText, comboStrengthKey,
    // render helpers
    cardFaceHTML, cardClass,
  };
})();
