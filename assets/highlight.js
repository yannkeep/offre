/*!
 * highlight.js — coloration syntaxique maison, sans dépendance.
 *
 * Approche : une seule passe de tokenisation par langage, décrite par une liste
 * ordonnée de règles (regex ancrées). Pas de rétro-référencement, pas de DOM :
 * la sortie est du HTML échappé avec des <span class="tok-*">.
 *
 * API : HL.highlight(code, lang) -> html
 *       HL.languages -> liste des identifiants reconnus
 */
(function (global) {
  'use strict';

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ESC[c]; }); }

  function words(list) {
    return new RegExp('^(?:' + list.trim().split(/\s+/).join('|') + ')\\b');
  }

  var C_NUM = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)[a-zA-Z]*/;

  var JS_KW = 'as async await break case catch class const continue debugger default delete do else export ' +
    'extends finally for from function get if implements import in instanceof interface let new of package ' +
    'private protected public return set static super switch this throw try typeof var void while with yield';
  var JS_LIT = 'true false null undefined NaN Infinity globalThis';
  var JS_BUILTIN = 'Array Boolean Date Error Function JSON Map Math Number Object Promise Proxy Reflect RegExp ' +
    'Set String Symbol WeakMap WeakSet console document window fetch localStorage sessionStorage navigator ' +
    'require module exports process Buffer setTimeout setInterval clearTimeout clearInterval structuredClone';

  var PY_KW = 'and as assert async await break class continue def del elif else except finally for from global ' +
    'if import in is lambda nonlocal not or pass raise return try while with yield match case';
  var PY_LIT = 'True False None self cls';
  var PY_BUILTIN = 'abs all any bool bytes dict enumerate filter float format frozenset getattr hasattr int ' +
    'isinstance len list map max min next object open print range repr reversed round set setattr sorted str ' +
    'sum super tuple type zip';

  var SH_KW = 'if then else elif fi for while until do done case esac function select in return break continue ' +
    'local export readonly declare source alias unset trap shift eval exec set';
  var SH_CMD = 'echo cd ls cp mv rm mkdir rmdir touch cat head tail grep sed awk find sort uniq cut tr wc ' +
    'chmod chown ln tar zip unzip curl wget git npm npx node python python3 pip make docker kubectl ssh scp ' +
    'sudo apt yarn pnpm deno bun jq xargs printf test';

  var SQL_KW = 'SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE ALTER DROP INDEX VIEW JOIN ' +
    'LEFT RIGHT INNER OUTER FULL CROSS ON GROUP BY ORDER HAVING LIMIT OFFSET UNION ALL DISTINCT AS AND OR NOT ' +
    'NULL IS IN BETWEEN LIKE EXISTS CASE WHEN THEN ELSE END PRIMARY KEY FOREIGN REFERENCES DEFAULT UNIQUE ' +
    'CONSTRAINT CASCADE WITH RETURNING TRUNCATE BEGIN COMMIT ROLLBACK TRANSACTION';

  var CSS_UNITS = /^-?(?:\d+\.?\d*|\.\d+)(?:px|em|rem|ex|ch|vw|vh|vmin|vmax|%|s|ms|deg|rad|turn|fr|pt|cm|mm|in|dpi)?\b/;

  // Chaque règle : [nom de classe, regex ancrée en ^]
  var GRAMMARS = {
    javascript: [
      ['comment', /^\/\/[^\n]*/],
      ['comment', /^\/\*[\s\S]*?(?:\*\/|$)/],
      ['string', /^`(?:\\[\s\S]|\$\{[^}]*\}|[^\\`])*`?/],
      ['string', /^"(?:\\[\s\S]|[^\\"\n])*"?/],
      ['string', /^'(?:\\[\s\S]|[^\\'\n])*'?/],
      ['regexp', /^\/(?![*\/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\/\\\n])+\/[gimsuyd]*/],
      ['number', C_NUM],
      ['literal', words(JS_LIT)],
      ['keyword', words(JS_KW)],
      ['builtin', words(JS_BUILTIN)],
      ['function', /^[A-Za-z_$][\w$]*(?=\s*\()/],
      ['property', /^(?<=\.)[A-Za-z_$][\w$]*/],
      ['class', /^[A-Z][\w$]*/],
      ['operator', /^(?:=>|\.{3}|[+\-*/%&|^!~?:=<>]+)/],
      ['punct', /^[{}()\[\];,.]/]
    ],
    typescript: null, // alias, rempli plus bas
    json: [
      ['property', /^"(?:\\.|[^\\"])*"(?=\s*:)/],
      ['string', /^"(?:\\.|[^\\"])*"/],
      ['number', C_NUM],
      ['literal', /^(?:true|false|null)\b/],
      ['punct', /^[{}\[\],:]/]
    ],
    css: [
      ['comment', /^\/\*[\s\S]*?(?:\*\/|$)/],
      ['string', /^"(?:\\.|[^\\"\n])*"|^'(?:\\.|[^\\'\n])*'/],
      ['keyword', /^@[\w-]+/],
      ['function', /^[\w-]+(?=\()/],
      ['number', CSS_UNITS],
      ['literal', /^#[0-9a-fA-F]{3,8}\b/],
      ['variable', /^--[\w-]+/],
      ['selector', /^(?:::?[a-zA-Z-]+|\.[-\w]+|#[-\w]+)/],
      ['property', /^[-a-zA-Z]+(?=\s*:)/],
      ['punct', /^[{}();:,]/]
    ],
    html: [
      ['comment', /^<!--[\s\S]*?(?:-->|$)/],
      ['doctype', /^<!DOCTYPE[^>]*>/i],
      ['tag', /^<\/?[a-zA-Z][\w-]*/],
      ['string', /^"(?:[^"\\]|\\.)*"|^'(?:[^'\\]|\\.)*'/],
      ['attr', /^[a-zA-Z-:@][\w-:.]*(?=\s*=)/],
      ['punct', /^\/?>/],
      ['entity', /^&[#\w]+;/]
    ],
    python: [
      ['comment', /^#[^\n]*/],
      ['string', /^(?:[rRbBuUfF]{0,2})(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))/],
      ['string', /^(?:[rRbBuUfF]{0,2})(?:"(?:\\.|[^\\"\n])*"?|'(?:\\.|[^\\'\n])*'?)/],
      ['decorator', /^@[\w.]+/],
      ['number', C_NUM],
      ['literal', words(PY_LIT)],
      ['keyword', words(PY_KW)],
      ['builtin', words(PY_BUILTIN)],
      ['function', /^[A-Za-z_]\w*(?=\s*\()/],
      ['class', /^[A-Z]\w*/],
      ['operator', /^(?:\*\*|\/\/|[+\-*/%&|^!~<>=:]+)/],
      ['punct', /^[{}()\[\];,.]/]
    ],
    bash: [
      ['comment', /^#[^\n]*/],
      ['string', /^"(?:\\[\s\S]|[^\\"])*"?/],
      ['string', /^'[^']*'?/],
      ['variable', /^\$(?:\{[^}]*\}|[\w@#?*!$-]+)/],
      ['operator', /^(?:&&|\|\||[|<>&;]|\d?>>?)/],
      ['keyword', words(SH_KW)],
      ['builtin', words(SH_CMD)],
      ['flag', /^(?:^|(?<=\s))--?[\w-]+/],
      ['number', /^\b\d+\b/]
    ],
    sql: [
      ['comment', /^--[^\n]*|^\/\*[\s\S]*?(?:\*\/|$)/],
      ['string', /^'(?:''|[^'])*'?/],
      ['string', /^"(?:""|[^"])*"?/],
      ['keyword', new RegExp('^(?:' + SQL_KW.trim().split(/\s+/).join('|') + ')\\b', 'i')],
      ['function', /^[A-Za-z_]\w*(?=\s*\()/],
      ['number', C_NUM],
      ['operator', /^(?:<>|[=<>+\-*/%!]+)/],
      ['punct', /^[(),.;]/]
    ],
    diff: [
      ['diff-meta', /^(?:diff|index|---|\+\+\+)[^\n]*/],
      ['diff-hunk', /^@@[^\n]*@@/],
      ['diff-add', /^\+[^\n]*/],
      ['diff-del', /^-[^\n]*/]
    ],
    yaml: [
      ['comment', /^#[^\n]*/],
      ['property', /^[ \t]*[-\w.$/]+(?=\s*:)/],
      ['string', /^"(?:\\.|[^\\"])*"|^'(?:''|[^'])*'/],
      ['literal', /^\b(?:true|false|null|yes|no|on|off)\b/i],
      ['number', C_NUM],
      ['punct', /^[-:>|&*\[\]{},]/]
    ],
    markdown: [
      ['keyword', /^#{1,6}[ \t][^\n]*/],
      ['string', /^```[\s\S]*?(?:```|$)|^`[^`\n]+`/],
      ['bold', /^\*\*[^*\n]+\*\*|^__[^_\n]+__/],
      ['italic', /^\*[^*\n]+\*|^_[^_\n]+_/],
      ['link', /^!?\[[^\]\n]*\]\([^)\n]*\)/],
      ['comment', /^>[^\n]*/],
      ['punct', /^[-*+](?=\s)|^\d+\.(?=\s)/]
    ]
  };

  GRAMMARS.typescript = GRAMMARS.javascript;

  var ALIASES = {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
    ts: 'typescript', tsx: 'typescript',
    sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', terminal: 'bash',
    py: 'python', python3: 'python',
    htm: 'html', xml: 'html', svg: 'html', vue: 'html',
    scss: 'css', sass: 'css', less: 'css',
    yml: 'yaml', md: 'markdown', patch: 'diff',
    postgres: 'sql', postgresql: 'sql', mysql: 'sql', sqlite: 'sql',
    'c++': 'javascript', c: 'javascript', java: 'javascript', go: 'javascript',
    rust: 'javascript', rs: 'javascript', php: 'javascript', swift: 'javascript',
    kotlin: 'javascript', dart: 'javascript', scala: 'javascript', cs: 'javascript',
    csharp: 'javascript'
  };

  // Les grammaires sont écrites avec des regex ancrées en `^`. On les recompile
  // en regex « collantes » (flag y) pour pouvoir avancer dans la chaîne source
  // sans la découper — indispensable pour que les rétro-assertions fonctionnent.
  var COMPILED = Object.create(null);

  function compile(name) {
    if (COMPILED[name]) return COMPILED[name];
    var rules = GRAMMARS[name];
    if (!rules) return null;
    COMPILED[name] = rules.map(function (rule) {
      var re = rule[1];
      var flags = re.flags.replace(/[gy]/g, '') + 'y';
      return [rule[0], new RegExp(re.source.replace(/^\^/, ''), flags)];
    });
    return COMPILED[name];
  }

  var NEUTRAL = /[^\s\w]|[\w]+|\s+/y;

  function highlight(code, lang) {
    var key = String(lang || '').toLowerCase();
    var name = ALIASES[key] || key;
    var rules = compile(name);
    if (!rules) return esc(code);

    // Les grammaires « par ligne » (diff) se traitent ligne à ligne.
    if (name === 'diff') {
      return code.split('\n').map(function (line) {
        for (var r = 0; r < rules.length; r++) {
          rules[r][1].lastIndex = 0;
          var m = rules[r][1].exec(line);
          if (m && m[0].length === line.length) {
            return '<span class="tok-' + rules[r][0] + '">' + esc(line) + '</span>';
          }
        }
        return esc(line);
      }).join('\n');
    }

    var out = '';
    var i = 0;
    var n = code.length;
    var guard = 0;

    while (i < n) {
      if (++guard > 200000) { out += esc(code.slice(i)); break; }
      var matched = false;

      for (var r = 0; r < rules.length; r++) {
        var re = rules[r][1];
        re.lastIndex = i;
        var m;
        try { m = re.exec(code); } catch (e) { m = null; }
        if (m && m[0].length) {
          out += '<span class="tok-' + rules[r][0] + '">' + esc(m[0]) + '</span>';
          i += m[0].length;
          matched = true;
          break;
        }
      }

      if (!matched) {
        NEUTRAL.lastIndex = i;
        var plain = NEUTRAL.exec(code);
        var chunk = plain ? plain[0] : code[i];
        out += esc(chunk);
        i += chunk.length;
      }
    }
    return out;
  }

  global.HL = {
    highlight: highlight,
    languages: Object.keys(GRAMMARS).concat(Object.keys(ALIASES)).sort(),
    supports: function (lang) {
      var k = String(lang || '').toLowerCase();
      return !!GRAMMARS[ALIASES[k] || k];
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = global.HL;
})(typeof window !== 'undefined' ? window : globalThis);
