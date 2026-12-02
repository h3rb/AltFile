import { esc } from './util.js';

const words = (text) => new Set(String(text).split(/\s+/).filter(Boolean));
const merge = (base, extra) => new Set([...base, ...extra]);

const C_KEY = words(
  'auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union unsigned volatile while'
);
const C_TYPE = words(
  'bool char double float int long short signed void wchar_t size_t ssize_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t'
);
const C_LIT = words('NULL true false nullptr');

const CPP_KEY = merge(
  C_KEY,
  words(
    'alignas alignof asm bitand bitor catch class compl constexpr const_cast decltype delete dynamic_cast explicit export friend mutable namespace new noexcept not not_eq operator or or_eq private protected public reinterpret_cast static_assert static_cast template this thread_local throw try typeid typename using virtual xor xor_eq override final'
  )
);
const CPP_TYPE = merge(C_TYPE, words('auto std'));

const JAVA_KEY = words(
  'abstract assert break case catch class continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while var record sealed permits yield'
);
const JAVA_TYPE = words(
  'boolean byte char double float int long short void String Object Integer Long Double Float Boolean Character List Map Set ArrayList HashMap HashSet Optional'
);
const JAVA_LIT = words('true false null');

const JS_KEY = words(
  'async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield'
);
const JS_LIT = words('true false null undefined NaN Infinity');
const TS_KEY = merge(
  JS_KEY,
  words('abstract as asserts declare enum implements infer interface is keyof namespace private protected public readonly satisfies type')
);
const TS_TYPE = words(
  'any bigint boolean never number object string symbol unknown void Array Map Record Partial Pick Omit Promise'
);

const GO_KEY = words(
  'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'
);
const GO_TYPE = words(
  'any bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr'
);
const GO_LIT = words('true false nil iota');

const RS_KEY = words(
  'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'
);
const RS_TYPE = words(
  'bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize String Vec Option Result Box Cow Rc Arc RefCell'
);
const RS_LIT = words('true false None Some Ok Err');

const PY_KEY = words(
  'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'
);
const PY_TYPE = words('bool bytearray bytes complex dict float frozenset int list object set str tuple type');
const PY_LIT = words('False None True self cls NotImplemented Ellipsis');

const RB_KEY = words(
  'alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return super then undef unless until when while yield'
);
const RB_LIT = words('nil true false self');

const PHP_KEY = words(
  'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield'
);
const PHP_LIT = words('true false null TRUE FALSE NULL');

const LUA_KEY = words(
  'and break do else elseif end false for function goto if in local nil not or repeat return then true until while'
);
const LUA_LIT = words('true false nil');

const SH_KEY = words(
  'if then else elif fi for while until do done case esac function in select time export local readonly declare unset shift set return break continue eval exec source alias echo cd exit printf read test trap wait'
);
const SH_LIT = words('true false');

const PS_KEY = words(
  'begin break catch class continue data define do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using var while'
);

const BAT_KEY = words(
  'call cd cls copy del dir echo else errorlevel exist exit for goto if in md mkdir move not pause rem ren rename rmdir set shift start type'
);

const ASM_KEY = words(
  'mov add sub mul imul div idiv inc dec cmp test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call ret push pop lea xor not shl shr sal sar rol ror int nop org section global extern db dw dd dq equ times rep'
);
const ASM_TYPE = words(
  'eax ebx ecx edx esi edi esp ebp rax rbx rcx rdx rsi rdi rsp rbp r8 r9 r10 r11 r12 r13 r14 r15 al ah bl bh cl ch dl dh ax bx cx dx si di sp bp'
);

const SQL_KEY = words(
  'add all alter and as asc between by case column commit constraint create delete desc distinct drop exists foreign from full group having in index inner insert into is join key left like limit not null offset on or order outer primary references right rollback select set table then trigger union unique update values view when where'
);
const SQL_TYPE = words('bigint binary bit blob boolean char date datetime decimal double float int integer json numeric real smallint text time timestamp varchar');

const BAS_KEY = words(
  'as call case const dim do double else elseif end exit for function goto if input integer let loop next on print private public redim rem resume return select shared single static step string sub then to type wend while'
);

const PAS_KEY = words(
  'and array begin case const div do downto else end file for function goto if in label mod nil not of or packed procedure program record repeat set then to type until var while with'
);
const PAS_TYPE = words('boolean byte char double integer longint real shortint string word');

const FOR_KEY = words(
  'program subroutine function module use implicit none integer real double precision complex logical character if then else elseif endif do while enddo select case endselect call contains interface allocatable parameter intent in out return stop print write read open close format'
);

const VB_KEY = words(
  'and as boolean byref byval call case const dim do double each else elseif end false for friend function if integer is like long loop me mod new next nothing not object optional or private property public redim select shared static step string sub then to true type until while with'
);

const R_KEY = words('if else repeat while function for in next break return library require');
const R_LIT = words('TRUE FALSE NULL NA NaN Inf');

const PL_KEY = words(
  'my our local sub if elsif else unless while for foreach do last next return use package require print say and or not eq ne lt gt le ge'
);

const KT_KEY = words(
  'fun val var class object interface data sealed enum if else when for while do return break continue throw try catch finally import package private public internal protected open abstract override companion init this super is as in by lazy lateinit suspend'
);
const KT_TYPE = words('Any Boolean Byte Char Double Float Int Long Short String Unit Nothing List Map Set Array');

const SWIFT_KEY = words(
  'func let var if else guard switch case default for in while repeat break continue return class struct enum protocol extension import init deinit self super throws throw try catch do as is where static public private internal fileprivate open override final lazy weak unowned mutating'
);
const SWIFT_TYPE = words('Int Double Float Bool String Character Array Dictionary Set Optional Any');

const SCALA_KEY = words(
  'def val var class object trait case match if else for while do return throw try catch finally import package extends with new this super true false null override abstract final sealed implicit lazy private protected'
);
const SCALA_TYPE = words('Int Long Double Float Boolean String Char Unit List Map Set Option Some None');

function lang(config) {
  return {
    line: [],
    block: [],
    strings: ['"', "'"],
    multi: [],
    raw: [],
    chars: false,
    hash: false,
    vars: '',
    props: [],
    keywords: new Set(),
    types: new Set(),
    literals: new Set(),
    ...config,
  };
}

const LANGS = {
  c: lang({
    line: ['//'],
    block: [['/*', '*/']],
    hash: true,
    keywords: C_KEY,
    types: C_TYPE,
    literals: C_LIT,
  }),
  cpp: lang({
    line: ['//'],
    block: [['/*', '*/']],
    hash: true,
    keywords: CPP_KEY,
    types: CPP_TYPE,
    literals: C_LIT,
  }),
  java: lang({ line: ['//'], block: [['/*', '*/']], keywords: JAVA_KEY, types: JAVA_TYPE, literals: JAVA_LIT }),
  cs: lang({
    line: ['//'],
    block: [['/*', '*/']],
    keywords: words(
      'abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly record ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile while yield get set value init partial'
    ),
    types: words(
      'bool byte char decimal double float int long object sbyte short string uint ulong ushort void Task List Dictionary HashSet'
    ),
    literals: words('true false null'),
  }),
  js: lang({
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"', "'", '`'],
    multi: ['`'],
    keywords: JS_KEY,
    types: words('Array Object String Number Boolean Promise Map Set Date RegExp Error JSON Math'),
    literals: JS_LIT,
  }),
  jsx: lang({
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"', "'", '`'],
    multi: ['`'],
    keywords: JS_KEY,
    types: words('Array Object String Number Boolean Promise Map Set Date RegExp Error JSON Math'),
    literals: JS_LIT,
  }),
  ts: lang({
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"', "'", '`'],
    multi: ['`'],
    keywords: TS_KEY,
    types: TS_TYPE,
    literals: JS_LIT,
  }),
  tsx: lang({
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"', "'", '`'],
    multi: ['`'],
    keywords: TS_KEY,
    types: TS_TYPE,
    literals: JS_LIT,
  }),
  py: lang({
    line: ['#'],
    strings: ['"""', "'''", '"', "'"],
    multi: ['"""', "'''"],
    keywords: PY_KEY,
    types: PY_TYPE,
    literals: PY_LIT,
  }),
  rb: lang({
    line: ['#'],
    strings: ['"', "'"],
    vars: '@',
    keywords: RB_KEY,
    types: words('Array Hash String Integer Float Symbol Range Proc'),
    literals: RB_LIT,
  }),
  php: lang({
    line: ['//', '#'],
    block: [['/*', '*/']],
    vars: '$',
    keywords: PHP_KEY,
    types: words('array bool float int iterable object string mixed void null'),
    literals: PHP_LIT,
  }),
  go: lang({ line: ['//'], block: [['/*', '*/']], keywords: GO_KEY, types: GO_TYPE, literals: GO_LIT }),
  rs: lang({
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"'],
    chars: true,
    keywords: RS_KEY,
    types: RS_TYPE,
    literals: RS_LIT,
  }),
  kt: lang({ line: ['//'], block: [['/*', '*/']], strings: ['"""', '"', "'"], multi: ['"""'], keywords: KT_KEY, types: KT_TYPE, literals: words('true false null') }),
  swift: lang({ line: ['//'], block: [['/*', '*/']], strings: ['"""', '"'], multi: ['"""'], keywords: SWIFT_KEY, types: SWIFT_TYPE, literals: words('true false nil') }),
  scala: lang({ line: ['//'], block: [['/*', '*/']], keywords: SCALA_KEY, types: SCALA_TYPE, literals: words('true false null') }),
  lua: lang({
    line: ['--'],
    block: [['--[[', ']]']],
    strings: ['"', "'", '[['],
    multi: ['[['],
    keywords: LUA_KEY,
    literals: LUA_LIT,
  }),
  sh: lang({ line: ['#'], strings: ['"', "'"], raw: ["'"], vars: '$', keywords: SH_KEY, literals: SH_LIT }),
  ps: lang({ line: ['#'], strings: ['"', "'"], multi: ['"'], vars: '$', keywords: PS_KEY, literals: words('$true $false $null') }),
  bat: lang({ line: ['::'], strings: ['"'], vars: '$', keywords: BAT_KEY }),
  asm: lang({ line: [';'], strings: ['"', "'"], keywords: ASM_KEY, types: ASM_TYPE }),
  sql: lang({ line: ['--'], block: [['/*', '*/']], keywords: SQL_KEY, types: SQL_TYPE, literals: words('null true false') }),
  basic: lang({ line: ["'"], strings: ['"'], keywords: BAS_KEY }),
  pas: lang({ line: ['//'], block: [['{', '}'], ['(*', '*)']], keywords: PAS_KEY, types: PAS_TYPE, literals: words('nil true false') }),
  fortran: lang({ line: ['!'], strings: ['"', "'"], keywords: FOR_KEY, literals: words('.true. .false.') }),
  vb: lang({ line: ["'"], strings: ['"'], keywords: VB_KEY, literals: words('true false nothing') }),
  r: lang({ line: ['#'], strings: ['"', "'"], keywords: R_KEY, literals: R_LIT }),
  pl: lang({ line: ['#'], strings: ['"', "'"], keywords: PL_KEY, vars: '$@' }),
  css: lang({
    block: [['/*', '*/']],
    strings: ['"', "'"],
    props: [':'],
    keywords: words('important from to and not only screen print'),
  }),
  json: lang({ line: ['//'], block: [['/*', '*/']], strings: ['"'], literals: words('true false null') }),
  ini: lang({ line: ['#', ';'], strings: ['"', "'"], props: ['=', ':'], literals: words('true false yes no on off') }),
  yaml: lang({ line: ['#'], strings: ['"', "'"], props: [':'], literals: words('true false yes no on off null') }),
  markup: lang({ markup: true }),
};

const BY_EXT = {
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  'c++': 'cpp',
  hpp: 'cpp',
  hxx: 'cpp',
  hh: 'cpp',
  'h++': 'cpp',
  inl: 'cpp',
  ipp: 'cpp',
  m: 'cpp',
  mm: 'cpp',
  asm: 'asm',
  s: 'asm',
  bas: 'basic',
  bi: 'basic',
  frm: 'basic',
  cls: 'basic',
  sql: 'sql',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'jsx',
  ts: 'ts',
  tsx: 'tsx',
  mts: 'ts',
  cts: 'ts',
  html: 'markup',
  htm: 'markup',
  xhtml: 'markup',
  shtml: 'markup',
  xml: 'markup',
  svg: 'markup',
  vue: 'markup',
  svelte: 'markup',
  astro: 'markup',
  css: 'css',
  scss: 'css',
  sass: 'css',
  less: 'css',
  py: 'py',
  rs: 'rs',
  go: 'go',
  java: 'java',
  cs: 'cs',
  rb: 'rb',
  php: 'php',
  lua: 'lua',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  ps1: 'ps',
  psm1: 'ps',
  bat: 'bat',
  cmd: 'bat',
  kt: 'kt',
  kts: 'kt',
  swift: 'swift',
  scala: 'scala',
  r: 'r',
  pl: 'pl',
  pm: 'pl',
  pas: 'pas',
  pp: 'pas',
  f: 'fortran',
  f90: 'fortran',
  f95: 'fortran',
  for: 'fortran',
  vb: 'vb',
  vbs: 'vb',
  json: 'json',
  jsonc: 'json',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  yaml: 'yaml',
  yml: 'yaml',
};

const NUM_RE = /0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/y;
const IDENT_RE = /[A-Za-z_$@][A-Za-z0-9_$@]*/y;

function span(cls, text) {
  return `<span class="tok-${cls}">${esc(text)}</span>`;
}

function scanString(source, start, quote, config, out) {
  const n = source.length;
  const multiline = config.multi.includes(quote);
  const raw = config.raw.includes(quote);
  let i = start + quote.length;
  while (i < n) {
    const ch = source[i];
    if (!raw && ch === '\\') {
      i += 2;
      continue;
    }
    if (source.startsWith(quote, i)) {
      i += quote.length;
      out.push(span('str', source.slice(start, i)));
      return i;
    }
    if (ch === '\n' && !multiline) {
      out.push(span('str', source.slice(start, i)));
      return i;
    }
    i += 1;
  }
  out.push(span('str', source.slice(start)));
  return n;
}

function highlightMarkup(source) {
  const out = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      const stop = end < 0 ? n : end + 3;
      out.push(span('com', source.slice(i, stop)));
      i = stop;
      continue;
    }
    if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9);
      const stop = end < 0 ? n : end + 3;
      out.push(span('meta', source.slice(i, stop)));
      i = stop;
      continue;
    }
    if (source.startsWith('<!', i)) {
      const end = source.indexOf('>', i);
      const stop = end < 0 ? n : end + 1;
      out.push(span('meta', source.slice(i, stop)));
      i = stop;
      continue;
    }
    if (source[i] === '<') {
      const tag = /<\/?([A-Za-z][\w:.-]*)/y;
      tag.lastIndex = i;
      const hit = tag.exec(source);
      if (hit) {
        out.push(esc(hit[0].slice(0, hit[0].length - hit[1].length)));
        out.push(span('tag', hit[1]));
        i += hit[0].length;
        while (i < n && source[i] !== '>') {
          const ch = source[i];
          if (ch === '"' || ch === "'") {
            i = scanString(source, i, ch, { multi: [], raw: [] }, out);
            continue;
          }
          const attr = /[A-Za-z_:@][\w:.-]*/y;
          attr.lastIndex = i;
          const name = attr.exec(source);
          if (name) {
            out.push(span('attr', name[0]));
            i += name[0].length;
            continue;
          }
          out.push(esc(ch));
          i += 1;
        }
        if (i < n) {
          out.push(esc('>'));
          i += 1;
        }
        continue;
      }
    }
    let next = source.indexOf('<', i);
    if (next <= i) next = i + 1;
    out.push(esc(source.slice(i, next)));
    i = next;
  }
  return out.join('');
}

export function highlightCode(source, ext) {
  if (typeof source !== 'string' || !source) return null;
  const config = LANGS[BY_EXT[String(ext || '').toLowerCase()]];
  if (!config) return null;
  if (config.markup) return highlightMarkup(source);

  const out = [];
  let plain = '';
  const flush = () => {
    if (plain) {
      out.push(esc(plain));
      plain = '';
    }
  };
  const n = source.length;
  let i = 0;
  while (i < n) {
    const ch = source[i];

    const lineMark = config.line.find((mark) => source.startsWith(mark, i));
    if (lineMark) {
      flush();
      let end = source.indexOf('\n', i);
      if (end < 0) end = n;
      out.push(span('com', source.slice(i, end)));
      i = end;
      continue;
    }

    const blockMark = config.block.find(([open]) => source.startsWith(open, i));
    if (blockMark) {
      flush();
      const close = source.indexOf(blockMark[1], i + blockMark[0].length);
      const end = close < 0 ? n : close + blockMark[1].length;
      out.push(span('com', source.slice(i, end)));
      i = end;
      continue;
    }

    if (config.hash && ch === '#') {
      let lineStart = i - 1;
      while (lineStart >= 0 && (source[lineStart] === ' ' || source[lineStart] === '\t')) lineStart -= 1;
      if (lineStart < 0 || source[lineStart] === '\n') {
        const directive = /#[ \t]*[A-Za-z_]+/y;
        directive.lastIndex = i;
        const hit = directive.exec(source);
        if (hit) {
          flush();
          out.push(span('meta', hit[0]));
          i += hit[0].length;
          continue;
        }
      }
    }

    const quote = config.strings.find((mark) => source.startsWith(mark, i));
    if (quote) {
      flush();
      i = scanString(source, i, quote, config, out);
      continue;
    }

    if (config.chars && ch === "'") {
      const char = /'(?:\\.|[^\\'\n])'/y;
      char.lastIndex = i;
      const hit = char.exec(source);
      if (hit) {
        flush();
        out.push(span('str', hit[0]));
        i += hit[0].length;
        continue;
      }
    }

    if (ch >= '0' && ch <= '9') {
      const prev = source[i - 1];
      if (!prev || !/[\w$]/.test(prev)) {
        NUM_RE.lastIndex = i;
        const hit = NUM_RE.exec(source);
        if (hit) {
          flush();
          out.push(span('num', hit[0]));
          i += hit[0].length;
          continue;
        }
      }
    }

    if (/[A-Za-z_$@]/.test(ch)) {
      IDENT_RE.lastIndex = i;
      const hit = IDENT_RE.exec(source);
      if (hit) {
        const word = hit[0];
        flush();
        let look = i + word.length;
        while (look < n && (source[look] === ' ' || source[look] === '\t')) look += 1;
        const next = source[look] || '';
        let cls = '';
        if (config.literals.has(word)) cls = 'lit';
        else if (config.props.length && config.props.includes(next)) cls = 'attr';
        else if (config.types.has(word)) cls = 'type';
        else if (config.keywords.has(word)) cls = 'key';
        else if (config.vars && (word[0] === '$' || config.vars.includes(word[0]))) cls = 'var';
        else if (word[0] === '@') cls = 'meta';
        else if (next === '(') cls = 'fn';
        if (cls) out.push(span(cls, word));
        else plain += word;
        i += word.length;
        continue;
      }
    }

    plain += ch;
    i += 1;
  }
  flush();
  return out.join('');
}
