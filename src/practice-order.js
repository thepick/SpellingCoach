const PracticeOrder = (() => {
  function draw(range) {
    const bytes = new Uint32Array(1), limit = 0x100000000 - 0x100000000 % range;
    do { crypto.getRandomValues(bytes); } while (bytes[0] >= limit);
    return bytes[0] % range;
  }
  function shuffle(values, random = draw) {
    const result = values.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
  const create = () => ({v:1, turn:0, pending:[], bag:[], recent:[]});
  function restore(history, queued) {
    const order = create(), seen = new Set();
    order.turn = history.length;
    order.recent = history.slice(-2).map(r => r.word);
    for (const result of history.slice().reverse()) {
      if (seen.has(result.id)) continue;
      seen.add(result.id);
      if (queued.includes(result.id)) order.pending.push({id:result.id, miss:result.miss,
        early:order.turn + (result.miss ? 1 : 3), late:order.turn + (result.miss ? 2 : 3)});
    }
    return order;
  }
  function valid(order) {
    const id = value => typeof value === 'string' || Number.isSafeInteger(value) && value >= 0;
    const count = value => Number.isSafeInteger(value) && value >= 0;
    return !!order && order.v === 1 && count(order.turn) &&
      Array.isArray(order.pending) && order.pending.every(p => p && id(p.id) && count(p.early) && count(p.late) && p.late >= p.early && typeof p.miss === 'boolean') &&
      new Set(order.pending.map(p => p.id)).size === order.pending.length &&
      Array.isArray(order.bag) && order.bag.every(id) && new Set(order.bag).size === order.bag.length &&
      Array.isArray(order.recent) && order.recent.length <= 2 && order.recent.every(id);
  }
  function answer(order, id, unfinished, miss, random = draw) {
    order.turn++;
    order.pending = order.pending.filter(p => p.id !== id);
    if (unfinished) {
      const gap = miss ? 1 + random(2) : 3 + random(3);
      order.pending.push({id, early:order.turn + gap, late:order.turn + (miss ? 2 : gap), miss});
    }
  }
  function pick(order, candidates, previousWord, random = draw) {
    if (!candidates.length) return undefined;
    const different = candidates.filter(c => c.word !== previousWord);
    const available = different.length ? different : candidates;
    const ids = new Set(available.map(c => c.id));
    const waiting = order.pending.filter(p => ids.has(p.id));
    const ready = waiting.filter(p => p.early <= order.turn)
      .sort((a,b) => Number(b.miss) - Number(a.miss) || a.late - b.late);
    let selected = ready[0]?.id;
    if (selected === undefined) {
      const cooling = new Set(waiting.map(p => p.id));
      const free = available.filter(c => !cooling.has(c.id));
      if (free.length) {
        if (!order.bag.some(id => free.some(c => c.id === id))) {
          order.bag = shuffle(available, random).sort((a,b) => (b.priority || 0) - (a.priority || 0)).map(c => c.id);
        }
        const bag = order.bag.filter(id => free.some(c => c.id === id));
        selected = bag.find(id => !order.recent.includes(free.find(c => c.id === id).word)) ?? bag[0];
      } else {
        // At a stage/round ending, shorten the gap rather than add mastered filler words.
        selected = waiting.sort((a,b) => Number(b.miss) - Number(a.miss) || a.early - b.early)[0]?.id ?? available[0].id;
      }
    }
    const word = available.find(c => c.id === selected).word;
    order.bag = order.bag.filter(id => id !== selected);
    order.pending = order.pending.filter(p => p.id !== selected);
    order.recent = [...order.recent, word].slice(-2);
    return selected;
  }
  return {create, restore, valid, shuffle, answer, pick};
})();
if (typeof module === 'object' && module.exports) module.exports = PracticeOrder;
