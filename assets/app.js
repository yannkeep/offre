/*!
 * app.js — assemblage de l'atelier Markdown.
 *
 * Modèle : une liste de documents en mémoire, sauvegardés en continu dans
 * IndexedDB, et éventuellement reliés à un vrai fichier du disque via une
 * poignée File System Access.
 */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* ------------------------------------------------------------------ *
   * État
   * ------------------------------------------------------------------ */

  var state = {
    docs: [],
    activeId: null,
    view: 'split',
    theme: 'dark',
    syncScroll: true,
    dirName: null
  };

  var el = {
    editor: $('#editor'),
    preview: $('#preview'),
    filelist: $('#filelist'),
    tabstrip: $('#tabstrip'),
    outline: $('#outline'),
    workspace: $('.workspace'),
    shell: $('#shell'),
    statusState: $('#st-state'),
    statusCounts: $('#st-counts'),
    statusRead: $('#st-read'),
    statusCursor: $('#st-cursor'),
    dirname: $('#dirname'),
    toasts: $('#toasts')
  };

  var editor = new Editor(el.editor);

  var WELCOME = [
    '# Bienvenue dans la Recrue-Zone',
    '',
    'Un atelier Markdown **entièrement local** : pas de compte, pas de serveur,',
    'aucune dépendance tierce. Fermez le Wi-Fi, tout continue de marcher.',
    '',
    'Les documents du dépôt sont dans le panneau de gauche, sous',
    '**Dossier du dépôt** — un clic les ouvre ici.',
    '',
    '> [!TIP]',
    '> `Ctrl` + `K` ouvre la palette de commandes. C\'est le raccourci à retenir.',
    '',
    '## Ce que ça sait faire',
    '',
    '| Fonction | Détail |',
    '|:---------|:-------|',
    '| Édition | continuation de listes, déplacement de lignes, entourage de sélection |',
    '| Fichiers | plusieurs documents, le dossier du dépôt, un vrai dossier du disque avec Chrome ou Edge |',
    '| Export | `.md`, page HTML autonome, PDF via l\'impression, archive `.zip` |',
    '| Hors-ligne | installable, fonctionne sans réseau une fois chargée |',
    '',
    '## Un aperçu de la syntaxe',
    '',
    '- listes imbriquées',
    '  - jusqu\'où vous voulez',
    '- [x] cases cochables — cliquez-les dans l\'aperçu',
    '- [ ] elles réécrivent le Markdown',
    '',
    '```js',
    'const atelier = { serveur: null, dependances: [], vies: "privée" };',
    'console.log(`prêt : ${Object.keys(atelier).length} garanties`);',
    '```',
    '',
    'Notes de bas de page[^1], ~~texte barré~~, ==surlignage==, $E = mc^2$.',
    '',
    '[^1]: Oui, elles sont numérotées automatiquement.',
    '',
    '---',
    '',
    '*Effacez tout et commencez à écrire.*'
  ].join('\n');

  /* ------------------------------------------------------------------ *
   * Utilitaires
   * ------------------------------------------------------------------ */

  function uid() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  function toast(message, kind) {
    var node = document.createElement('div');
    node.className = 'toast' + (kind ? ' is-' + kind : '');
    node.textContent = message;
    el.toasts.appendChild(node);
    setTimeout(function () {
      node.classList.add('is-out');
      setTimeout(function () { node.remove(); }, 200);
    }, 2600);
  }

  function activeDoc() {
    return state.docs.find(function (d) { return d.id === state.activeId; }) || null;
  }

  function isDirty(doc) { return doc && doc.text !== doc.saved; }

  function uniqueName(base) {
    var name = base, i = 2;
    var taken = function (n) { return state.docs.some(function (d) { return d.name === n; }); };
    while (taken(name)) {
      name = base.replace(/(\.[^.]+)$/, '') + '-' + i + (/\.[^.]+$/.exec(base) || [''])[0];
      i++;
    }
    return name;
  }

  /* ------------------------------------------------------------------ *
   * Rendu
   * ------------------------------------------------------------------ */

  var lastRender = { src: null, html: '' };

  function renderPreview() {
    var doc = activeDoc();
    var src = doc ? doc.text : '';
    if (src === lastRender.src) return;
    lastRender.src = src;

    var result;
    try {
      result = MD.render(src);
    } catch (err) {
      console.error(err);
      result = { html: '<p class="md-error">Le rendu a échoué : ' + MD.escape(err.message) + '</p>', toc: [] };
    }
    el.preview.innerHTML = result.html;
    renderOutline(result.toc);
  }

  function renderOutline(toc) {
    if (!toc || !toc.length) {
      el.outline.innerHTML = '<p class="empty">Aucun titre dans ce document.</p>';
      return;
    }
    el.outline.innerHTML = toc.map(function (h) {
      return '<a href="#' + h.id + '" data-level="' + h.level + '" data-goto="' + MD.escape(h.id) + '">' +
        MD.escape(h.text || '(sans titre)') + '</a>';
    }).join('');
  }

  function renderFiles() {
    if (!state.docs.length) {
      el.filelist.innerHTML = '<li class="empty">Aucun document ouvert.</li>';
    } else {
      el.filelist.innerHTML = state.docs.map(function (d) {
        return '<li data-id="' + d.id + '" class="' + (d.id === state.activeId ? 'is-active ' : '') +
          (isDirty(d) ? 'is-dirty' : '') + '" role="listitem">' +
          '<span class="f-dot" aria-hidden="true">●</span>' +
          '<span class="f-name" title="' + MD.escape(d.name) + '">' + MD.escape(d.name) + '</span>' +
          (d.handle ? '<span class="f-link" title="relié à un fichier du disque" aria-hidden="true">⛓</span>' : '') +
          '<button class="f-kill" data-close="' + d.id + '" aria-label="Fermer ' + MD.escape(d.name) + '">✕</button>' +
          '</li>';
      }).join('');
    }

    el.tabstrip.innerHTML = state.docs.map(function (d) {
      return '<div class="tab ' + (d.id === state.activeId ? 'is-active ' : '') + (isDirty(d) ? 'is-dirty' : '') +
        '" data-id="' + d.id + '" role="tab" tabindex="0" aria-selected="' + (d.id === state.activeId) + '">' +
        '<span class="t-name">' + MD.escape(d.name) + '</span>' +
        '<span class="t-dot" aria-hidden="true">●</span>' +
        '<button class="t-kill" data-close="' + d.id + '" aria-label="Fermer">✕</button></div>';
    }).join('');
  }

  function renderStatus() {
    var doc = activeDoc();
    var s = editor.stats();
    el.statusCounts.textContent = s.words.toLocaleString('fr-FR') + ' mots · ' +
      s.chars.toLocaleString('fr-FR') + ' signes · ' + s.lines + ' lignes';
    el.statusRead.textContent = s.minutes + ' min de lecture';
    var c = editor.cursorPos();
    el.statusCursor.textContent = 'L' + c.line + ':C' + c.col;

    el.statusState.className = 'st';
    if (!doc) { el.statusState.textContent = 'aucun document'; return; }
    if (isDirty(doc)) {
      el.statusState.textContent = doc.handle ? 'modifié — Ctrl+S pour écrire sur le disque' : 'modifié';
      el.statusState.classList.add('is-dirty');
    } else {
      el.statusState.textContent = doc.handle ? 'enregistré sur le disque' : 'enregistré';
      el.statusState.classList.add('is-saved');
    }
  }

  var renderAll = function () { renderPreview(); renderFiles(); renderStatus(); };
  var renderSoon = debounce(function () { renderPreview(); renderStatus(); }, 90);
  var persistSoon = debounce(function () { persist(); }, 500);

  /* ------------------------------------------------------------------ *
   * Documents
   * ------------------------------------------------------------------ */

  function openDoc(name, text, handle, activate) {
    var doc = {
      id: uid(),
      name: uniqueName(name || 'sans-titre.md'),
      text: text || '',
      saved: handle ? (text || '') : null,
      handle: handle || null,
      scroll: 0
    };
    if (doc.saved === null) doc.saved = text || '';
    state.docs.push(doc);
    if (activate !== false) setActive(doc.id);
    else renderFiles();
    persistSoon();
    return doc;
  }

  function setActive(id) {
    var current = activeDoc();
    if (current) { current.scroll = el.editor.scrollTop; current.sel = editor.sel(); }
    state.activeId = id;
    if (window.matchMedia('(max-width: 760px)').matches) el.shell.classList.remove('sidebar-open');
    var doc = activeDoc();
    el.editor.value = doc ? doc.text : '';
    lastRender.src = null;
    renderAll();
    if (doc) {
      el.editor.scrollTop = doc.scroll || 0;
      if (doc.sel) { try { el.editor.setSelectionRange(doc.sel.start, doc.sel.end); } catch (e) {} }
    }
    Store.set('activeId', id);
  }

  function closeDoc(id) {
    var i = state.docs.findIndex(function (d) { return d.id === id; });
    if (i === -1) return;
    var doc = state.docs[i];
    if (isDirty(doc) && !confirm('« ' + doc.name +' » a des modifications non enregistrées. Fermer quand même ?')) return;
    state.docs.splice(i, 1);
    Store.delDoc(id);
    if (state.activeId === id) {
      var next = state.docs[Math.min(i, state.docs.length - 1)];
      setActive(next ? next.id : null);
    } else {
      renderFiles();
    }
    persistSoon();
  }

  function renameDoc(id) {
    var doc = state.docs.find(function (d) { return d.id === id; });
    if (!doc) return;
    var name = prompt('Nom du fichier', doc.name);
    if (!name) return;
    if (!/\.\w+$/.test(name)) name += '.md';
    doc.name = uniqueName(name);
    doc.handle = null; // le lien avec le fichier d'origine ne tient plus
    renderFiles();
    persistSoon();
    toast('Renommé en ' + doc.name, 'ok');
  }

  function persist() {
    if (!Store.available) return;
    state.docs.forEach(function (d) {
      Store.putDoc({ id: d.id, name: d.name, text: d.text, saved: d.saved,
        origin: d.origin || null, scroll: d.scroll || 0 });
    });
    Store.set('order', state.docs.map(function (d) { return d.id; }));
  }

  /* ------------------------------------------------------------------ *
   * Enregistrement
   * ------------------------------------------------------------------ */

  function save() {
    var doc = activeDoc();
    if (!doc) return Promise.resolve();

    if (doc.handle) {
      return Store.writeHandle(doc.handle, doc.text).then(function () {
        doc.saved = doc.text;
        renderAll();
        toast('Écrit dans ' + doc.name, 'ok');
      }).catch(function (err) {
        toast('Écriture impossible : ' + err.message, 'error');
      });
    }

    if (Store.dirHandle) {
      return Store.fileInDir(doc.name).then(function (handle) {
        return Store.writeHandle(handle, doc.text).then(function () {
          doc.handle = handle;
          doc.saved = doc.text;
          renderAll();
          toast('Créé dans le dossier : ' + doc.name, 'ok');
        });
      }).catch(function (err) { toast('Écriture impossible : ' + err.message, 'error'); });
    }

    return Store.saveAs(doc.name, doc.text, 'text/markdown').then(function (handle) {
      if (handle) doc.handle = handle;
      doc.saved = doc.text;
      renderAll();
      toast('Enregistré : ' + doc.name, 'ok');
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return;
      persist();
      toast('Conservé dans le navigateur', 'ok');
    });
  }

  function saveAll() {
    var dirty = state.docs.filter(isDirty);
    if (!dirty.length) { toast('Rien à enregistrer'); return; }
    var chain = Promise.resolve();
    dirty.forEach(function (d) {
      chain = chain.then(function () {
        if (!d.handle) return null;
        return Store.writeHandle(d.handle, d.text).then(function () { d.saved = d.text; });
      });
    });
    chain.then(function () { renderAll(); toast(dirty.length + ' document(s) traité(s)', 'ok'); });
  }

  /* ------------------------------------------------------------------ *
   * Ouverture
   * ------------------------------------------------------------------ */

  function openFilesDialog() {
    if (Store.hasFSAccess) {
      Store.openFiles().then(function (files) {
        files.forEach(function (f, i) { openDoc(f.name, f.text, f.handle, i === files.length - 1); });
        toast(files.length + ' fichier(s) ouvert(s)', 'ok');
      }).catch(function (err) { if (err.name !== 'AbortError') $('#file-input').click(); });
    } else {
      $('#file-input').click();
    }
  }

  function readFileList(files) {
    var list = Array.prototype.slice.call(files).filter(function (f) {
      return /\.(md|markdown|mdown|txt)$/i.test(f.name) || f.type.indexOf('text') === 0;
    });
    if (!list.length) { toast('Aucun fichier texte reconnu', 'error'); return; }
    list.forEach(function (f, i) {
      f.text().then(function (text) { openDoc(f.name, text, null, i === list.length - 1); });
    });
  }

  function openDirectory() {
    Store.pickDir().then(function (handle) {
      state.dirName = handle.name;
      el.dirname.textContent = handle.name + '/';
      return Store.listDir();
    }).then(function (entries) {
      if (!entries.length) { toast('Dossier ouvert (vide)', 'ok'); return; }
      var chain = Promise.resolve();
      entries.forEach(function (entry, i) {
        chain = chain.then(function () {
          return Store.readHandle(entry.handle).then(function (text) {
            var existing = state.docs.find(function (d) { return d.name === entry.name; });
            if (existing) { existing.text = text; existing.saved = text; existing.handle = entry.handle; return; }
            openDoc(entry.name, text, entry.handle, i === entries.length - 1);
          });
        });
      });
      return chain.then(function () {
        renderAll();
        toast(entries.length + ' fichier(s) chargé(s) depuis ' + state.dirName, 'ok');
      });
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return;
      toast('Dossier indisponible : ' + err.message, 'error');
    });
  }

  /* ------------------------------------------------------------------ *
   * Documents livrés avec le dépôt (dossier markdown/)
   * ------------------------------------------------------------------ *
   * GitHub Pages ne liste pas les répertoires : le dossier se décrit
   * lui-même dans markdown/index.json. Les fichiers ne sont téléchargés
   * qu'au clic, et depuis la même origine — aucun tiers n'est contacté.
   */

  var repoFiles = [];

  function loadRepoFiles() {
    if (location.protocol === 'file:') return Promise.resolve();
    return fetch('markdown/index.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.files || !data.files.length) return;
        repoFiles = data.files.map(function (f) {
          return { file: f.file, title: f.title || f.file, path: (data.path || 'markdown/') + f.file };
        });
        renderRepoFiles(data.label || 'Dossier du dépôt');
      })
      .catch(function () { /* dossier absent : la section reste masquée */ });
  }

  function renderRepoFiles(label) {
    var box = $('#repofiles');
    box.hidden = false;
    box.querySelector('summary').firstChild.nodeValue = label + ' ';
    $('#repo-count').textContent = '(' + repoFiles.length + ')';
    $('#repolist').innerHTML = repoFiles.map(function (f) {
      return '<li class="f-repo" data-repo="' + MD.escape(f.file) + '" role="listitem" title="' +
        MD.escape(f.path) + '">' +
        '<span class="f-name">' + MD.escape(f.file) +
        '<span class="f-title">' + MD.escape(f.title) + '</span></span></li>';
    }).join('');
  }

  /** Ouvre un document du dépôt, ou l'active s'il l'est déjà. */
  function openRepoFile(name) {
    var already = state.docs.find(function (d) { return d.origin === name; });
    if (already) { setActive(already.id); return Promise.resolve(); }

    var entry = repoFiles.find(function (f) { return f.file === name; });
    if (!entry) return Promise.resolve();

    return fetch(entry.path, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
        return r.text();
      })
      .then(function (text) {
        var doc = openDoc(entry.file, text);
        doc.origin = name;
        doc.saved = text;
        renderAll();
      })
      .catch(function (err) { toast('Lecture impossible : ' + err.message, 'error'); });
  }

  /* ------------------------------------------------------------------ *
   * Exports
   * ------------------------------------------------------------------ */

  function standaloneHtml(doc) {
    var rendered = MD.render(doc.text);
    var css = collectCss();
    var title = doc.name.replace(/\.[^.]+$/, '');
    return '<!DOCTYPE html>\n<html lang="fr" data-theme="' + state.theme + '">\n<head>\n' +
      '<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<title>' + MD.escape(title) + '</title>\n<style>\n' + css + '\n' +
      'body{overflow:auto;background:var(--bg);}\n' +
      '.md-body{max-width:46rem;margin:0 auto;padding:clamp(1.5rem,5vw,4rem);overflow:visible;}\n' +
      'body::after{display:none}\n</style>\n</head>\n<body>\n' +
      '<article class="md-body">\n' + rendered.html + '\n</article>\n</body>\n</html>\n';
  }

  var cssCache = null;
  function collectCss() {
    if (cssCache) return cssCache;
    var out = [];
    $$('link[rel="stylesheet"], style').forEach(function (node) {
      try {
        var sheet = node.sheet;
        if (!sheet) return;
        Array.prototype.forEach.call(sheet.cssRules, function (rule) { out.push(rule.cssText); });
      } catch (e) { /* feuille inaccessible */ }
    });
    cssCache = out.join('\n');
    return cssCache;
  }

  function exportAction(kind) {
    var doc = activeDoc();
    if (!doc && kind !== 'export-zip') { toast('Aucun document', 'error'); return; }

    switch (kind) {
      case 'export-md':
        Store.saveAs(doc.name, doc.text, 'text/markdown').catch(function () {});
        break;
      case 'export-html':
        Store.saveAs(doc.name.replace(/\.[^.]+$/, '') + '.html', standaloneHtml(doc), 'text/html').catch(function () {});
        break;
      case 'export-print':
        renderPreview();
        setTimeout(function () { window.print(); }, 60);
        break;
      case 'export-zip': {
        if (!state.docs.length) { toast('Aucun document', 'error'); return; }
        var blob = Store.zip(state.docs.map(function (d) { return { name: d.name, data: d.text }; }));
        Store.download('recrue-zone-' + new Date().toISOString().slice(0, 10) + '.zip', blob, 'application/zip');
        toast(state.docs.length + ' fichier(s) archivé(s)', 'ok');
        break;
      }
      case 'copy-html':
        copyText(MD.render(doc.text).html).then(function () { toast('HTML copié', 'ok'); });
        break;
      case 'copy-rich':
        copyRich(MD.render(doc.text).html);
        break;
    }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
    return Promise.resolve();
  }

  function copyRich(html) {
    if (navigator.clipboard && global_ClipboardItem()) {
      var item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([el.preview.textContent], { type: 'text/plain' })
      });
      navigator.clipboard.write([item])
        .then(function () { toast('Copié en texte enrichi', 'ok'); })
        .catch(function () { copyText(html).then(function () { toast('HTML copié', 'ok'); }); });
      return;
    }
    copyText(html).then(function () { toast('HTML copié', 'ok'); });
  }

  function global_ClipboardItem() { return typeof ClipboardItem !== 'undefined'; }

  /* ------------------------------------------------------------------ *
   * Palette de commandes
   * ------------------------------------------------------------------ */

  var COMMANDS = [
    { icon: '＋', label: 'Nouveau document', hint: 'Ctrl+Alt+N', run: function () { openDoc('sans-titre.md', '# \n'); } },
    { icon: '↥', label: 'Ouvrir des fichiers', hint: 'Ctrl+O', run: openFilesDialog },
    { icon: '🗀', label: 'Ouvrir un dossier de travail', run: openDirectory, when: function () { return Store.hasFSAccess; } },
    { icon: '▣', label: 'Enregistrer', hint: 'Ctrl+S', run: save },
    { icon: '▣', label: 'Tout enregistrer', run: saveAll },
    { icon: '✎', label: 'Renommer le document', run: function () { renameDoc(state.activeId); } },
    { icon: '✕', label: 'Fermer le document', run: function () { closeDoc(state.activeId); } },
    { icon: '↓', label: 'Exporter en Markdown (.md)', run: function () { exportAction('export-md'); } },
    { icon: '↓', label: 'Exporter en page HTML autonome', run: function () { exportAction('export-html'); } },
    { icon: '↓', label: 'Exporter tous les fichiers (.zip)', run: function () { exportAction('export-zip'); } },
    { icon: '🖨', label: 'Imprimer / enregistrer en PDF', run: function () { exportAction('export-print'); } },
    { icon: '⧉', label: 'Copier le document en texte enrichi', run: function () { exportAction('copy-rich'); } },
    { icon: '▥', label: 'Vue partagée', hint: 'Ctrl+1', run: function () { setView('split'); } },
    { icon: '✎', label: 'Éditeur seul', hint: 'Ctrl+2', run: function () { setView('editor'); } },
    { icon: '◱', label: 'Aperçu seul', hint: 'Ctrl+3', run: function () { setView('preview'); } },
    { icon: '◎', label: 'Mode concentration', run: toggleFocusMode },
    { icon: '◐', label: 'Basculer le thème clair / sombre', run: toggleTheme },
    { icon: '⌕', label: 'Rechercher et remplacer', hint: 'Ctrl+F', run: openFind },
    { icon: '▦', label: 'Insérer un tableau', run: function () { editor.action('table'); } },
    { icon: '▤', label: 'Insérer un bloc de code', run: function () { editor.action('fence'); } },
    { icon: '☰', label: 'Afficher / masquer le panneau latéral', run: toggleSidebar },
    { icon: '?', label: 'Aide et raccourcis', hint: 'F1', run: function () { openOverlay('#help'); } },
    { icon: '⌫', label: 'Vider la mémoire du navigateur', run: function () {
        if (!confirm('Supprimer tous les documents conservés dans ce navigateur ?')) return;
        Store.clearDocs().then(function () { toast('Mémoire vidée', 'ok'); });
      } }
  ];

  var palette = { items: [], index: 0 };

  function paletteItems(query) {
    var q = query.trim().toLowerCase();
    var items = [];

    state.docs.forEach(function (d) {
      items.push({ icon: '▤', label: d.name, hint: 'document', run: function () { setActive(d.id); },
        score: score(d.name.toLowerCase(), q) });
    });
    repoFiles.forEach(function (f) {
      if (state.docs.some(function (d) { return d.origin === f.file; })) return;
      items.push({ icon: '🗀', label: f.file, hint: 'dépôt', run: function () { openRepoFile(f.file); },
        score: score((f.file + ' ' + f.title).toLowerCase(), q) * 0.9 });
    });
    COMMANDS.forEach(function (c) {
      if (c.when && !c.when()) return;
      items.push({ icon: c.icon, label: c.label, hint: c.hint || '', run: c.run, score: score(c.label.toLowerCase(), q) });
    });

    if (q) items = items.filter(function (i) { return i.score > 0; });
    items.sort(function (a, b) { return b.score - a.score; });
    return items.slice(0, 40);
  }

  /** Correspondance approximative : sous-séquence, bonus si préfixe. */
  function score(text, q) {
    if (!q) return 1;
    if (text.indexOf(q) === 0) return 1000;
    if (text.indexOf(q) !== -1) return 500;
    var ti = 0, hits = 0;
    for (var i = 0; i < q.length; i++) {
      var found = text.indexOf(q[i], ti);
      if (found === -1) return 0;
      hits += found === ti ? 3 : 1;
      ti = found + 1;
    }
    return hits;
  }

  function renderPalette(query) {
    palette.items = paletteItems(query);
    palette.index = 0;
    drawPalette();
  }

  function drawPalette() {
    var list = $('#palette-list');
    if (!palette.items.length) {
      list.innerHTML = '<li class="empty" style="color:var(--ink-3);padding:14px">Aucun résultat</li>';
      return;
    }
    list.innerHTML = palette.items.map(function (item, i) {
      return '<li role="option" data-i="' + i + '" aria-selected="' + (i === palette.index) + '">' +
        '<span class="p-icon" aria-hidden="true">' + item.icon + '</span>' +
        '<span>' + MD.escape(item.label) + '</span>' +
        (item.hint ? '<span class="p-hint">' + MD.escape(item.hint) + '</span>' : '') + '</li>';
    }).join('');
    var sel = list.querySelector('[aria-selected="true"]');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }

  function runPalette() {
    var item = palette.items[palette.index];
    closeOverlay();
    if (item) setTimeout(item.run, 0);
  }

  /* ------------------------------------------------------------------ *
   * Recherche / remplacement
   * ------------------------------------------------------------------ */

  var find = { hits: [], index: -1 };

  function openFind() {
    $('#findbar').hidden = false;
    var input = $('#find-input');
    var sel = editor.selected();
    if (sel && sel.length < 80) input.value = sel;
    input.focus();
    input.select();
    runFind();
  }

  function closeFind() {
    $('#findbar').hidden = true;
    find = { hits: [], index: -1 };
    $('#find-count').textContent = '0/0';
    el.editor.focus();
  }

  function runFind() {
    var q = $('#find-input').value;
    find.hits = [];
    if (q) {
      var text = el.editor.value.toLowerCase();
      var needle = q.toLowerCase();
      var i = text.indexOf(needle);
      while (i !== -1 && find.hits.length < 5000) {
        find.hits.push(i);
        i = text.indexOf(needle, i + Math.max(1, needle.length));
      }
    }
    find.index = find.hits.length ? 0 : -1;
    updateFindCount();
    if (find.index >= 0) gotoHit(0);
  }

  function updateFindCount() {
    $('#find-count').textContent = (find.index + 1) + '/' + find.hits.length;
  }

  function gotoHit(delta) {
    if (!find.hits.length) return;
    find.index = (find.index + delta + find.hits.length) % find.hits.length;
    var start = find.hits[find.index];
    var len = $('#find-input').value.length;
    el.editor.focus();
    el.editor.setSelectionRange(start, start + len);
    // Fait défiler jusqu'à la occurrence.
    var before = el.editor.value.slice(0, start).split('\n').length;
    var lineHeight = parseFloat(getComputedStyle(el.editor).lineHeight) || 22;
    el.editor.scrollTop = Math.max(0, (before - 6) * lineHeight);
    updateFindCount();
  }

  function replaceOne() {
    if (find.index < 0 || !find.hits.length) return;
    var q = $('#find-input').value;
    var r = $('#replace-input').value;
    var start = find.hits[find.index];
    editor.replaceRange(start, start + q.length, r, start + r.length);
    syncFromEditor();
    runFind();
  }

  function replaceAll() {
    var q = $('#find-input').value;
    if (!q) return;
    var r = $('#replace-input').value;
    var parts = el.editor.value.split(q);
    var count = parts.length - 1;
    if (!count) { toast('Aucune occurrence'); return; }
    editor.replaceRange(0, el.editor.value.length, parts.join(r), 0);
    syncFromEditor();
    runFind();
    toast(count + ' remplacement(s)', 'ok');
  }

  /* ------------------------------------------------------------------ *
   * Vues et préférences
   * ------------------------------------------------------------------ */

  function setView(view) {
    state.view = view;
    el.workspace.dataset.view = view;
    $$('.vbtn').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.view === view)); });
    Store.set('view', view);
    if (view !== 'preview') el.editor.focus();
  }

  function setTheme(theme) {
    state.theme = theme;
    document.documentElement.dataset.theme = theme;
    cssCache = null;
    Store.set('theme', theme);
  }

  function toggleTheme() { setTheme(state.theme === 'dark' ? 'light' : 'dark'); }

  function toggleSidebar() {
    if (window.matchMedia('(max-width: 760px)').matches) {
      el.shell.classList.toggle('sidebar-open');
    } else {
      el.shell.classList.toggle('sidebar-hidden');
    }
  }

  function toggleFocusMode() {
    document.body.classList.toggle('focus-mode');
    if (document.body.classList.contains('focus-mode')) setView('editor');
  }

  function openOverlay(sel) {
    closeOverlay();
    var node = $(sel);
    node.hidden = false;
    if (sel === '#palette') {
      var input = $('#palette-input');
      input.value = '';
      renderPalette('');
      input.focus();
    }
  }

  function closeOverlay() {
    $$('.overlay').forEach(function (o) { o.hidden = true; });
  }

  /* ------------------------------------------------------------------ *
   * Défilement lié
   * ------------------------------------------------------------------ */

  var scrollLock = false;

  function linkScroll(from, to) {
    if (!state.syncScroll || scrollLock) return;
    var max = from.scrollHeight - from.clientHeight;
    if (max <= 0) return;
    scrollLock = true;
    var ratio = from.scrollTop / max;
    to.scrollTop = ratio * (to.scrollHeight - to.clientHeight);
    requestAnimationFrame(function () { scrollLock = false; });
  }

  /* ------------------------------------------------------------------ *
   * Cases à cocher cliquables dans l'aperçu
   * ------------------------------------------------------------------ */

  function toggleTaskInSource(indexInPreview) {
    var doc = activeDoc();
    if (!doc) return;
    var re = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/gm;
    var n = 0, changed = false;
    doc.text = doc.text.replace(re, function (all, head, mark, tail) {
      if (n++ !== indexInPreview) return all;
      changed = true;
      return head + (mark === ' ' ? 'x' : ' ') + tail;
    });
    if (!changed) return;
    el.editor.value = doc.text;
    lastRender.src = null;
    renderAll();
    persistSoon();
  }

  /* ------------------------------------------------------------------ *
   * Redimensionnement
   * ------------------------------------------------------------------ */

  function draggable(gutter, apply) {
    var dragging = false;

    function move(e) {
      if (!dragging) return;
      e.preventDefault();
      apply(e.touches ? e.touches[0].clientX : e.clientX);
    }
    function stop() {
      dragging = false;
      gutter.classList.remove('is-dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }
    function start(e) {
      dragging = true;
      gutter.classList.add('is-dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      e.preventDefault();
    }

    gutter.addEventListener('mousedown', start);
    gutter.addEventListener('touchstart', start, { passive: false });
    document.addEventListener('mousemove', move);
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('mouseup', stop);
    document.addEventListener('touchend', stop);

    gutter.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 60 : 20;
      if (e.key === 'ArrowLeft') { e.preventDefault(); apply(gutter.getBoundingClientRect().left - step); }
      if (e.key === 'ArrowRight') { e.preventDefault(); apply(gutter.getBoundingClientRect().left + step); }
    });
  }

  /* ------------------------------------------------------------------ *
   * Synchronisation éditeur → modèle
   * ------------------------------------------------------------------ */

  function syncFromEditor() {
    var doc = activeDoc();
    if (!doc) {
      if (el.editor.value.trim()) openDoc('sans-titre.md', el.editor.value);
      return;
    }
    doc.text = el.editor.value;
    renderSoon();
    persistSoon();
    renderFilesSoon();
  }

  var renderFilesSoon = debounce(renderFiles, 250);

  /* ------------------------------------------------------------------ *
   * Événements
   * ------------------------------------------------------------------ */

  function wire() {
    el.editor.addEventListener('input', syncFromEditor);
    el.editor.addEventListener('keyup', debounce(renderStatus, 120));
    el.editor.addEventListener('click', debounce(renderStatus, 120));
    el.editor.addEventListener('scroll', function () { linkScroll(el.editor, el.preview); });
    el.preview.addEventListener('scroll', function () { linkScroll(el.preview, el.editor); });

    $('#sync-scroll').addEventListener('change', function (e) {
      state.syncScroll = e.target.checked;
      Store.set('syncScroll', state.syncScroll);
    });

    // Actions génériques data-act
    document.addEventListener('click', function (e) {
      // Voile du panneau latéral en mode mobile
      if (e.target === el.shell && el.shell.classList.contains('sidebar-open')) {
        el.shell.classList.remove('sidebar-open');
        return;
      }

      var actEl = e.target.closest('[data-act]');
      if (actEl) {
        var act = actEl.dataset.act;
        var map = {
          'new': function () { openDoc('sans-titre.md', '# \n'); },
          'open-files': openFilesDialog,
          'open-dir': openDirectory,
          'save': save,
          'sidebar': toggleSidebar,
          'palette': function () { openOverlay('#palette'); },
          'theme': toggleTheme,
          'help': function () { openOverlay('#help'); },
          'close-help': closeOverlay,
          'find': openFind,
          'find-close': closeFind,
          'find-next': function () { gotoHit(1); },
          'find-prev': function () { gotoHit(-1); },
          'replace-one': replaceOne,
          'replace-all': replaceAll,
          'focus-mode': toggleFocusMode
        };
        if (map[act]) { map[act](); return; }
        if (act.indexOf('export-') === 0 || act.indexOf('copy-') === 0) {
          exportAction(act);
          closeMenus();
          return;
        }
      }

      // Mise en forme
      var fmt = e.target.closest('[data-md]');
      if (fmt) { editor.action(fmt.dataset.md); syncFromEditor(); return; }

      // Menu déroulant
      var menuBtn = e.target.closest('[data-menu-button]');
      if (menuBtn) {
        var panel = menuBtn.parentNode.querySelector('.menu-panel');
        var open = panel.hidden;
        closeMenus();
        panel.hidden = !open;
        menuBtn.setAttribute('aria-expanded', String(open));
        return;
      }
      if (!e.target.closest('.menu')) closeMenus();

      // Fermeture de document
      var kill = e.target.closest('[data-close]');
      if (kill) { e.stopPropagation(); closeDoc(kill.dataset.close); return; }

      // Document livré avec le dépôt
      var repoRow = e.target.closest('.filelist li[data-repo]');
      if (repoRow) { openRepoFile(repoRow.dataset.repo); return; }

      // Sélection de document
      var row = e.target.closest('.filelist li[data-id], .tab[data-id]');
      if (row) { setActive(row.dataset.id); return; }

      // Onglets latéraux
      var sideTab = e.target.closest('.side-tab');
      if (sideTab) {
        $$('.side-tab').forEach(function (t) {
          var on = t === sideTab;
          t.classList.toggle('is-active', on);
          t.setAttribute('aria-selected', String(on));
        });
        $$('.side-panel').forEach(function (p) { p.hidden = p.dataset.panel !== sideTab.dataset.side; });
        return;
      }

      // Vue
      var vbtn = e.target.closest('.vbtn');
      if (vbtn) { setView(vbtn.dataset.view); return; }

      // Plan → défilement de l'aperçu
      var goto = e.target.closest('[data-goto]');
      if (goto) {
        e.preventDefault();
        var target = el.preview.querySelector('#' + CSS.escape(goto.dataset.goto));
        if (target) {
          if (state.view === 'editor') setView('split');
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }

      // Surcouche : clic à l'extérieur
      if (e.target.classList.contains('overlay')) closeOverlay();

      // Copie d'un bloc de code
      var copy = e.target.closest('[data-copy]');
      if (copy) {
        var code = copy.parentNode.querySelector('code');
        copyText(code.textContent).then(function () {
          copy.textContent = 'copié';
          copy.classList.add('is-done');
          setTimeout(function () { copy.textContent = 'copier'; copy.classList.remove('is-done'); }, 1400);
        });
        return;
      }

      // Case à cocher de l'aperçu
      var box = e.target.closest('.md-body input[type="checkbox"]');
      if (box) {
        var boxes = $$('.md-body input[type="checkbox"]');
        toggleTaskInSource(boxes.indexOf(box));
        return;
      }

      // Élément de palette
      var pitem = e.target.closest('.palette-list li[data-i]');
      if (pitem) { palette.index = +pitem.dataset.i; runPalette(); return; }
    });

    // Renommage par double-clic
    el.filelist.addEventListener('dblclick', function (e) {
      var row = e.target.closest('li[data-id]');
      if (row) renameDoc(row.dataset.id);
    });

    function closeMenus() {
      $$('.menu-panel').forEach(function (p) { p.hidden = true; });
      $$('[data-menu-button]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    }

    // Dépôt de fichiers
    var dz = $('#dropzone');
    ['dragenter', 'dragover'].forEach(function (ev) {
      document.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      document.addEventListener(ev, function (e) { e.preventDefault(); if (ev === 'drop' || e.target === dz) dz.classList.remove('is-over'); });
    });
    document.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files.length) readFileList(e.dataTransfer.files);
    });
    $('#file-input').addEventListener('change', function (e) {
      readFileList(e.target.files);
      e.target.value = '';
    });

    // Palette
    var pin = $('#palette-input');
    pin.addEventListener('input', function () { renderPalette(pin.value); });
    pin.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); palette.index = Math.min(palette.index + 1, palette.items.length - 1); drawPalette(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); palette.index = Math.max(palette.index - 1, 0); drawPalette(); }
      else if (e.key === 'Enter') { e.preventDefault(); runPalette(); }
    });

    // Recherche
    $('#find-input').addEventListener('input', debounce(runFind, 150));
    $('#find-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); gotoHit(e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') closeFind();
    });
    $('#replace-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
      if (e.key === 'Escape') closeFind();
    });

    // Raccourcis globaux
    document.addEventListener('keydown', function (e) {
      var mod = e.ctrlKey || e.metaKey;

      if (e.key === 'Escape') {
        if (!$('#palette').hidden || !$('#help').hidden) { closeOverlay(); return; }
        if (!$('#findbar').hidden) { closeFind(); return; }
        if (document.body.classList.contains('focus-mode')) { toggleFocusMode(); return; }
      }

      if (e.key === 'F1') { e.preventDefault(); openOverlay('#help'); return; }

      if (!mod) return;
      var k = e.key.toLowerCase();

      if (k === 's') { e.preventDefault(); e.shiftKey ? saveAll() : save(); return; }
      if (k === 'o') { e.preventDefault(); openFilesDialog(); return; }
      if ((k === 'k' && !e.shiftKey) || k === 'p') {
        // Ctrl+K sur une sélection = lien, sinon palette
        if (k === 'k' && document.activeElement === el.editor && editor.selected()) {
          e.preventDefault(); editor.action('link'); syncFromEditor(); return;
        }
        e.preventDefault(); openOverlay('#palette'); return;
      }
      if (k === 'f') { e.preventDefault(); openFind(); return; }
      if (k === 'n' && e.altKey) { e.preventDefault(); openDoc('sans-titre.md', '# \n'); return; }
      if (k === 'b') { e.preventDefault(); editor.action('bold'); syncFromEditor(); return; }
      if (k === 'i' && !e.shiftKey) { e.preventDefault(); editor.action('italic'); syncFromEditor(); return; }
      if (k === 'h' && !e.shiftKey) { e.preventDefault(); editor.action('h'); syncFromEditor(); return; }
      if (k === '1') { e.preventDefault(); setView('split'); return; }
      if (k === '2') { e.preventDefault(); setView('editor'); return; }
      if (k === '3') { e.preventDefault(); setView('preview'); return; }
      if (k === '\\') { e.preventDefault(); toggleSidebar(); return; }
    });

    // Redimensionnements
    draggable($('#gutter-side'), function (x) {
      var w = Math.max(180, Math.min(460, x - el.shell.getBoundingClientRect().left));
      document.documentElement.style.setProperty('--sidebar-w', w + 'px');
      Store.set('sidebarW', w);
    });
    draggable($('#gutter-panes'), function (x) {
      var rect = $('#panes').getBoundingClientRect();
      var pct = Math.max(20, Math.min(80, ((x - rect.left) / rect.width) * 100));
      document.documentElement.style.setProperty('--split', pct + '%');
      Store.set('split', pct);
    });

    // Garde-fou à la fermeture
    window.addEventListener('beforeunload', function (e) {
      persist();
      if (state.docs.some(function (d) { return isDirty(d) && d.handle; })) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // Enregistrement périodique
    setInterval(function () { persist(); }, 20000);
  }

  /* ------------------------------------------------------------------ *
   * Démarrage
   * ------------------------------------------------------------------ */

  function boot() {
    if (!Store.hasFSAccess) {
      $$('[data-needs="fsapi"]').forEach(function (b) { b.classList.add('is-unavailable'); });
    }

    var prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;

    Promise.all([
      Store.get('theme', prefersLight ? 'light' : 'dark'),
      Store.get('view', 'split'),
      Store.get('syncScroll', true),
      Store.get('sidebarW', null),
      Store.get('split', null),
      Store.get('activeId', null),
      Store.get('order', []),
      Store.allDocs()
    ]).then(function (r) {
      setTheme(r[0]);
      setView(r[1]);
      state.syncScroll = r[2] !== false;
      $('#sync-scroll').checked = state.syncScroll;
      if (r[3]) document.documentElement.style.setProperty('--sidebar-w', r[3] + 'px');
      if (r[4]) document.documentElement.style.setProperty('--split', r[4] + '%');

      var order = r[6] || [];
      var docs = (r[7] || []).slice().sort(function (a, b) {
        return order.indexOf(a.id) - order.indexOf(b.id);
      });

      if (docs.length) {
        state.docs = docs.map(function (d) {
          return { id: d.id, name: d.name, text: d.text, saved: d.saved, handle: null,
            origin: d.origin || null, scroll: d.scroll || 0 };
        });
        setActive(state.docs.some(function (d) { return d.id === r[5]; }) ? r[5] : state.docs[0].id);
      } else {
        openDoc('bienvenue.md', WELCOME);
        var w = activeDoc();
        if (w) w.saved = w.text;
        renderAll();
      }

      loadRepoFiles();
      return Store.restoreDir();
    }).then(function (dir) {
      if (dir) {
        state.dirName = dir.name;
        el.dirname.textContent = dir.name + '/';
      }
    }).catch(function (err) {
      console.error(err);
      openDoc('bienvenue.md', WELCOME);
    });

    wire();

    // Service worker : uniquement sur http(s), pas en file://
    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      navigator.serviceWorker.register('sw.js').catch(function () { /* hors-ligne indisponible */ });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
