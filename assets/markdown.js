/*!
 * markdown.js — moteur Markdown maison, sans dépendance.
 * CommonMark (sous-ensemble large) + extensions GFM.
 *
 * Couvre : frontmatter, titres ATX/setext, code clôturé et indenté, listes
 * imbriquées (à puces, ordonnées, tâches), citations imbriquées, tableaux avec
 * alignement, filets, liens et images, liens de référence, autoliens, notes de
 * bas de page, texte barré, surlignage, HTML brut assaini.
 *
 * API : MD.render(src, opts) -> { html, toc, footnotes }
 *       MD.escape(str)
 *       MD.sanitize(html)
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Utilitaires
   * ------------------------------------------------------------------ */

  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; });
  }

  // N'échappe que ce qui n'est pas déjà une entité valide (utile hors code).
  function escText(s) {
    return String(s == null ? '' : s)
      .replace(/&(?![#\w]+;)/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function unescapeMd(s) {
    return s.replace(/\\([\\`*_{}\[\]()#+\-.!>~|"'$])/g, '$1');
  }

  function expandTabs(line) {
    // Tabulation = 4 colonnes, en tenant compte de la position.
    var out = '', col = 0;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === '\t') {
        var n = 4 - (col % 4);
        out += new Array(n + 1).join(' ');
        col += n;
      } else {
        out += ch;
        col++;
      }
    }
    return out;
  }

  function indentOf(line) {
    var n = 0;
    while (n < line.length && line[n] === ' ') n++;
    return n;
  }

  function slugify(text, used) {
    var base = String(text)
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/<[^>]*>/g, '')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-');
    if (!base) base = 'section';
    var slug = base, i = 2;
    while (used[slug]) slug = base + '-' + i++;
    used[slug] = true;
    return slug;
  }

  function safeUrl(url) {
    var u = String(url || '').trim().replace(/[\u0000-\u0020]/g, '');
    // Neutralise javascript:, data: (sauf images gérées à part), vbscript:
    var scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u);
    if (scheme) {
      var s = scheme[1].toLowerCase();
      if (s !== 'http' && s !== 'https' && s !== 'mailto' && s !== 'tel' && s !== 'ftp') return '';
    }
    return u;
  }

  function safeImgUrl(url) {
    var u = String(url || '').trim().replace(/[\u0000-\u0020]/g, '');
    if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(u)) return u;
    return safeUrl(u);
  }

  /* ------------------------------------------------------------------ *
   * Assainissement du HTML brut (allowlist, via DOMParser quand dispo)
   * ------------------------------------------------------------------ */

  var ALLOWED_TAGS = ('a abbr b blockquote br caption code col colgroup dd del details div dl dt em figcaption ' +
    'figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p pre q s samp section small span strong sub summary ' +
    'sup table tbody td tfoot th thead tr u ul video source audio time picture').split(' ');

  var ALLOWED_ATTRS = ('href src alt title class id colspan rowspan align width height start type reversed ' +
    'datetime open controls loop muted poster srcset sizes lang dir').split(' ');

  function sanitize(html) {
    if (typeof DOMParser === 'undefined') {
      // Repli côté Node : on échappe tout.
      return esc(html);
    }
    var doc = new DOMParser().parseFromString('<div id="__root">' + html + '</div>', 'text/html');
    var root = doc.getElementById('__root');
    if (!root) return '';
    var walker = doc.createTreeWalker(root, 1 /* ELEMENT */, null);
    var toUnwrap = [], toDrop = [], node;
    while ((node = walker.nextNode())) {
      var tag = node.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' ||
          tag === 'embed' || tag === 'form' || tag === 'input' || tag === 'button' || tag === 'link' ||
          tag === 'meta' || tag === 'base') {
        toDrop.push(node);
        continue;
      }
      if (ALLOWED_TAGS.indexOf(tag) === -1) { toUnwrap.push(node); continue; }
      for (var i = node.attributes.length - 1; i >= 0; i--) {
        var attr = node.attributes[i];
        var name = attr.name.toLowerCase();
        if (name.indexOf('on') === 0 || ALLOWED_ATTRS.indexOf(name) === -1) {
          node.removeAttribute(attr.name);
          continue;
        }
        if (name === 'href') {
          var h = safeUrl(attr.value);
          if (!h) node.removeAttribute('href'); else node.setAttribute('href', h);
        } else if (name === 'src' || name === 'poster' || name === 'srcset') {
          var s = safeImgUrl(attr.value);
          if (!s) node.removeAttribute(attr.name); else node.setAttribute(attr.name, s);
        }
      }
      if (tag === 'a' && node.getAttribute('href') && /^https?:/i.test(node.getAttribute('href'))) {
        node.setAttribute('rel', 'noopener noreferrer');
        node.setAttribute('target', '_blank');
      }
    }
    toDrop.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    toUnwrap.forEach(function (n) {
      if (!n.parentNode) return;
      while (n.firstChild) n.parentNode.insertBefore(n.firstChild, n);
      n.parentNode.removeChild(n);
    });
    return root.innerHTML;
  }

  /* ------------------------------------------------------------------ *
   * Analyse en ligne
   * ------------------------------------------------------------------ */

  function Inline(ctx) { this.ctx = ctx; }

  Inline.prototype.parse = function (src) {
    var ctx = this.ctx;
    var out = '';
    var i = 0;
    var len = src.length;

    while (i < len) {
      var ch = src[i];

      // Échappement
      if (ch === '\\' && i + 1 < len && /[\\`*_{}\[\]()#+\-.!>~|"'$]/.test(src[i + 1])) {
        out += esc(src[i + 1]); i += 2; continue;
      }

      // Retour à la ligne forcé
      if (ch === '\n') {
        out += ctx.breaks ? '<br>\n' : '\n'; i++; continue;
      }
      if (ch === ' ' && /^ {2,}\n/.test(src.slice(i))) {
        var nl = src.indexOf('\n', i);
        out += '<br>\n'; i = nl + 1; continue;
      }

      // Code en ligne
      if (ch === '`') {
        var m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(src.slice(i));
        if (m) {
          var code = m[2].replace(/\n/g, ' ');
          if (/^ .* $/.test(code) && /\S/.test(code)) code = code.slice(1, -1);
          out += '<code>' + esc(code) + '</code>';
          i += m[0].length; continue;
        }
      }

      // Formule mathématique en ligne : $...$ (rendue littéralement, en <code class="math">)
      if (ch === '$' && ctx.math) {
        var mm = /^\$(?!\s)((?:[^$\\\n]|\\.)+?)(?<!\s)\$/.exec(src.slice(i));
        if (mm) { out += '<code class="math">' + esc(mm[1]) + '</code>'; i += mm[0].length; continue; }
      }

      // Autolien <https://...> ou <mail@ex.com>
      if (ch === '<') {
        var a = /^<([a-z][a-z0-9+.-]{1,31}:[^<>\s]*)>/i.exec(src.slice(i));
        if (a) {
          var au = safeUrl(a[1]);
          out += au ? '<a href="' + esc(au) + '" rel="noopener noreferrer" target="_blank">' + esc(a[1]) + '</a>' : esc(a[0]);
          i += a[0].length; continue;
        }
        var em = /^<([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/.exec(src.slice(i));
        if (em) {
          out += '<a href="mailto:' + esc(em[1]) + '">' + esc(em[1]) + '</a>';
          i += em[0].length; continue;
        }
        // HTML en ligne : collecté brut, assaini en fin de rendu
        var tag = /^<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*?)?\/?>|^<!--[\s\S]*?-->/.exec(src.slice(i));
        if (tag && ctx.html) { out += ctx.holdHtml(tag[0]); i += tag[0].length; continue; }
      }

      // Image
      if (ch === '!' && src[i + 1] === '[') {
        var img = this.link(src.slice(i + 1), true);
        if (img) { out += img.html; i += img.length + 1; continue; }
      }

      // Note de bas de page [^id]
      if (ch === '[' && src[i + 1] === '^') {
        var fn = /^\[\^([^\]\s]+)\]/.exec(src.slice(i));
        if (fn && ctx.footnotes[fn[1]]) {
          var note = ctx.footnotes[fn[1]];
          note.refs = (note.refs || 0) + 1;
          if (!note.index) { note.index = ++ctx.footnoteCount; ctx.footnoteOrder.push(fn[1]); }
          out += '<sup class="md-fnref" id="fnref-' + esc(note.index) + '">' +
                 '<a href="#fn-' + esc(note.index) + '" aria-label="Note ' + note.index + '">' + note.index + '</a></sup>';
          i += fn[0].length; continue;
        }
      }

      // Lien
      if (ch === '[') {
        var lk = this.link(src.slice(i), false);
        if (lk) { out += lk.html; i += lk.length; continue; }
      }

      // Emphase forte / légère / barré / surligné
      if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
        var d = this.delim(src, i);
        if (d) { out += d.html; i += d.length; continue; }
      }

      // Entité HTML déjà écrite : on la laisse telle quelle.
      if (ch === '&') {
        var ent = /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/.exec(src.slice(i));
        if (ent) { out += ent[0]; i += ent[0].length; continue; }
        out += '&amp;'; i++; continue;
      }

      // URL nue
      if ((ch === 'h' || ch === 'w') && ctx.linkify) {
        var bare = /^(https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]|www\.[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}])/.exec(src.slice(i));
        if (bare && (i === 0 || /[\s(>]/.test(src[i - 1]))) {
          var href = bare[1][0] === 'w' ? 'https://' + bare[1] : bare[1];
          out += '<a href="' + esc(href) + '" rel="noopener noreferrer" target="_blank">' + esc(bare[1]) + '</a>';
          i += bare[1].length; continue;
        }
      }

      out += escText(ch);
      i++;
    }
    return out;
  };

  // Trouve le crochet fermant en tenant compte de l'imbrication.
  function matchBracket(s, open, close) {
    var depth = 0;
    for (var i = 0; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '`') { // ignore le code en ligne
        var m = /^(`+)[\s\S]*?\1/.exec(s.slice(i));
        if (m) { i += m[0].length - 1; continue; }
      }
      if (s[i] === open) depth++;
      else if (s[i] === close) { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  Inline.prototype.link = function (s, isImage) {
    if (s[0] !== '[') return null;
    var close = matchBracket(s, '[', ']');
    if (close === -1) return null;
    var label = s.slice(1, close);
    var rest = s.slice(close + 1);
    var href = null, title = '', consumed = close + 1;

    if (rest[0] === '(') {
      var pClose = matchBracket(rest, '(', ')');
      if (pClose === -1) return null;
      var inner = rest.slice(1, pClose).trim();
      var tm = /^(<[^>]*>|[^\s]*?)(?:\s+["'(]([\s\S]*)["')])?$/.exec(inner);
      if (!tm) return null;
      href = tm[1].replace(/^<|>$/g, '');
      title = tm[2] || '';
      consumed += pClose + 1;
    } else {
      var rm = /^\s?\[([^\]]*)\]/.exec(rest);
      var key = (rm ? (rm[1] || label) : label).toLowerCase().replace(/\s+/g, ' ').trim();
      var def = this.ctx.refs[key];
      if (!def) return null;
      href = def.href; title = def.title || '';
      if (rm) consumed += rm[0].length;
    }

    var titleAttr = title ? ' title="' + esc(unescapeMd(title)) + '"' : '';
    if (isImage) {
      var iu = safeImgUrl(unescapeMd(href));
      if (!iu) return null;
      return {
        html: '<img src="' + esc(iu) + '" alt="' + esc(unescapeMd(label.replace(/<[^>]*>/g, ''))) + '"' + titleAttr + ' loading="lazy" decoding="async">',
        length: consumed
      };
    }
    var hu = safeUrl(unescapeMd(href));
    if (!hu) return null;
    var ext = /^https?:/i.test(hu) ? ' rel="noopener noreferrer" target="_blank"' : '';
    return { html: '<a href="' + esc(hu) + '"' + titleAttr + ext + '>' + this.parse(label) + '</a>', length: consumed };
  };

  Inline.prototype.delim = function (src, i) {
    var ch = src[i];
    var slice = src.slice(i);
    var m, tag, inner;

    if (ch === '~') {
      m = /^~~(?=\S)([\s\S]*?\S)~~/.exec(slice);
      if (m) return { html: '<del>' + this.parse(m[1]) + '</del>', length: m[0].length };
      return null;
    }
    if (ch === '=') {
      m = /^==(?=\S)([\s\S]*?\S)==/.exec(slice);
      if (m) return { html: '<mark>' + this.parse(m[1]) + '</mark>', length: m[0].length };
      return null;
    }

    var run = /^(\*{1,3}|_{1,3})/.exec(slice)[1];
    var next = slice[run.length];
    if (next === undefined || /\s/.test(next)) return null;
    // `_` interne à un mot ne délimite pas (snake_case).
    if (ch === '_' && i > 0 && /[\w]/.test(src[i - 1])) return null;

    var patterns = ch === '*'
      ? [[3, /^\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/, '<strong><em>', '</em></strong>'],
         [2, /^\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/, '<strong>', '</strong>'],
         [1, /^\*(?=\S)([\s\S]*?\S)\*(?!\*)/, '<em>', '</em>']]
      : [[3, /^___(?=\S)([\s\S]*?\S)___/, '<strong><em>', '</em></strong>'],
         [2, /^__(?=\S)([\s\S]*?\S)__(?!_)/, '<strong>', '</strong>'],
         [1, /^_(?=\S)([\s\S]*?\S)_(?![\w_])/, '<em>', '</em>']];

    for (var p = 0; p < patterns.length; p++) {
      if (run.length < patterns[p][0]) continue;
      m = patterns[p][1].exec(slice);
      if (m) return { html: patterns[p][2] + this.parse(m[1]) + patterns[p][3], length: m[0].length };
    }
    return null;
  };

  /* ------------------------------------------------------------------ *
   * Analyse en blocs
   * ------------------------------------------------------------------ */

  var RE = {
    fence: /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\n]*)$/,
    atx: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*(?:[ \t]#+[ \t]*)?$/,
    setext: /^ {0,3}(=+|-{2,})[ \t]*$/,
    hr: /^ {0,3}((?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/,
    quote: /^ {0,3}>[ ]?/,
    bullet: /^( {0,3})([-+*])([ \t]+|$)/,
    ordered: /^( {0,3})(\d{1,9})([.)])([ \t]+|$)/,
    tableDelim: /^ {0,3}\|?[ \t]*:?-{1,}:?[ \t]*(\|[ \t]*:?-{1,}:?[ \t]*)*\|?[ \t]*$/,
    footnoteDef: /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/,
    refDef: /^ {0,3}\[([^\^\]][^\]]*)\]:[ \t]*(<[^>]*>|\S+)[ \t]*(?:["'(]([^\n]*)["')])?[ \t]*$/,
    htmlOpen: /^ {0,3}<(?:\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:[\s/>]|$)|^ {0,3}<!--/
  };

  var HTML_BLOCK_TAGS = ('address article aside blockquote details dialog dd div dl dt fieldset figcaption figure ' +
    'footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td tfoot th thead tr ul ' +
    'video audio picture iframe script style').split(' ');

  function Parser(ctx) { this.ctx = ctx; this.inline = new Inline(ctx); }

  Parser.prototype.blocks = function (lines) {
    var out = [];
    var i = 0;
    var lastI = -1;
    var stuck = 0;

    while (i < lines.length) {
      // Garde-fou : aucune branche ne doit laisser `i` sur place.
      if (i === lastI) {
        if (++stuck > 1) { out.push('<p>' + this.inline.parse(lines[i]) + '</p>'); i++; stuck = 0; continue; }
      } else { lastI = i; stuck = 0; }

      var line = lines[i];

      if (!line.trim()) { i++; continue; }

      // -- code clôturé --------------------------------------------------
      var m = RE.fence.exec(line);
      if (m) {
        var fence = m[1], info = (m[2] || '').trim();
        var body = [];
        i++;
        while (i < lines.length && !new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}[ \t]*$').test(lines[i])) {
          body.push(lines[i]); i++;
        }
        i++; // ligne de fermeture
        out.push(this.codeBlock(body.join('\n'), info));
        continue;
      }

      // -- titre ATX -----------------------------------------------------
      m = RE.atx.exec(line);
      if (m && (m[2] !== undefined || /^ {0,3}#{1,6}[ \t]*$/.test(line))) {
        out.push(this.heading(m[1].length, m[2] || ''));
        i++; continue;
      }

      // -- filet ---------------------------------------------------------
      if (RE.hr.test(line)) { out.push('<hr>'); i++; continue; }

      // -- citation ------------------------------------------------------
      if (RE.quote.test(line)) {
        var qLines = [];
        while (i < lines.length && (RE.quote.test(lines[i]) || (lines[i].trim() && qLines.length && !isBlockStart(lines[i])))) {
          qLines.push(lines[i].replace(RE.quote, ''));
          i++;
        }
        var qhtml = this.blocks(qLines);
        var callout = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|ASTUCE|ATTENTION|DANGER)\]/i.exec(qLines[0] || '');
        if (callout) {
          var kind = callout[1].toLowerCase();
          qhtml = this.blocks(qLines.slice(1).length ? qLines.slice(1) : ['']);
          out.push('<blockquote class="md-callout md-callout-' + kind + '" role="note">' +
                   '<p class="md-callout-title">' + esc(calloutLabel(kind)) + '</p>' + qhtml + '</blockquote>');
        } else {
          out.push('<blockquote>' + qhtml + '</blockquote>');
        }
        continue;
      }

      // -- tableau -------------------------------------------------------
      if (line.indexOf('|') !== -1 && i + 1 < lines.length && RE.tableDelim.test(lines[i + 1]) &&
          lines[i + 1].indexOf('|') !== -1) {
        var tbl = this.table(lines, i);
        if (tbl) { out.push(tbl.html); i = tbl.next; continue; }
      }

      // -- listes --------------------------------------------------------
      if (RE.bullet.test(line) || RE.ordered.test(line)) {
        var lst = this.list(lines, i);
        if (lst) { out.push(lst.html); i = lst.next; continue; }
      }

      // -- définition de note de bas de page --------------------------------
      m = RE.footnoteDef.exec(line);
      if (m) {
        var fid = m[1];
        var fbody = [m[2]];
        i++;
        while (i < lines.length && (lines[i].trim() === '' ? (lines[i + 1] && indentOf(lines[i + 1]) >= 4) : indentOf(lines[i]) >= 2)) {
          fbody.push(lines[i].replace(/^ {0,4}/, ''));
          i++;
        }
        if (this.ctx.footnotes[fid]) this.ctx.footnotes[fid].body = fbody.join('\n');
        continue;
      }

      // -- bloc HTML -----------------------------------------------------
      m = RE.htmlOpen.exec(line);
      if (m && this.ctx.html && (!m[1] || HTML_BLOCK_TAGS.indexOf(m[1].toLowerCase()) !== -1 || line.trim().indexOf('<!--') === 0)) {
        var hb = [];
        while (i < lines.length && lines[i].trim() !== '') { hb.push(lines[i]); i++; }
        out.push(this.ctx.holdHtml(hb.join('\n')));
        continue;
      }

      // -- code indenté ---------------------------------------------------
      if (indentOf(line) >= 4) {
        var cb = [];
        while (i < lines.length && (indentOf(lines[i]) >= 4 || !lines[i].trim())) {
          if (!lines[i].trim() && !(lines[i + 1] && indentOf(lines[i + 1]) >= 4)) break;
          cb.push(lines[i].slice(4)); i++;
        }
        out.push(this.codeBlock(cb.join('\n'), ''));
        continue;
      }

      // -- paragraphe (avec titre setext) ------------------------------------
      var para = [];
      var paraStart = i;
      while (i < lines.length && lines[i].trim()) {
        // Le soulignement setext l'emporte sur le filet horizontal.
        var sx = RE.setext.exec(lines[i]);
        if (sx && para.length) {
          out.push(this.heading(sx[1][0] === '=' ? 1 : 2, para.join('\n')));
          para = null; i++; break;
        }
        if (isBlockStart(lines[i])) break;
        para.push(lines[i]); i++;
      }
      // `isBlockStart` a pu signaler un début de bloc qu'aucune branche n'a su
      // consommer (balise HTML inconnue, par exemple) : on l'avale en paragraphe
      // plutôt que de tourner en rond.
      if (para && !para.length && i === paraStart) { para.push(lines[i]); i++; }
      if (para && para.length) out.push('<p>' + this.inline.parse(para.join('\n').trim()) + '</p>');
      continue;
    }

    return out.join('\n');
  };

  function calloutLabel(kind) {
    return ({
      note: 'Note', info: 'Info', tip: 'Astuce', astuce: 'Astuce',
      important: 'Important', warning: 'Avertissement', attention: 'Attention',
      caution: 'Prudence', danger: 'Danger'
    })[kind] || 'Note';
  }

  function isBlockStart(line) {
    return RE.fence.test(line) || RE.atx.test(line) && /^ {0,3}#{1,6}(\s|$)/.test(line) ||
      RE.hr.test(line) || RE.quote.test(line) ||
      RE.bullet.test(line) || RE.ordered.test(line) ||
      RE.footnoteDef.test(line) || /^ {0,3}</.test(line);
  }

  Parser.prototype.heading = function (level, text) {
    var content = this.inline.parse(text.trim());
    var plain = text.replace(/[*_`~\[\]]/g, '').trim();
    var id = slugify(plain, this.ctx.slugs);
    this.ctx.toc.push({ level: level, text: plain, id: id });
    return '<h' + level + ' id="' + id + '" class="md-h">' +
      '<a class="md-anchor" href="#' + id + '" aria-label="Lien vers cette section" tabindex="-1"></a>' +
      content + '</h' + level + '>';
  };

  Parser.prototype.codeBlock = function (code, info) {
    var lang = (info.split(/\s+/)[0] || '').toLowerCase().replace(/[^\w+#-]/g, '');
    var cls = lang ? ' class="language-' + esc(lang) + '"' : '';
    var highlighted;
    if (lang && global.HL && global.HL.highlight) {
      highlighted = global.HL.highlight(code, lang);
    } else {
      highlighted = esc(code);
    }
    var label = lang ? '<span class="md-code-lang">' + esc(lang) + '</span>' : '';
    return '<div class="md-codeblock" data-lang="' + esc(lang) + '">' + label +
      '<button class="md-copy" type="button" data-copy aria-label="Copier le code">copier</button>' +
      '<pre><code' + cls + '>' + highlighted + '</code></pre></div>';
  };

  Parser.prototype.table = function (lines, start) {
    var headLine = lines[start];
    var delimLine = lines[start + 1];

    function cells(row) {
      var s = row.trim();
      if (s[0] === '|') s = s.slice(1);
      if (s[s.length - 1] === '|' && !/\\\|$/.test(s)) s = s.slice(0, -1);
      var res = [], cur = '';
      for (var k = 0; k < s.length; k++) {
        if (s[k] === '\\' && s[k + 1] === '|') { cur += '|'; k++; continue; }
        if (s[k] === '`') {
          var cm = /^(`+)[\s\S]*?\1/.exec(s.slice(k));
          if (cm) { cur += cm[0]; k += cm[0].length - 1; continue; }
        }
        if (s[k] === '|') { res.push(cur.trim()); cur = ''; continue; }
        cur += s[k];
      }
      res.push(cur.trim());
      return res;
    }

    var header = cells(headLine);
    var aligns = cells(delimLine).map(function (c) {
      var l = c[0] === ':', r = c[c.length - 1] === ':';
      return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
    });
    if (header.length !== aligns.length) return null;

    var i = start + 2;
    var rows = [];
    while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1 && !isBlockStart(lines[i])) {
      rows.push(cells(lines[i])); i++;
    }

    var self = this;
    function cellHtml(tag, value, idx) {
      var a = aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '';
      return '<' + tag + a + '>' + self.inline.parse(value == null ? '' : value) + '</' + tag + '>';
    }

    var html = '<div class="md-table-wrap"><table><thead><tr>' +
      header.map(function (h, k) { return cellHtml('th', h, k); }).join('') +
      '</tr></thead>';
    if (rows.length) {
      html += '<tbody>' + rows.map(function (r) {
        var out = '<tr>';
        for (var k = 0; k < header.length; k++) out += cellHtml('td', r[k], k);
        return out + '</tr>';
      }).join('') + '</tbody>';
    }
    html += '</table></div>';
    return { html: html, next: i };
  };

  Parser.prototype.list = function (lines, start) {
    var first = lines[start];
    var bm = RE.bullet.exec(first);
    var om = RE.ordered.exec(first);
    var ordered = !bm;
    var marker = ordered ? om[3] : bm[2];
    var startNum = ordered ? parseInt(om[2], 10) : 1;

    var items = [];         // { lines: [] }
    var i = start;
    var loose = false;
    var sawBlank = false;

    while (i < lines.length) {
      var line = lines[i];

      if (!line.trim()) {
        // Une ligne vide peut appartenir à l'élément courant si la suite est indentée.
        var nxt = lines[i + 1];
        if (nxt && nxt.trim() && items.length) {
          var contIndent = items[items.length - 1].contentIndent;
          if (indentOf(nxt) >= contIndent || RE.bullet.test(nxt) || RE.ordered.test(nxt)) {
            sawBlank = true; items[items.length - 1].lines.push(''); i++; continue;
          }
        }
        break;
      }

      var b = RE.bullet.exec(line), o = RE.ordered.exec(line);
      var isItem = (ordered && o && o[3] === marker) || (!ordered && b && b[2] === marker);
      var isOtherList = (b || o) && !isItem;

      if (isItem && indentOf(line) < (items.length ? items[items.length - 1].markerIndent + 2 : 4)) {
        if (sawBlank) loose = true;
        sawBlank = false;
        var mk = ordered ? o : b;
        var markerIndent = indentOf(line);
        var markerLen = ordered ? (o[2].length + 1) : 1;
        var spaces = (ordered ? o[4] : b[3]) || ' ';
        var contentIndent = markerIndent + markerLen + Math.max(1, spaces.replace(/\t/g, '    ').length);
        items.push({
          markerIndent: markerIndent,
          contentIndent: contentIndent,
          lines: [line.slice(Math.min(contentIndent, line.length))]
        });
        i++; continue;
      }

      if (!items.length) break;
      if (isOtherList && indentOf(line) <= items[items.length - 1].markerIndent) break;

      var cur = items[items.length - 1];
      if (indentOf(line) >= cur.contentIndent || (!b && !o && indentOf(line) > cur.markerIndent) ||
          (!b && !o && !sawBlank)) {
        cur.lines.push(line.slice(Math.min(cur.contentIndent, indentOf(line))));
        i++; continue;
      }
      break;
    }

    if (!items.length) return null;

    // Une ligne vide *à l'intérieur* d'un élément rend aussi la liste « lâche ».
    if (!loose) {
      loose = items.some(function (it) {
        for (var k = 0; k < it.lines.length - 1; k++) {
          if (!it.lines[k].trim() && it.lines.slice(k + 1).join('').trim()) return true;
        }
        return false;
      });
    }

    var self = this;
    var hasTask = false;
    var html = items.map(function (item) {
      var text = item.lines.join('\n');
      var task = /^\[([ xX])\]\s+([\s\S]*)$/.exec(text);
      var checked = false, isTask = false;
      if (task) { isTask = true; hasTask = true; checked = task[1] !== ' '; text = task[2]; }

      var itemLines = text.split('\n');
      var body = self.blocks(itemLines);
      // Élément serré : on retire le <p> enveloppant du premier paragraphe.
      if (!loose) {
        body = body.trim().replace(/^<p>([\s\S]*?)<\/p>(\n|$)/, '$1$2');
      }
      var cls = isTask ? ' class="md-task' + (checked ? ' is-done' : '') + '"' : '';
      // Case active : l'aperçu peut réécrire la source (voir app.js).
      var box = isTask
        ? '<input type="checkbox"' + (checked ? ' checked' : '') + ' aria-label="Tâche"> '
        : '';
      return '<li' + cls + '>' + box + body + '</li>';
    }).join('\n');

    var tag = ordered ? 'ol' : 'ul';
    var attrs = ordered && startNum !== 1 ? ' start="' + startNum + '"' : '';
    if (hasTask) attrs += ' class="md-tasklist"';
    return { html: '<' + tag + attrs + '>\n' + html + '\n</' + tag + '>', next: i };
  };

  /* ------------------------------------------------------------------ *
   * Rendu principal
   * ------------------------------------------------------------------ */

  function render(src, opts) {
    opts = opts || {};
    var text = String(src == null ? '' : src).replace(/\r\n?/g, '\n');

    // Frontmatter YAML
    var frontmatter = null;
    var fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
    if (fm) { frontmatter = fm[1]; text = text.slice(fm[0].length); }

    var ctx = {
      refs: {},
      footnotes: {},
      footnoteOrder: [],
      footnoteCount: 0,
      toc: [],
      slugs: {},
      html: opts.html !== false,
      breaks: !!opts.breaks,
      linkify: opts.linkify !== false,
      math: opts.math !== false,
      rawHtml: [],
      holdHtml: function (chunk) {
        this.rawHtml.push(chunk);
        return '\uE000HTML' + (this.rawHtml.length - 1) + '\uE000';
      }
    };

    var lines = text.split('\n').map(expandTabs);

    // Passe 1 : définitions de référence et de notes.
    var kept = [];
    for (var i = 0; i < lines.length; i++) {
      var rd = RE.refDef.exec(lines[i]);
      if (rd && !/^ {4}/.test(lines[i])) {
        ctx.refs[rd[1].toLowerCase().replace(/\s+/g, ' ').trim()] = {
          href: rd[2].replace(/^<|>$/g, ''), title: rd[3] || ''
        };
        continue;
      }
      var fd = RE.footnoteDef.exec(lines[i]);
      if (fd) ctx.footnotes[fd[1]] = { body: fd[2], index: 0, refs: 0 };
      kept.push(lines[i]);
    }

    var parser = new Parser(ctx);
    var html = parser.blocks(kept);

    // Notes de bas de page, dans l'ordre d'apparition.
    if (ctx.footnoteOrder.length) {
      var fnHtml = ctx.footnoteOrder.map(function (id) {
        var note = ctx.footnotes[id];
        var body = parser.blocks((note.body || '').split('\n'));
        var back = ' <a class="md-fnback" href="#fnref-' + note.index + '" aria-label="Retour au texte">↩</a>';
        body = body.replace(/<\/p>\s*$/, back + '</p>') || ('<p>' + back + '</p>');
        return '<li id="fn-' + note.index + '">' + body + '</li>';
      }).join('\n');
      html += '\n<section class="md-footnotes" role="doc-endnotes"><hr><ol>' + fnHtml + '</ol></section>';
    }

    // Réinjection du HTML brut, assaini.
    if (ctx.rawHtml.length) {
      html = html.replace(/\uE000HTML(\d+)\uE000/g, function (_, idx) {
        return sanitize(ctx.rawHtml[+idx]);
      });
      // Un bloc HTML seul se retrouve enveloppé dans <p> : on le déballe.
      html = html.replace(/<p>(\s*<(?:div|table|section|figure|details|ul|ol|blockquote|pre|h[1-6])[\s\S]*?)<\/p>/g, '$1');
    }

    return { html: html, toc: ctx.toc, frontmatter: frontmatter, footnotes: ctx.footnoteOrder.length };
  }

  global.MD = {
    render: render,
    escape: esc,
    sanitize: sanitize,
    slugify: slugify
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = global.MD;
})(typeof window !== 'undefined' ? window : globalThis);
