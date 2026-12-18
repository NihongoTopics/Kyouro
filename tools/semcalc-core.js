/*
 * Kyouro SemCalc core.
 * Implements the semantic notation of "Semantics of Tokyo Japanese" ver. 6.5.7
 * (Iida) and the type rules of "Linearity of Meaning" ver. 7.2.2.
 * Page keywords in comments refer to Semantics unless marked otherwise.
 * Works in the browser (window.SemCalc) and in Node (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SemCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------
  // Errors
  // ------------------------------------------------------------------
  class SemError extends Error {
    constructor(msg, pos) { super(msg); this.pos = pos; }
  }

  // ------------------------------------------------------------------
  // Tokenizer and parser of the base structure
  // ------------------------------------------------------------------
  const MOODS = { '.': 'declarative', '?': 'partial interrogative', ';': 'total interrogative', '!': 'imperative', 'i': 'index mood', 'M': 'mood (generic)' };
  const NEG = ['!', '¬', '~'];
  const isSpace = (c) => /\s/.test(c);
  const isNeg = (c) => NEG.includes(c);

  function parsePrimes(s, p) {
    let n = 0;
    while (p < s.length) {
      const c = s[p];
      if (c === "'" || c === '′' || c === '’') { n += 1; p += 1; }
      else if (c === '″') { n += 2; p += 1; }
      else break;
    }
    return [n, p];
  }

  // half := [$][¬]( items ) | items
  // item := [$][¬][$][role]X primes | 0 | 1 | α
  function parseParallelizer(s, start) {
    let p = start;
    const skip = () => { while (p < s.length && isSpace(s[p])) p++; };
    if (s[p] !== 'X') throw new SemError('Expected X at the start of a parallelizer', p);
    p++; skip();
    if (s[p] !== ':') throw new SemError('Expected ":" after X', p);
    p++; skip();
    const upper = parseHalfPat();
    skip();
    if (s[p] !== '/') throw new SemError('Expected "/" (the vinculum) in the parallelizer', p);
    p++; skip();
    const lower = parseHalfPat();
    return { node: { t: 'Z', upper, lower }, end: p };

    function parseHalfPat() {
      // bundle-level negation: !( ... )  (dakeo, p. hammer, p. lexington)
      let q = p;
      let dollarBefore = false;
      if (s[q] === '$' && isNeg(s[q + 1]) && s[q + 2] === '(') { dollarBefore = true; q++; }
      if (isNeg(s[q]) && s[q + 1] === '(') {
        p = q + 2; skip();
        const items = parseItems();
        skip();
        if (s[p] !== ')') throw new SemError('Expected ")" to close the negated bundle', p);
        p++;
        if (dollarBefore) throw new SemError('$ before a negated bundle is not defined in the volume', start);
        return { neg: true, items };
      }
      return { neg: false, items: parseItems() };
    }
    function parseItems() {
      const items = [parseItem()];
      for (;;) {
        let q = p; while (q < s.length && isSpace(s[q])) q++;
        if (s[q] === ',') { p = q + 1; skip(); items.push(parseItem()); } else break;
      }
      return items;
    }
    function parseItem() {
      const it = { k: 'X', primes: 0, role: null, neg: false, dollar: null };
      let sawDollarOut = false, sawDollarIn = false;
      if (s[p] === '$') { sawDollarOut = true; p++; }
      if (isNeg(s[p])) { it.neg = true; p++; }
      if (s[p] === '$') { if (it.neg) sawDollarIn = true; else sawDollarOut = true; p++; }
      if (s[p] === '0') { p++; if (it.neg || sawDollarOut || sawDollarIn) throw new SemError('The null topic 0 cannot carry ¬ or $', p); return { k: 'zero' }; }
      if (s[p] === '1' || s[p] === 'α') { p++; if (it.neg || sawDollarOut || sawDollarIn) throw new SemError('The dummy α cannot carry ¬ or $', p); return { k: 'alpha' }; }
      // optional role: [_]letters immediately followed by X
      const m = /^_?([A-Za-z]*)X/.exec(s.slice(p));
      if (!m) throw new SemError('Expected X, 0 or 1 (α) inside the parallelizer', p);
      if (m[1]) it.role = m[1];
      p += m[0].length;
      const [n, q] = parsePrimes(s, p);
      p = q;
      if (n > 2) throw new SemError('A topic can have at most two primes (context [X, X′, X″], p. apple)', p);
      it.primes = n;
      if (sawDollarOut) it.dollar = 'out';
      else if (sawDollarIn) it.dollar = 'in';
      return it;
    }
  }

  function tokenize(input) {
    const s = input;
    const out = [];
    let p = 0;
    while (p < s.length) {
      const c = s[p];
      if (isSpace(c)) { p++; continue; }
      // parallelizer
      if (c === 'X') {
        let q = p + 1; while (q < s.length && isSpace(s[q])) q++;
        if (s[q] === ':') {
          const r = parseParallelizer(s, p);
          r.node.src = s.slice(p, r.end);
          r.node.pos = p;
          out.push(r.node); p = r.end; continue;
        }
      }
      // role node
      if (c === '_') {
        const m = /^_([A-Za-z][A-Za-z0-9-]*)/.exec(s.slice(p));
        if (!m) throw new SemError('A role is written as _ followed by its name, e.g. _it', p);
        out.push({ t: 'R', label: m[1], pos: p, src: m[0] });
        p += m[0].length; continue;
      }
      // quoted meme with spaces, e.g. "is tasty" (p. garlic) or "come back" (p. iquitos)
      if (c === '"' || c === '“') {
        const close = c === '"' ? '"' : '”';
        const q = s.indexOf(close, p + 1);
        if (q < 0) throw new SemError('Unclosed quotation mark', p);
        const word = s.slice(p + 1, q).trim();
        if (!word) throw new SemError('Empty quoted meme', p);
        const mm = /^(.*?)([0-9]+)$/.exec(word);
        out.push({ t: 'W', label: mm && mm[1] !== '' && !/\s$/.test(mm[1]) ? mm[1] : word, index: mm && mm[1] !== '' && !/\s$/.test(mm[1]) ? mm[2] : null, pos: p, src: s.slice(p, q + 1) });
        p = q + 1; continue;
      }
      // mood
      if ('.?;!'.includes(c)) { out.push({ t: 'M', sym: c, pos: p, src: c }); p++; continue; }
      if (c === '/' || c === ':' || c === ',' || c === '(' || c === ')' || c === '$' || c === '¬') {
        throw new SemError('Unexpected "' + c + '" outside a parallelizer. Parallelizers start with X:', p);
      }
      // meme (stops at space, at a role, at a parallelizer X:, or at a final mood symbol)
      let q = p;
      while (q < s.length) {
        const d = s[q];
        if (isSpace(d) || d === '_' || '/:,()$¬"“'.includes(d)) break;
        if ('.?;!'.includes(d)) {
          // a mood symbol ends a meme only if followed by space or end
          const e = s[q + 1];
          if (e === undefined || isSpace(e)) break;
        }
        if (d === 'X' && q > p) {
          let r = q + 1; while (r < s.length && isSpace(s[r])) r++;
          if (s[r] === ':') break;
        }
        q++;
      }
      const word = s.slice(p, q);
      if (word === 'i' || word === 'M') { out.push({ t: 'M', sym: word, pos: p, src: word }); p = q; continue; }
      if (word === '0') throw new SemError('The null topic 0 appears only inside a parallelizer', p);
      const mm = /^(.*?)([0-9]+)$/.exec(word);
      let label = word, index = null;
      if (mm && mm[1] !== '') { label = mm[1]; index = mm[2]; }
      out.push({ t: 'W', label, index, pos: p, src: word });
      p = q;
    }
    return out;
  }

  // ------------------------------------------------------------------
  // Operands, halves, lines
  // ------------------------------------------------------------------
  function meme(label, index, role) { return { k: 'meme', label, index: index || null, role: role || null, primes: 0, neg: false, dollar: null }; }
  const ZERO = { k: 'zero' };
  const clone = (x) => JSON.parse(JSON.stringify(x));

  function isZeroHalf(h) { return h.items.length === 1 && h.items[0].k === 'zero'; }

  // ------------------------------------------------------------------
  // Rendering: plain text and LaTeX
  // ------------------------------------------------------------------
  const SUBDIG = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' };
  const sub = (d) => String(d).split('').map((x) => SUBDIG[x] || x).join('');
  const primeTxt = (n) => (n === 1 ? '′' : n === 2 ? '″' : '');

  function texEsc(s) {
    return String(s).replace(/[\\{}$&#^_%~]/g, (c) => ({ '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$', '&': '\\&', '#': '\\#', '^': '\\^{}', '_': '\\_', '%': '\\%', '~': '\\~{}' }[c]));
  }
  const T = (s) => '\\text{' + texEsc(s) + '}';
  const primeTex = (n) => (n === 1 ? "'" : n === 2 ? "''" : '');

  function opWrap(o, coreTxt, coreTex, opts) {
    const showDollar = !(opts && opts.noDollar);
    let txt = '', tex = '';
    if (showDollar && o.dollar === 'out') { txt += '$'; tex += '\\$'; }
    if (o.neg) { txt += '¬'; tex += '\\neg '; }
    if (showDollar && o.dollar === 'in') { txt += '$'; tex += '\\$'; }
    return [txt + coreTxt, tex + coreTex];
  }

  function renderOp(o, opts) {
    switch (o.k) {
      case 'zero': return ['0', '0'];
      case 'alpha': return ['α', '\\alpha'];
      case 'meme': {
        let txt = '', tex = '';
        if (o.role) { txt += '_' + o.role + ' '; tex += '{}_{' + T(o.role) + '}'; }
        txt += o.label + (o.index ? sub(o.index) : '') + primeTxt(o.primes);
        tex += T(o.label) + (o.index ? '_{' + texEsc(o.index) + '}' : '') + primeTex(o.primes);
        return opWrap(o, txt, tex, opts);
      }
      case 'paren': {
        const [a, b] = renderNode(o.node, opts);
        return opWrap(o, '(' + a + ')', '\\left(' + b + '\\right)', opts);
      }
      case 'nest': {
        const inner = o.lines.map((l) => renderLine(l, opts));
        const txt = '{' + inner.map((x) => x[0]).join('; ') + '}';
        const tex = '\\left\\{\\begin{array}{l}' + inner.map((x) => x[1]).join('\\\\') + '\\end{array}\\right.';
        return opWrap(o, txt, tex, opts);
      }
      default: throw new Error('unknown operand ' + o.k);
    }
  }
  function renderLine(line, opts) {
    const parts = line.map((o) => renderOp(o, opts));
    return [parts.map((x) => x[0]).join('·'), parts.map((x) => x[1]).join('\\cdot ')];
  }
  function renderHalf(h, opts) {
    const parts = h.items.map((o) => renderOp(o, opts));
    let txt = parts.map((x) => x[0]).join(', ');
    let tex = parts.map((x) => x[1]).join(', ');
    if (h.neg) { txt = '¬(' + txt + ')'; tex = '\\neg\\left(' + tex + '\\right)'; }
    return [txt, tex];
  }
  function renderSide(side, opts) {
    if (side === null) return ['0', '0'];
    const a = renderHalf(side.left, opts), b = renderHalf(side.right, opts);
    return [a[0] + '·' + b[0], a[1] + '\\cdot ' + b[1]];
  }
  function renderItemPat(it) {
    if (it.k === 'zero') return ['0', '0'];
    if (it.k === 'alpha') return ['α', '\\alpha'];
    let txt = '', tex = '';
    if (it.role) { txt += '_' + it.role + ' '; tex += '{}_{' + T(it.role) + '}'; }
    txt += 'X' + primeTxt(it.primes); tex += 'X' + primeTex(it.primes);
    return opWrap(it, txt, tex);
  }
  function renderHalfPat(h) {
    const parts = h.items.map(renderItemPat);
    let txt = parts.map((x) => x[0]).join(','), tex = parts.map((x) => x[1]).join(', ');
    if (h.neg) { txt = '¬(' + txt + ')'; tex = '\\neg\\left(' + tex + '\\right)'; }
    return [txt, tex];
  }
  const MOOD_TEX = { '.': '.', '?': '?', ';': ';', '!': '!', 'i': 'i', 'M': 'M' };

  function renderBody(body, mood, opts) {
    const ls = body.map((l) => renderLine(l, opts));
    return ['[' + ls.map((x) => x[0]).join('; ') + '] ' + mood,
      '\\left[\\begin{array}{l}' + ls.map((x) => x[1]).join('\\\\') + '\\end{array}\\right]' + MOOD_TEX[mood]];
  }

  function renderNode(n, opts) {
    switch (n.t) {
      case 'W': return [n.label + (n.index ? sub(n.index) : ''), T(n.label) + (n.index ? '_{' + texEsc(n.index) + '}' : '')];
      case 'B': case 'S1': return renderOp(n.op, opts);
      case 'R': return ['_' + n.label, '{}_{' + T(n.label) + '}'];
      case 'Z': { const u = renderHalfPat(n.upper), l = renderHalfPat(n.lower); return ['X:' + u[0] + '/' + l[0], 'X\\colon\\dfrac{' + u[1] + '}{' + l[1] + '}']; }
      case 'M': return [n.sym, MOOD_TEX[n.sym]];
      case 'P': { const u = renderHalf(n.upper, opts), l = renderHalf(n.lower, opts); return [u[0] + ' / ' + l[0], '\\dfrac{' + u[1] + '}{' + l[1] + '}']; }
      case 'C': {
        const u = renderSide(n.upper, opts), l = renderSide(n.lower, opts);
        return [u[0] + ' / ' + l[0], '\\dfrac{' + u[1] + '}{' + l[1] + '}'];
      }
      case 'ROOT': return renderBody(n.body, n.mood, opts);
      default: return ['?', '?'];
    }
  }

  // ------------------------------------------------------------------
  // Types (Linearity Figure 1.1; Semantics p. gods)
  // ------------------------------------------------------------------
  // internal node kinds:
  //  W  bare word from the base (bud in strict mode, serial in lenient mode)
  //  B  bud (strict) ; S1 flower or lenient serial (single operand)
  //  C  cyme (serial with a vinculum, from P,P)
  //  P  parallel ; Z parallelizer ; R role ; M mood ; ROOT
  function typeOf(n, mode) {
    switch (n.t) {
      case 'W': return mode === 'strict' ? 'B' : 'S';
      case 'B': return 'B';
      case 'S1': case 'C': return 'S';
      case 'P': return 'P';
      case 'Z': return '[S:P]';
      case 'R': return 'R';
      case 'M': return 'M';
      case 'ROOT': return 'ROOT';
      default: return '?';
    }
  }

  // ------------------------------------------------------------------
  // Merge
  // ------------------------------------------------------------------
  // Returns {node, notes} or {error}
  function merge(a, b, mode) {
    const ta = typeOf(a, mode), tb = typeOf(b, mode);
    const notes = [];
    // B,R:S  (Convention 4.1, p. resident; Linearity Rule 1.1)
    if (tb === 'R' && (ta === 'B' || (mode === 'lenient' && a.t === 'W') || (a.t === 'S1' && mode === 'lenient'))) {
      const op = a.t === 'W' ? meme(a.label, a.index) : clone(a.op);
      if (op.role) return { error: 'This serial already has the role ' + op.role + '; a second role cannot be added' };
      op.role = b.label;
      return { node: { t: 'S1', op }, rule: 'B,R:S (Convention 4.1, p. resident; Linearity Rule 1.1)', notes };
    }
    // S,[S:P]:P
    if (tb === '[S:P]') {
      if (ta === 'B') return { error: 'A bud (a meme without a role) cannot be taken by a parallelizer (Convention 4.1, p. resident: "Only the former can be taken by a parallelizer"). Put a role node such as _it between them, or switch to lenient mode for Chapters 1 to 3 notation.' };
      if (ta !== 'S') return { error: 'A parallelizer takes a serial on its left, not a ' + ta + ' (p. gods; Linearity Rule 1.1)' };
      return applyParallelizer(a, b, mode);
    }
    // P,P:S  (p. elegance, p. friction)
    if (ta === 'P' && tb === 'P') return mergeParallels(a, b);
    // S,M:ROOT
    if (ta === 'S' && tb === 'M') return finalize(a, b);
    // ROOT,B:B  (Convention 4.2; Linearity Rule 2.1)
    if (ta === 'ROOT' && (tb === 'B' || (mode === 'lenient' && b.t === 'W'))) {
      if (a.mood !== 'i') return { error: 'Only a relative root (a root made with the index mood i) can merge with a following bud (Convention 4.2, p. resident; Linearity Rule 2.1)' };
      const n = a.relIndex;
      if (b.t !== 'W' || !b.index) return { error: 'The head noun after a relative clause needs an index matching index' + sub(n) + ' (Convention 4.2 ii, p. resident)' };
      if (b.index !== n) return { error: 'Index mismatch: the relative clause has index' + sub(n) + ' but the head noun is ' + b.label + sub(b.index) + ' (Convention 4.2 ii, p. resident: n ≠ m gives *)' };
      return { node: { t: mode === 'strict' ? 'B' : 'S1', op: meme(b.label, b.index) }, rule: 'ROOT,B:B (Convention 4.2 i, p. resident; Linearity Rule 2.1)', notes };
    }
    if (ta === 'S' && tb === 'P') return { error: '"A serial cannot merge with a parallel" (p. friction)' };
    if (ta === 'P' && tb === 'S') return { error: 'A parallel cannot merge with a following serial (p. gods)' };
    return { error: 'No rule merges ' + ta + ' with ' + tb + ' (' + (mode === 'strict' ? 'Linearity Rule 2.1' : 'p. gods') + ')' };
  }

  function applyParallelizer(a, z) {
    const notes = [];
    let input;
    if (a.t === 'W') input = meme(a.label, a.index);
    else if (a.t === 'S1') input = clone(a.op);
    else input = null; // cyme
    const mk = (it) => {
      if (it.k === 'zero') return { k: 'zero' };
      if (it.k === 'alpha') return { k: 'alpha' };
      if (input) {
        const o = clone(input);
        if (it.role) {
          if (o.role) throw new SemError('The role ' + it.role + ' in the parallelizer is given to a serial that already has the role ' + o.role + '. Convention 4.1 (p. resident) gives a role either as a node or inside the parallelizer, not both.');
          o.role = it.role;
        }
        o.primes = it.primes;
        o.neg = it.neg; o.dollar = it.dollar;
        return o;
      }
      // parallelizing a cyme (p. fundamentals): (S)/¬(S)
      if (it.primes) throw new SemError('A parallelizer with primed X (X′, X″) applied to a serial with a vinculum is not defined in the volume (p. fundamentals only shows X: X/¬X)');
      if (it.role) throw new SemError('A role on a parenthesized serial is not defined in the volume');
      return { k: 'paren', node: a, neg: it.neg, dollar: it.dollar };
    };
    try {
      const upper = { neg: z.upper.neg, items: z.upper.items.map(mk) };
      const lower = { neg: z.lower.neg, items: z.lower.items.map(mk) };
      return { node: { t: 'P', upper, lower }, rule: 'S,[S:P]:P (p. friction; Linearity Rule 1.1)', notes };
    } catch (e) { if (e instanceof SemError) return { error: e.message }; throw e; }
  }

  // Convention 3.8: ¬X·Y = X·¬Y ; ¬¬X = X
  function toggleNeg(o, notes) {
    if (o.k === 'zero' || o.k === 'alpha') return;
    if (o.neg) {
      o.neg = false;
      if (o.dollar === 'in') o.dollar = 'out';
    } else {
      o.neg = true;
      if (o.dollar) notes.push('The negator shifted onto a comment that carries $. Convention 3.8 does not say whether $ ends up outside or inside the negation; it is kept outside ($¬).');
    }
  }
  function normalizeSide(side, notes) {
    if (side === null) return false;
    let changed = false;
    const L = side.left, R = side.right;
    let shifts = 0;
    if (L.neg) { L.neg = false; shifts++; }
    const negItems = L.items.filter((o) => o.neg);
    if (negItems.length) {
      if (negItems.length !== L.items.length) {
        notes.push('Some but not all topics in a bundle carry a negator; Convention 3.8 is stated for ¬X·Y and was not applied to this side.');
      } else {
        for (const o of L.items) {
          if (o.dollar) notes.push('A topic with $ lost its negator under Convention 3.8; the volume does not say where that $ goes. It stays on the topic.');
          o.neg = false; if (o.dollar === 'in') o.dollar = 'out';
        }
        shifts++;
      }
    }
    if (shifts % 2 === 1) {
      changed = true;
      if (R.items.length === 1) toggleNeg(R.items[0], notes);
      else { R.neg = !R.neg; notes.push('A negator was shifted onto a bundle in the comment half; Convention 3.8 is stated for a single comment.'); }
    } else if (shifts === 2) changed = true;
    // ¬¬ on single item of right half via bundle-level negation
    if (R.neg && R.items.length === 1) { R.neg = false; toggleNeg(R.items[0], notes); changed = true; }
    return changed;
  }
  function sideHasZero(side) { return side && (isZeroHalf(side.left) || isZeroHalf(side.right) || side.left.items.some((o) => o.k === 'zero') || side.right.items.some((o) => o.k === 'zero')); }

  function mergeParallels(a, b) {
    const notes = [];
    let upper = { left: clone(a.upper), right: clone(b.upper) };
    let lower = { left: clone(a.lower), right: clone(b.lower) };
    const raw = { t: 'C', upper: clone(upper), lower: clone(lower) };
    let conv14 = false;
    if (sideHasZero(lower)) { lower = null; conv14 = true; }
    if (sideHasZero(upper)) notes.push('The upper half contains the null topic 0. Convention 1.4 (p. eloquence) covers only 0 in the lower half, so the upper half is left as it is.');
    const c1 = normalizeSide(upper, notes);
    const c2 = normalizeSide(lower, notes);
    const node = { t: 'C', upper, lower };
    const rules = ['P,P:S (p. elegance, p. friction; Linearity Rule 1.1)'];
    if (conv14) rules.push('Convention 1.4 i (p. eloquence)');
    if (c1 || c2) { rules.push('Convention 3.8 (p. momentum)'); node.raw = raw; }
    return { node, rule: rules.join('; '), notes };
  }

  // ------------------------------------------------------------------
  // Finalization (Convention 1.3, 1.4, 1.5; p. fundamentals)
  // ------------------------------------------------------------------
  function linesOf(n, notes) {
    if (n.t === 'W') return [[meme(n.label, n.index)]];
    if (n.t === 'S1' || n.t === 'B') return [[clone(n.op)]];
    if (n.t !== 'C') throw new Error('linesOf on ' + n.t);
    return linesOfSide(n.upper, notes).concat(linesOfSide(n.lower, notes));
  }
  function expandOp(o, notes) {
    if (o.k === 'paren') {
      const lines = linesOf(o.node, notes);
      const nest = { k: 'nest', lines, neg: o.neg, dollar: o.dollar };
      if (lines.length === 1 && !o.neg && !o.dollar) {
        notes.push('A nest with a single line is written without braces, as in the root of #$AOI# on p. latin (by the reading X·{A} = X·A on p. fundamentals).');
        return lines[0];
      }
      return [nest];
    }
    return [clone(o)];
  }
  function linesOfSide(side, notes) {
    if (side === null) return [];
    const L = side.left, R = side.right;
    if (L.neg) notes.push('A negated bundle remained on the topic side at finalization; Convention 1.3 does not cover it.');
    if (R.items.length > 1) notes.push('The comment half is a bundle. Convention 1.3 ii distributes a bundle on the topic side only; the comment bundle was distributed the same way.');
    if (R.neg) notes.push('A negated bundle remained on the comment side; its negator was given to each line.');
    const out = [];
    for (const l of L.items) for (const r of R.items) {
      let line = expandOp(l, notes).concat(expandOp(r, notes));
      if (R.neg) { const last = line[line.length - 1]; toggleNeg(last, notes); }
      // Convention 1.5: [α·X] → [X], [X·α] → [X]
      if (line.length > 1 && line.some((o) => o.k === 'alpha')) {
        line = line.filter((o) => o.k !== 'alpha');
        notes.push('Convention 1.5 (p. forgery) removed the dummy α.');
      }
      out.push(line);
    }
    return out;
  }

  function leftmostSegment(body) {
    if (!body.length) return null;
    let o = body[0][0];
    while (o && o.k === 'nest') o = o.lines[0] && o.lines[0][0];
    return o;
  }

  function finalize(s, m) {
    const notes = [];
    const body = linesOf(s, notes);
    const node = { t: 'ROOT', mood: m.sym, body };
    const rules = ['S,M:ROOT (p. elegance; Convention 1.3, p. eloquence)'];
    if (m.sym === 'i') {
      // Convention 4.2 (p. resident)
      const lm = leftmostSegment(body);
      if (!lm || lm.k !== 'meme' || lm.label !== 'index' || !lm.index) {
        return { error: 'The index mood i needs the index meme (written index1, index2, ...) as the leftmost segment of the clause (Convention 4.2 iii, p. resident)' };
      }
      if (s.t === 'C' && s.lower !== null) notes.push('Convention 4.2 shows the relative clause with 0 as its lower half; this one has a non-null lower half.');
      node.relIndex = lm.index;
      rules.push('Convention 4.2 (p. resident)');
    }
    return { node, rule: rules.join('; '), notes };
  }

  // ------------------------------------------------------------------
  // Proposal (Chapter Two, Convention 2.1)
  // ------------------------------------------------------------------
  function plainSeg(o) {
    const c = clone(o); c.neg = false; c.dollar = null; return c;
  }
  function hasDoublePrime(line) { return line.some((o) => o.k === 'meme' && o.primes === 2); }
  function lineHasNeg(line) { return line.some((o) => o.neg || o.k === 'nest'); }

  function expandEntailments(line, extraNeg, notes) {
    // returns list of {segs, neg}
    let partial = [{ segs: [], neg: extraNeg ? 1 : 0 }];
    for (const o of line) {
      if (o.k === 'nest') {
        let lines = o.lines;
        let topNeg = false;
        if (o.neg) {
          if (lines.some(hasDoublePrime)) {
            lines = lines.filter((l) => !hasDoublePrime(l));
            notes.add('Convention 2.1 v (p. hammer): the double-primed line of a negated nest is ignored.');
          } else if (lines.some(lineHasNeg)) {
            notes.add('Convention 2.1 (ver. 6.5.7, p. hammer): "When negation is applied to a nest, it is applied to the first one of the entailments corresponding to the nest." The nest has a negator inside, which the formula iv sets aside, so the tool applies this sentence.');
          } else {
            notes.add('Convention 2.1 iv (p. hammer).');
          }
          topNeg = true;
        }
        const next = [];
        for (const p of partial) {
          lines.forEach((l, i) => {
            for (const e of expandEntailments(l, topNeg && i === 0, notes)) {
              next.push({ segs: p.segs.concat(e.segs), neg: p.neg + e.neg });
            }
          });
        }
        partial = next;
        notes.add('Convention 2.1 iii (p. hammer): the segment governing a nest is distributed to its lines.');
      } else {
        for (const p of partial) { p.segs.push(plainSeg(o)); if (o.neg) p.neg++; }
      }
    }
    return partial;
  }

  function proposalOf(root) {
    const notes = new Set();
    if (root.body.some((l) => l.some(function hasD(o) { return o.dollar || (o.k === 'nest' && o.lines.some((x) => x.some(hasD))); }))) notes.add('Convention 2.1 i (p. hammer): $ is ignored.');
    const ents = [];
    for (const line of root.body) {
      for (const e of expandEntailments(line, false, notes)) {
        if (e.neg > 0) notes.add('Convention 2.1 ii (p. hammer): an implication with a negator becomes a negative entailment.');
        if (e.neg > 1) notes.add('Convention 3.8 ii (p. momentum): negators cancel out each other.');
        ents.push({ sign: e.neg % 2 ? '−' : '+', segs: e.segs });
      }
    }
    return { mood: root.mood, entailments: ents, notes: [...notes] };
  }
  function renderProposal(pr) {
    const ls = pr.entailments.map((e) => { const r = renderLine(e.segs); return [e.sign + r[0], (e.sign === '−' ? '-' : '+') + r[1]]; });
    return ['|' + ls.map((x) => x[0]).join('; ') + '| ' + pr.mood,
      '\\left|\\begin{array}{l}' + ls.map((x) => x[1]).join('\\\\') + '\\end{array}\\right|' + MOOD_TEX[pr.mood]];
  }

  // Non-exhaustivity (ver. 7.2.1): X ↔ Y iff +X·Y, −X′·Y, −X″·Y
  function exhaustiveReferences(pr, asTex) {
    const key = (segs) => renderLine(segs)[0];
    const map = new Map();
    for (const e of pr.entailments) map.set(e.sign + key(e.segs), true);
    const out = [];
    for (const e of pr.entailments) {
      if (e.sign !== '+' || e.segs.length < 2) continue;
      const t = e.segs[0];
      if (t.k !== 'meme' || t.primes !== 0) continue;
      const rest = e.segs.slice(1);
      const p1 = clone(t); p1.primes = 1; const p2 = clone(t); p2.primes = 2;
      if (map.has('−' + key([p1].concat(rest))) && map.has('−' + key([p2].concat(rest)))) {
        out.push(asTex ? renderOp(t)[1] + ' \\leftrightarrow ' + renderLine(rest)[1] : renderOp(t)[0] + ' ↔ ' + key(rest));
      }
    }
    return out;
  }

  // ------------------------------------------------------------------
  // Commentary (Chapter Three, Conventions 3.1 to 3.7)
  // ------------------------------------------------------------------
  function keyOps(ops) { return renderLine(ops, { noDollar: true })[0]; }

  function commentaryOf(root) {
    const notes = new Set();
    const list = []; // {ops, dollar, key}
    const byKey = new Map();
    const add = (ops, dollar) => {
      const k = keyOps(ops);
      if (byKey.has(k)) {
        const ex = byKey.get(k);
        if (dollar && !ex.dollar) { ex.dollar = true; notes.add('Two copies of the same comment differ in $. Convention 3.6 lists one copy; it is shown with $.'); }
        return;
      }
      const c = { ops: ops.map(stripDollarDeep), dollar: !!dollar, key: k };
      byKey.set(k, c); list.push(c);
    };
    function stripDollarDeep(o) {
      const c = clone(o);
      (function strip(x) { x.dollar = null; if (x.k === 'nest') x.lines.forEach((l) => l.forEach(strip)); })(c);
      return c;
    }
    function factorNest(nest) {
      // Convention 3.5: nested lines are recursively factored, then the nest itself
      for (const l of nest.lines) factorLine(l);
    }
    function factorLine(ops) {
      const n = ops.length;
      // index of the leftmost operand with $ at this level, by kind
      for (let k = n - 1; k >= 0; k--) {
        const o = ops[k];
        const suffix = ops.slice(k);
        // does this suffix carry $? (Convention 3.3; 3.7: only $ at this level)
        const dollarHere = (j) => ops[j].dollar;
        let sufDollar = false;
        for (let j = k; j < n; j++) {
          const d = dollarHere(j);
          if (!d) continue;
          if (ops[j].neg && d === 'in') {
            // ¬$X: $ goes to the positive comment X only (Convention 3.4 iii)
            if (j !== k || n - k > 1) notes.add('$ under a negator inside a longer comment is not covered by Convention 3.4; only the comment X gets $.');
            continue;
          }
          sufDollar = true;
        }
        if (k < n - 1 && (o.k === 'nest')) notes.add('A nest that is not the last operand of an implication is factored like a last operand; the volume does not show this case.');
        if (o.k === 'nest') {
          if (o.neg) {
            const pos = clone(o); pos.neg = false;
            factorNest(pos);
            add([pos].concat(suffix.slice(1)), false);
            notes.add('Convention 3.4 i and 3.6 (pp. knowledge, korea): a negated nest yields the nest and its negation.');
          } else {
            factorNest(o);
          }
          add(suffix, sufDollar);
          continue;
        }
        if (o.neg) {
          if (k < n - 1) notes.add('A negator on an operand that is not the last one in its implication is factored by Convention 3.4 as if it were last; the volume does not show this case.');
          const pos = clone(o); pos.neg = false;
          const posDollar = o.dollar === 'in';
          pos.dollar = null;
          add([pos].concat(suffix.slice(1)), posDollar);
          add(suffix, sufDollar);
          notes.add('Convention 3.4 (p. knowledge): ¬X yields X and ¬X.');
          continue;
        }
        add(suffix, sufDollar);
      }
    }
    for (const line of root.body) factorLine(line);
    // Convention 3.2: $ on comment X implies $ on every comment that includes X (same level)
    let changed = true;
    while (changed) {
      changed = false;
      for (const c of list) {
        if (!c.dollar) continue;
        for (const d of list) {
          if (d.dollar || d.ops.length <= c.ops.length) continue;
          const tail = d.ops.slice(d.ops.length - c.ops.length);
          if (keyOps(tail) === c.key) { d.dollar = true; changed = true; notes.add('Convention 3.2 (p. jeans) added $ to a comment that includes a $ comment.'); }
        }
      }
    }
    notes.add('Convention 3.1 (p. japan): each implication is factored into comments by a right-branching tree; duplicates are listed once (Convention 3.6).');
    return { comments: list, notes: [...notes] };
  }
  function renderCommentary(cm) {
    const ls = cm.comments.map((c) => { const r = renderLine(c.ops, { noDollar: true }); return [(c.dollar ? '$' : '') + r[0], (c.dollar ? '\\$' : '') + r[1]]; });
    return ['{' + ls.map((x) => x[0]).join('; ') + '}',
      '\\left\\{\\begin{array}{l}' + ls.map((x) => x[1]).join('\\\\') + '\\end{array}\\right.'];
  }

  // ------------------------------------------------------------------
  // Rhipidial check (Linearity Definitions 2.1, 2.2)
  // ------------------------------------------------------------------
  function rhipidial(tokens) {
    const ty = tokens.map((t) => (t.t === 'W' ? 'B' : t.t === 'R' ? 'R' : t.t === 'Z' ? 'Z' : t.t === 'M' ? (t.sym === 'i' ? 'Mi' : 'M') : '?'));
    const n = ty.length;
    const memo = new Map();
    // Bx at p: returns set of end positions
    function bx(p) {
      const k = 'b' + p; if (memo.has(k)) return memo.get(k);
      const res = new Set();
      memo.set(k, res);
      if (ty[p] === 'B') res.add(p + 1);
      for (const e of clause(p, 'Mi')) if (ty[e] === 'B') res.add(e + 1);
      return res;
    }
    // clause at p ending with a mood of kind mk: [(Bx R Z)^i, Bx R, Z^i, M]
    function clause(p, mk) {
      const k = 'c' + p + mk; if (memo.has(k)) return memo.get(k);
      const res = new Set(); memo.set(k, res);
      // states: (position, i)
      let frontier = [[p, 0]];
      const seen = new Set();
      while (frontier.length) {
        const nf = [];
        for (const [q, i] of frontier) {
          for (const e of bx(q)) {
            if (ty[e] !== 'R') continue;
            // option A: this is the middle B,R ; then Z^i, M
            let r = e + 1, ok = true;
            for (let z = 0; z < i; z++) { if (ty[r] !== 'Z') { ok = false; break; } r++; }
            if (ok && ty[r] === mk) res.add(r + 1);
            // option B: B,R,Z unit
            if (ty[e + 1] === 'Z') { const s = (e + 2) + ':' + (i + 1); if (!seen.has(s)) { seen.add(s); nf.push([e + 2, i + 1]); } }
          }
        }
        frontier = nf;
      }
      return res;
    }
    return clause(0, 'M').has(n);
  }

  // ------------------------------------------------------------------
  // CKY over adjacent nodes
  // ------------------------------------------------------------------
  const MAX_PER_CELL = 12;
  function nodeKey(n) { return n.t + ':' + renderNode(n)[0]; }

  function derive(tokens, mode) {
    const n = tokens.length;
    const chart = [];
    const errors = [];
    for (let i = 0; i < n; i++) {
      chart[i] = [];
      chart[i][i + 1] = [{ node: tokens[i], i, j: i + 1, leaf: true }];
    }
    for (let len = 2; len <= n; len++) {
      for (let i = 0; i + len <= n; i++) {
        const j = i + len;
        const cell = []; const keys = new Set();
        for (let k = i + 1; k < j; k++) {
          const L = chart[i][k] || [], R = chart[k][j] || [];
          for (const a of L) for (const b of R) {
            const r = merge(a.node, b.node, mode);
            if (r.error) { errors.push({ i, k, j, a, b, msg: r.error }); continue; }
            const key = nodeKey(r.node);
            if (keys.has(key) || cell.length >= MAX_PER_CELL) continue;
            keys.add(key);
            cell.push({ node: r.node, i, j, left: a, right: b, rule: r.rule, notes: r.notes || [] });
          }
        }
        chart[i][j] = cell;
      }
    }
    return { chart, errors };
  }

  function collectNotes(d, acc) {
    if (!d || d.leaf) return acc;
    collectNotes(d.left, acc); collectNotes(d.right, acc);
    for (const x of d.notes) if (!acc.includes(x)) acc.push(x);
    return acc;
  }
  function collectRules(d, acc) {
    if (!d || d.leaf) return acc;
    collectRules(d.left, acc); collectRules(d.right, acc);
    for (const r of d.rule.split('; ')) if (!acc.includes(r)) acc.push(r);
    return acc;
  }
  function collectRoots(d, acc) {
    if (!d || d.leaf) return acc;
    collectRoots(d.left, acc); collectRoots(d.right, acc);
    if (d.node.t === 'ROOT') acc.push(d.node);
    return acc;
  }

  // explain why no complete derivation exists
  function explain(tokens, chart, errors, mode) {
    const n = tokens.length;
    // greedy cover by largest spans from the left
    const pieces = [];
    let i = 0;
    while (i < n) {
      let best = i + 1;
      for (let j = n; j > i; j--) if (chart[i][j] && chart[i][j].length) { best = j; break; }
      pieces.push({ i, j: best, d: chart[i][best][0] });
      i = best;
    }
    const msgs = [];
    // specific rule violations found anywhere in the chart come first
    const seen = new Set();
    for (const e of errors) {
      if (!/Convention|already has the role|not defined|serial cannot merge/.test(e.msg) || seen.has(e.msg)) continue;
      seen.add(e.msg);
      msgs.push('"' + tokens.slice(e.i, e.k).map((t) => t.src).join(' ') + '" + "' + tokens.slice(e.k, e.j).map((t) => t.src).join(' ') + '": ' + e.msg);
    }
    for (let p = 0; p + 1 < pieces.length; p++) {
      const A = pieces[p], B = pieces[p + 1];
      const e = errors.find((x) => x.i === A.i && x.k === A.j && x.j === B.j) || errors.find((x) => x.k === A.j);
      const ta = typeOf(A.d.node, mode), tb = typeOf(B.d.node, mode);
      const where = '"' + tokens.slice(A.i, A.j).map((t) => t.src).join(' ') + '" (' + ta + ') + "' + tokens.slice(B.i, B.j).map((t) => t.src).join(' ') + '" (' + tb + ')';
      const m = e ? e.msg : merge(A.d.node, B.d.node, mode).error || 'cannot merge';
      if (seen.has(m)) continue;
      seen.add(m);
      msgs.push(where + ': ' + m);
    }
    return { pieces, msgs };
  }

  // ------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------
  function calculate(input, opts) {
    opts = opts || {};
    const res = { input, ok: false, errors: [], warnings: [], derivations: [] };
    let tokens;
    try { tokens = tokenize(input); }
    catch (e) { if (e instanceof SemError) { res.errors.push(e.message + (e.pos !== undefined ? ' (at character ' + (e.pos + 1) + ')' : '')); return res; } throw e; }
    if (!tokens.length) { res.errors.push('The input is empty.'); return res; }
    res.tokens = tokens;
    const hasRole = tokens.some((t) => t.t === 'R');
    let mode = opts.mode && opts.mode !== 'auto' ? opts.mode : (hasRole ? 'strict' : 'lenient');
    res.mode = mode;
    res.modeAuto = !(opts.mode && opts.mode !== 'auto');
    for (const t of tokens) if (t.t === 'Z') {
      for (const h of [t.upper, t.lower]) for (const it of h.items) if (it.k === 'X' && it.role && mode === 'strict') res.warnings.push('The parallelizer ' + t.src + ' has a role inside it. In strict mode roles are base nodes (Convention 4.1); X: ' + it.role + 'X/… and a role node followed by X: X/… give the same result (p. resident).');
      if (t.upper.items.length === 1 && t.upper.items[0].k === 'X' && t.upper.items[0].primes === 2 && !t.upper.items.some((x) => x.primes === 1)) res.warnings.push('Convention 1.2 (p. ditto): when only one primed topic is referred to, it is written with exactly one prime.');
    }
    const { chart, errors } = derive(tokens, mode);
    const n = tokens.length;
    const full = (chart[0][n] || []);
    res.baseTex = tokens.map((t) => renderNode(t)[1]).join('\\quad ');
    res.baseTxt = tokens.map((t) => renderNode(t)[0]).join('  ');
    // Linearity Definitions 2.1 and 2.2 are about clauses, which end in a mood; without one the question does not arise
    if (mode === 'strict' && tokens.some((t) => typeOf(t) === 'M')) {
      res.rhipidial = rhipidial(tokens);
    }
    if (!full.length) {
      const ex = explain(tokens, chart, errors, mode);
      res.errors.push('No derivation reaches a single node.' + (mode === 'lenient' && !hasRole ? '' : ''));
      for (const m of ex.msgs) res.errors.push(m);
      res.partial = ex.pieces.map((p) => p.d);
      return res;
    }
    for (const d of full) {
      const out = { tree: d, notes: collectNotes(d, []), rules: collectRules(d, []), type: typeOf(d.node, mode) };
      const roots = collectRoots(d, []);
      out.clauses = roots.map((r) => {
        const pr = proposalOf(r);
        const cm = commentaryOf(r);
        return {
          root: r, rootTxt: renderNode(r)[0], rootTex: renderNode(r)[1],
          proposal: pr, proposalTxt: renderProposal(pr)[0], proposalTex: renderProposal(pr)[1],
          exhaustive: exhaustiveReferences(pr),
          exhaustiveTex: exhaustiveReferences(pr, true),
          commentary: cm, commentaryTxt: renderCommentary(cm)[0], commentaryTex: renderCommentary(cm)[1],
          relative: r.mood === 'i',
        };
      });
      out.finalTxt = renderNode(d.node)[0];
      out.finalTex = renderNode(d.node)[1];
      if (d.node.t !== 'ROOT') {
        if (out.type === 'S') res.warnings.push('The input has no mood, so the derivation stops at a serial. Add a mood such as . at the end to get the root, the proposal and the commentary.');
        else if (out.type === 'B' && roots.length) res.warnings.push('The sentence ends with the head noun of a relative clause and has no mood of its own.');
        else res.warnings.push('The derivation ends at a node of type ' + out.type + ', not at a root.');
      }
      res.derivations.push(out);
    }
    res.ok = true;
    if (res.derivations.length > 1) res.warnings.push(res.derivations.length + ' different derivations are possible; all are shown.');
    return res;
  }

  // LaTeX of a derivation tree, in the nested \underset style of the old SemCalc
  function treeLatex(d) {
    if (d.leaf) return renderNode(d.node)[1];
    return '\\underset{' + renderNode(d.node)[1] + '}{' + treeLatex(d.left) + '\\quad ' + treeLatex(d.right) + '}';
  }

  // Layout of a derivation tree as a grid of base columns: terminals on top and
  // each parent below its daughters (p. abstainer), one row per height.
  // A cell is { i, j, kind, x }: kind 'leaf' or 'node' holds the node x, kind
  // 'line' is a stretch of a node's line with no content, and 'gap' is empty.
  // A node's line covers its whole span, i to j. A root (a node made by merging
  // a node with a mood, S,M:ROOT) is written under the node it finalizes, with
  // the mood after its bracket, as in every tree of the volume (pp. elegance,
  // friction, hammer, ibuprofen, stardust, surrealism); its line still runs on
  // over the mood's column, the root's other daughter.
  function treeGrid(d, ntok) {
    const items = [];
    (function walk(x) {
      if (x.leaf) { x.h = 0; items.push(x); return 0; }
      const h = Math.max(walk(x.left), walk(x.right)) + 1;
      x.h = h; items.push(x); return h;
    })(d);
    const rows = [];
    for (let h = 0; h <= d.h; h++) {
      const row = [];
      let col = 0;
      for (const x of items.filter((y) => y.h === h).sort((a, b) => a.i - b.i)) {
        if (x.i > col) row.push({ i: col, j: x.i, kind: 'gap' });
        const mood = !x.leaf && x.right.leaf && x.right.node.t === 'M';
        if (mood) {
          row.push({ i: x.i, j: x.left.j, kind: 'node', x });
          row.push({ i: x.right.i, j: x.j, kind: 'line', x });
        } else row.push({ i: x.i, j: x.j, kind: x.leaf ? 'leaf' : 'node', x });
        col = x.j;
      }
      if (col < ntok) row.push({ i: col, j: ntok, kind: 'gap' });
      rows.push(row);
    }
    return rows;
  }

  return {
    calculate, tokenize, renderNode, renderLine, renderOp, treeLatex, treeGrid, typeOf, rhipidial, SemError,
    MOODS,
  };
});
