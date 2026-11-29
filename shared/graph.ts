/**
 * Graphing-calculator math: input cleanup, a small safe expression parser, and the plain-text
 * format used to pass functions between the calculator and chat.
 *
 * We parse expressions ourselves instead of handing strings to a general math library because
 * functions now arrive from other people (chat messages). This parser only understands numbers,
 * the variable x, a few constants, arithmetic and a fixed list of functions, so there's nothing
 * else a pasted expression can do.
 */

export const MAX_FUNCTIONS = 6;
export const MAX_EXPR_LENGTH = 200;
const MAX_DEPTH = 40;

/**
 * Turn what people actually type (often on a phone keyboard) into something the parser reads:
 * "Y = Sin(X)" → "sin(x)", "x² − 2·x" → "x^2 - 2*x", "|x|" → "abs(x)", "π" → "pi".
 */
export function normalizeExpr(raw: string): string {
  // Superscript digits first (NFKC would turn x² into x2): x² → x^2, x¹⁰ → x^10.
  const SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
  let s = raw.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (m) => '^' + [...m].map((c) => SUP[c]).join(''));
  s = s.normalize('NFKC').toLowerCase().trim();
  s = s.replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/, ''); // drop a leading "y =" or "f(x) ="
  s = s
    .replace(/[−–—‐]/g, '-')
    .replace(/[×·∙⋅✕]/g, '*')
    .replace(/÷/g, '/')
    .replace(/\*\*/g, '^')
    .replace(/π/g, 'pi')
    .replace(/τ/g, 'tau')
    .replace(/√/g, 'sqrt');
  // |a| → abs(a), innermost pairs first (handles |x| + |x-1|; nested bars are rare and left alone).
  for (let i = 0; i < 5 && /\|[^|]+\|/.test(s); i++) s = s.replace(/\|([^|]+)\|/g, 'abs($1)');
  return s.replace(/\s+/g, ' ').trim();
}

type Fn = (...args: number[]) => number;

const FUNCTIONS: Record<string, { arity: number | 'any'; fn: Fn }> = {
  sin: { arity: 1, fn: Math.sin },
  cos: { arity: 1, fn: Math.cos },
  tan: { arity: 1, fn: Math.tan },
  sec: { arity: 1, fn: (a) => 1 / Math.cos(a) },
  csc: { arity: 1, fn: (a) => 1 / Math.sin(a) },
  cot: { arity: 1, fn: (a) => 1 / Math.tan(a) },
  asin: { arity: 1, fn: Math.asin },
  acos: { arity: 1, fn: Math.acos },
  atan: { arity: 1, fn: Math.atan },
  arcsin: { arity: 1, fn: Math.asin },
  arccos: { arity: 1, fn: Math.acos },
  arctan: { arity: 1, fn: Math.atan },
  sinh: { arity: 1, fn: Math.sinh },
  cosh: { arity: 1, fn: Math.cosh },
  tanh: { arity: 1, fn: Math.tanh },
  sqrt: { arity: 1, fn: Math.sqrt },
  cbrt: { arity: 1, fn: Math.cbrt },
  abs: { arity: 1, fn: Math.abs },
  ln: { arity: 1, fn: Math.log },
  log: { arity: 1, fn: Math.log10 }, // like Desmos and TI calculators: log is base 10, ln is natural
  log10: { arity: 1, fn: Math.log10 },
  log2: { arity: 1, fn: Math.log2 },
  exp: { arity: 1, fn: Math.exp },
  floor: { arity: 1, fn: Math.floor },
  ceil: { arity: 1, fn: Math.ceil },
  round: { arity: 1, fn: Math.round },
  sign: { arity: 1, fn: Math.sign },
  mod: { arity: 2, fn: (a, b) => ((a % b) + b) % b },
  pow: { arity: 2, fn: Math.pow },
  min: { arity: 'any', fn: Math.min },
  max: { arity: 'any', fn: Math.max },
};

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };
/** Own keys only, so names like "constructor" or "toString" aren't mistaken for built-ins. */
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

type Token = { t: 'num'; v: number } | { t: 'name'; v: string } | { t: 'op'; v: string };

function tokenize(s: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === ' ') {
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new Error(`Couldn't read the number at "${s.slice(i, i + 6)}"`);
      // "2e" followed by nothing numeric is 2·e, not scientific notation — the regex only takes e when digits follow.
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
    } else if (/[a-z]/.test(c)) {
      const m = /^[a-z][a-z0-9]*/.exec(s.slice(i))!;
      out.push({ t: 'name', v: m[0] });
      i += m[0].length;
    } else if ('+-*/^(),'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
    } else {
      throw new Error(`"${c}" isn't something the calculator understands`);
    }
  }
  return out;
}

type Node = (x: number) => number;

/** Parse an expression in x. Throws an Error with a readable message if it isn't valid. */
export function parseExpr(input: string): Node {
  const src = normalizeExpr(input);
  if (!src) throw new Error('Type a function of x');
  if (src.length > MAX_EXPR_LENGTH) throw new Error(`Keep it under ${MAX_EXPR_LENGTH} characters`);
  const tokens = tokenize(src);
  let pos = 0;
  let depth = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(v === ')' ? 'Missing a closing ")"' : `Expected "${v}"`);
    pos++;
  };
  const nested = <T>(f: () => T): T => {
    if (++depth > MAX_DEPTH) throw new Error('That expression is nested too deeply');
    try {
      return f();
    } finally {
      depth--;
    }
  };

  // expr := term (("+" | "-") term)*
  const expr = (): Node =>
    nested(() => {
      let left = term();
      while (isOp('+') || isOp('-')) {
        const op = tokens[pos++].v;
        const l = left;
        const r = term();
        left = op === '+' ? (x) => l(x) + r(x) : (x) => l(x) - r(x);
      }
      return left;
    });

  // Something that can follow another factor directly, meaning multiplication: 2x, 3(x+1), x sin(x).
  const startsFactor = () => {
    const t = peek();
    return !!t && (t.t === 'num' || t.t === 'name' || (t.t === 'op' && t.v === '('));
  };

  // term := unary (("*" | "/") unary | <implicit ×> power)*
  const term = (): Node => {
    let left = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) {
        const op = tokens[pos++].v;
        const l = left;
        const r = unary();
        left = op === '*' ? (x) => l(x) * r(x) : (x) => l(x) / r(x);
      } else if (startsFactor()) {
        const l = left;
        const r = power();
        left = (x) => l(x) * r(x);
      } else {
        return left;
      }
    }
  };

  // unary := ("-" | "+") unary | power      (so -x^2 means -(x^2), like on paper)
  const unary = (): Node =>
    nested(() => {
      if (isOp('-')) {
        pos++;
        const a = unary();
        return (x) => -a(x);
      }
      if (isOp('+')) {
        pos++;
        return unary();
      }
      return power();
    });

  // power := primary ("^" unary)?     (right-associative: 2^3^2 = 2^9)
  const power = (): Node => {
    const base = primary();
    if (!isOp('^')) return base;
    pos++;
    const exp = unary();
    return (x) => Math.pow(base(x), exp(x));
  };

  const primary = (): Node =>
    nested(() => {
      const t = peek();
      if (!t) throw new Error('The expression ends too early');
      if (t.t === 'num') {
        pos++;
        const v = t.v;
        return () => v;
      }
      if (t.t === 'op' && t.v === '(') {
        pos++;
        const inner = expr();
        expect(')');
        return inner;
      }
      if (t.t === 'name') {
        pos++;
        const name = t.v;
        if (name === 'x') return (x) => x;
        if (has(CONSTANTS, name)) {
          const v = CONSTANTS[name];
          return () => v;
        }
        const f = has(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
        if (f) {
          if (!isOp('(')) throw new Error(`${name} needs parentheses, like ${name}(x)`);
          pos++;
          const args: Node[] = [expr()];
          while (isOp(',')) {
            pos++;
            args.push(expr());
          }
          expect(')');
          if (f.arity !== 'any' && args.length !== f.arity)
            throw new Error(`${name} takes ${f.arity} input${f.arity === 1 ? '' : 's'}`);
          return (x) => f.fn(...args.map((a) => a(x)));
        }
        if (name === 'y') throw new Error('Write just the right-hand side, e.g. x^2 (y = is added for you)');
        throw new Error(`Unknown name "${name}" — use x as the variable${/^x[a-z]/.test(name) ? `, with * between things (x*${name.slice(1)}${has(FUNCTIONS, name.slice(1)) ? '(x)' : ''})` : ''}`);
      }
      throw new Error(`Unexpected "${t.v}"`);
    });

  const root = expr();
  if (pos < tokens.length) {
    const t = tokens[pos];
    throw new Error(t.t === 'op' && t.v === ')' ? 'There\'s an extra ")"' : `Unexpected "${t.v}"`);
  }
  return (x) => {
    const y = root(x);
    return Number.isFinite(y) ? y : NaN;
  };
}

/** Parse without throwing. */
export function tryParseExpr(input: string): { fn: Node; error: null } | { fn: null; error: string } {
  try {
    return { fn: parseExpr(input), error: null };
  } catch (err) {
    return { fn: null, error: (err as Error).message };
  }
}

// ---- Sharing between the calculator and chat ----
//
// A set of functions travels as plain text, one per line: "y = sin(x)\ny = x^2". That works for the
// calculator's Copy button, for pasting into chat, and for someone who just types "y = x^2" in chat.

const FUNCTION_LINE = /^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*\S/i;

export function formatFunctionSet(exprs: string[]): string {
  return exprs
    .map((e) => normalizeExpr(e))
    .filter(Boolean)
    .map((e) => `y = ${e}`)
    .join('\n');
}

/**
 * If this text is a set of graphable functions ("y = …" lines, separated by new lines or ";"),
 * return them; otherwise null. Every line has to be a valid function, so ordinary chat like
 * "y = mc^2 lol" stays a normal message.
 */
export function parseFunctionSet(text: string): string[] | null {
  const lines = text
    .split(/[\n;]+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0 || lines.length > MAX_FUNCTIONS) return null;
  if (!lines.every((l) => FUNCTION_LINE.test(l))) return null;
  const exprs = lines.map(normalizeExpr);
  return exprs.every((e) => tryParseExpr(e).fn) ? exprs : null;
}

/** Lenient version for pasting into the calculator: "y =" is optional, one function per line. */
export function splitPastedFunctions(text: string): string[] {
  return text
    .split(/[\n;]+/)
    .map(normalizeExpr)
    .filter(Boolean)
    .slice(0, MAX_FUNCTIONS);
}

/**
 * A chat message can carry a graph: any number of ordinary lines (a caption), followed by
 * one or more "y = …" lines that all graph. Returns null for ordinary messages.
 */
export function splitGraphMessage(text: string): { caption: string; exprs: string[] } | null {
  const lines = text.split('\n');
  let start = lines.length;
  while (start > 0 && (FUNCTION_LINE.test(lines[start - 1]) || !lines[start - 1].trim())) start--;
  const exprs = parseFunctionSet(lines.slice(start).join('\n'));
  return exprs ? { caption: lines.slice(0, start).join('\n').trim(), exprs } : null;
}

/** The message text for sharing a graph, with an optional caption line(s) first. */
export function graphMessage(exprs: string[], caption = ''): string {
  const fns = formatFunctionSet(exprs);
  return caption.trim() ? `${caption.trim()}\n${fns}` : fns;
}
