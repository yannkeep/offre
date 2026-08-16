/*!
 * editor.js — surcouche d'édition pour un simple <textarea>.
 *
 * Pas de bibliothèque, pas de div contenteditable : un textarea natif, donc
 * la saisie mobile, la dictée, le correcteur orthographique et l'accessibilité
 * fonctionnent tels quels. Les modifications passent par `insertText` afin de
 * conserver la pile d'annulation du navigateur (Ctrl+Z).
 *
 * API : new Editor(textarea)
 */
(function (global) {
  'use strict';

  function Editor(el) {
    this.el = el;
    this._bind();
  }

  /* --- primitives ----------------------------------------------------- */

  Editor.prototype.value = function (v) {
    if (v === undefined) return this.el.value;
    this.el.value = v;
    return v;
  };

  Editor.prototype.sel = function () {
    return { start: this.el.selectionStart, end: this.el.selectionEnd };
  };

  Editor.prototype.setSel = function (start, end) {
    this.el.focus();
    this.el.setSelectionRange(start, end === undefined ? start : end);
  };

  Editor.prototype.selected = function () {
    return this.el.value.slice(this.el.selectionStart, this.el.selectionEnd);
  };

  /** Remplace la sélection en préservant l'annulation native. */
  Editor.prototype.insert = function (text) {
    var el = this.el;
    el.focus();
    var ok = false;
    try {
      ok = document.execCommand && document.execCommand('insertText', false, text);
    } catch (e) { ok = false; }
    if (!ok) {
      var s = el.selectionStart, e2 = el.selectionEnd;
      el.value = el.value.slice(0, s) + text + el.value.slice(e2);
      el.setSelectionRange(s + text.length, s + text.length);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  Editor.prototype.replaceRange = function (start, end, text, selStart, selEnd) {
    this.setSel(start, end);
    this.insert(text);
    if (selStart !== undefined) this.setSel(selStart, selEnd === undefined ? selStart : selEnd);
  };

  /* --- lignes ---------------------------------------------------------- */

  Editor.prototype.lineBounds = function (pos) {
    var v = this.el.value;
    var start = v.lastIndexOf('\n', pos - 1) + 1;
    var end = v.indexOf('\n', pos);
    if (end === -1) end = v.length;
    return { start: start, end: end, text: v.slice(start, end) };
  };

  /** Étend la sélection aux lignes entières qu'elle touche. */
  Editor.prototype.lineSpan = function () {
    var s = this.sel();
    var v = this.el.value;
    var start = v.lastIndexOf('\n', s.start - 1) + 1;
    var end = v.indexOf('\n', s.end);
    if (end === -1) end = v.length;
    if (s.end > s.start && v[s.end - 1] === '\n') end = s.end - 1;
    return { start: start, end: end, text: v.slice(start, end) };
  };

  Editor.prototype.cursorPos = function () {
    var v = this.el.value;
    var i = this.el.selectionStart;
    var line = v.slice(0, i).split('\n');
    return { line: line.length, col: line[line.length - 1].length + 1 };
  };

  /* --- actions Markdown ------------------------------------------------ */

  /** Entoure la sélection, ou retire l'entourage s'il est déjà là. */
  Editor.prototype.wrap = function (before, after, placeholder) {
    after = after === undefined ? before : after;
    var s = this.sel();
    var v = this.el.value;
    var text = v.slice(s.start, s.end);

    // Déjà entouré à l'intérieur de la sélection ?
    if (text.length >= before.length + after.length &&
        text.slice(0, before.length) === before &&
        text.slice(-after.length) === after) {
      var inner = text.slice(before.length, text.length - after.length);
      this.replaceRange(s.start, s.end, inner, s.start, s.start + inner.length);
      return;
    }
    // Entouré juste à l'extérieur ?
    if (v.slice(Math.max(0, s.start - before.length), s.start) === before &&
        v.slice(s.end, s.end + after.length) === after) {
      this.replaceRange(s.start - before.length, s.end + after.length, text,
        s.start - before.length, s.end - before.length);
      return;
    }

    if (!text && placeholder) {
      this.replaceRange(s.start, s.end, before + placeholder + after,
        s.start + before.length, s.start + before.length + placeholder.length);
      return;
    }
    this.replaceRange(s.start, s.end, before + text + after,
      s.start + before.length, s.start + before.length + text.length);
  };

  /** Applique / retire un préfixe sur chaque ligne sélectionnée. */
  Editor.prototype.prefixLines = function (prefix, opts) {
    opts = opts || {};
    var span = this.lineSpan();
    var lines = span.text.split('\n');
    var re = opts.match || new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    var allHave = lines.every(function (l) { return !l.trim() || re.test(l); });

    var out = lines.map(function (l, i) {
      if (!l.trim() && lines.length > 1) return l;
      if (allHave) return l.replace(re, '');
      var p = typeof prefix === 'function' ? prefix(i) : prefix;
      return p + l.replace(opts.strip || /^(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/, '');
    }).join('\n');

    this.replaceRange(span.start, span.end, out, span.start, span.start + out.length);
  };

  /** Titre : cycle # → ## → … → ###### → aucun. */
  Editor.prototype.cycleHeading = function () {
    var line = this.lineBounds(this.el.selectionStart);
    var m = /^(#{1,6}) /.exec(line.text);
    var level = m ? m[1].length : 0;
    var body = m ? line.text.slice(level + 1) : line.text;
    var next = level >= 6 ? 0 : level + 1;
    var out = next ? new Array(next + 1).join('#') + ' ' + body : body;
    var delta = out.length - line.text.length;
    var caret = this.el.selectionStart + delta;
    this.replaceRange(line.start, line.end, out, Math.max(line.start, caret));
  };

  Editor.prototype.action = function (name) {
    var s = this.sel();
    switch (name) {
      case 'bold':   return this.wrap('**', '**', 'texte en gras');
      case 'italic': return this.wrap('*', '*', 'texte en italique');
      case 'strike': return this.wrap('~~', '~~', 'texte barré');
      case 'mark':   return this.wrap('==', '==', 'texte surligné');
      case 'code':   return this.wrap('`', '`', 'code');
      case 'h':      return this.cycleHeading();
      case 'quote':  return this.prefixLines('> ', { match: /^> ?/ });
      case 'ul':     return this.prefixLines('- ', { match: /^[-*+] (?!\[[ xX]\])/ });
      case 'ol':     return this.prefixLines(function (i) { return (i + 1) + '. '; }, { match: /^\d+[.)] / });
      case 'task':   return this.prefixLines('- [ ] ', { match: /^[-*+] \[[ xX]\] / });
      case 'hr':     return this.insertBlock('\n---\n');
      case 'link': {
        var sel = this.selected();
        if (/^https?:\/\/\S+$/.test(sel)) {
          return this.replaceRange(s.start, s.end, '[](' + sel + ')', s.start + 1, s.start + 1);
        }
        return this.wrap('[', '](url)', 'texte du lien');
      }
      case 'image':  return this.wrap('![', '](url-de-l-image)', 'description');
      case 'fence':  return this.insertBlock('```\n' + (this.selected() || '') + '\n```\n', 3);
      case 'table':  return this.insertBlock(
        '\n| Colonne A | Colonne B |\n|:----------|:----------|\n|           |           |\n|           |           |\n');
    }
  };

  /** Insère un bloc sur ses propres lignes. */
  Editor.prototype.insertBlock = function (text, caretOffset) {
    var s = this.sel();
    var v = this.el.value;
    var before = s.start > 0 && v[s.start - 1] !== '\n' ? '\n' : '';
    var chunk = before + text;
    this.replaceRange(s.start, s.end, chunk,
      caretOffset === undefined ? s.start + chunk.length : s.start + before.length + caretOffset + 1);
  };

  /* --- comportements de frappe ----------------------------------------- */

  Editor.prototype._bind = function () {
    var self = this;
    var el = this.el;

    el.addEventListener('keydown', function (e) {
      // Tabulation : indentation de la sélection
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        var s = self.sel();
        if (s.start === s.end && !e.shiftKey) { self.insert('  '); return; }
        var span = self.lineSpan();
        var lines = span.text.split('\n');
        var out = lines.map(function (l) {
          return e.shiftKey ? l.replace(/^ {1,2}/, '') : '  ' + l;
        }).join('\n');
        self.replaceRange(span.start, span.end, out, span.start, span.start + out.length);
        return;
      }

      // Entrée : poursuite des listes et des citations
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        var line = self.lineBounds(el.selectionStart);
        if (el.selectionStart !== el.selectionEnd) return;
        var m = /^(\s*)(?:([-*+])(\s+\[[ xX]\])?|(\d+)([.)]))(\s+)(.*)$/.exec(line.text);
        if (!m) {
          var q = /^(\s*>\s?)(.*)$/.exec(line.text);
          if (q && el.selectionStart >= line.start + q[1].length) {
            e.preventDefault();
            if (!q[2].trim()) { self.replaceRange(line.start, line.end, '', line.start); return; }
            self.insert('\n' + q[1]);
          }
          return;
        }
        if (el.selectionStart < line.end && el.selectionStart < line.start + m[0].length - m[7].length) return;

        e.preventDefault();
        // Élément vide : on sort de la liste.
        if (!m[7].trim()) { self.replaceRange(line.start, line.end, m[1], line.start + m[1].length); return; }

        var marker;
        if (m[2]) marker = m[2] + (m[3] ? ' [ ]' : '') + m[6];
        else marker = (parseInt(m[4], 10) + 1) + m[5] + m[6];
        self.insert('\n' + m[1] + marker);
        return;
      }

      // Alt+↑/↓ : déplacer la ligne
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        self.moveLines(e.key === 'ArrowUp' ? -1 : 1);
        return;
      }

      // Ctrl+D : dupliquer la ligne
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && !e.shiftKey) {
        e.preventDefault();
        var sp = self.lineSpan();
        self.replaceRange(sp.end, sp.end, '\n' + sp.text, sp.end + 1 + sp.text.length);
        return;
      }

      // Entourage automatique de la sélection
      if (el.selectionStart !== el.selectionEnd && '*_`"([{'.indexOf(e.key) !== -1 && !e.ctrlKey && !e.metaKey) {
        var pairs = { '*': '*', '_': '_', '`': '`', '"': '"', '(': ')', '[': ']', '{': '}' };
        e.preventDefault();
        self.wrap(e.key, pairs[e.key]);
        return;
      }
    });

    // Collage : une URL sur une sélection devient un lien
    el.addEventListener('paste', function (e) {
      if (el.selectionStart === el.selectionEnd) return;
      var text = e.clipboardData && e.clipboardData.getData('text/plain');
      if (!text || !/^https?:\/\/\S+$/.test(text.trim())) return;
      e.preventDefault();
      var s = self.sel();
      var label = self.selected();
      self.replaceRange(s.start, s.end, '[' + label + '](' + text.trim() + ')');
    });
  };

  Editor.prototype.moveLines = function (dir) {
    var v = this.el.value;
    var span = this.lineSpan();
    if (dir < 0) {
      if (span.start === 0) return;
      var prevStart = v.lastIndexOf('\n', span.start - 2) + 1;
      var prev = v.slice(prevStart, span.start - 1);
      var out = span.text + '\n' + prev;
      var s0 = this.sel();
      this.replaceRange(prevStart, span.end, out,
        s0.start - (prev.length + 1), s0.end - (prev.length + 1));
    } else {
      if (span.end >= v.length) return;
      var nextEnd = v.indexOf('\n', span.end + 1);
      if (nextEnd === -1) nextEnd = v.length;
      var next = v.slice(span.end + 1, nextEnd);
      var out2 = next + '\n' + span.text;
      var s1 = this.sel();
      this.replaceRange(span.start, nextEnd, out2,
        s1.start + (next.length + 1), s1.end + (next.length + 1));
    }
  };

  /* --- statistiques ----------------------------------------------------- */

  Editor.prototype.stats = function () {
    var v = this.el.value;
    var words = (v.match(/[\p{L}\p{N}'’-]+/gu) || []).length;
    return {
      chars: v.length,
      charsNoSpace: v.replace(/\s/g, '').length,
      words: words,
      lines: v ? v.split('\n').length : 0,
      minutes: Math.max(1, Math.round(words / 200))
    };
  };

  global.Editor = Editor;
})(window);
