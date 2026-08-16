/*!
 * storage.js — persistance locale et accès au système de fichiers.
 *
 * Deux couches, indépendantes :
 *  1. IndexedDB : mémoire de session (documents ouverts, préférences, poignée
 *     de dossier). Toujours disponible.
 *  2. File System Access API : lecture/écriture d'un vrai dossier du disque,
 *     quand le navigateur la propose (Chrome, Edge, Opera). Repli automatique
 *     sur <input type=file> et téléchargement sinon.
 *
 * Rien ne sort du navigateur : aucune requête réseau n'est émise ici.
 */
(function (global) {
  'use strict';

  var DB_NAME = 'recrue-zone';
  var DB_VERSION = 1;
  var dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) return reject(new Error('IndexedDB indisponible'));
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }

  function tx(store, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var s = t.objectStore(store);
        var out = fn(s);
        // `fn` renvoie une IDBRequest : on résout avec son résultat, même
        // lorsqu'il vaut `undefined` (clé absente).
        t.oncomplete = function () {
          resolve(out && typeof out === 'object' && 'result' in out ? out.result : out);
        };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }

  var Store = {

    available: !!global.indexedDB,

    /* --- documents --------------------------------------------------- */

    allDocs: function () {
      return tx('docs', 'readonly', function (s) { return s.getAll(); })
        .then(function (r) { return r || []; })
        .catch(function () { return []; });
    },

    putDoc: function (doc) {
      return tx('docs', 'readwrite', function (s) { return s.put(doc); }).catch(function () {});
    },

    delDoc: function (id) {
      return tx('docs', 'readwrite', function (s) { return s.delete(id); }).catch(function () {});
    },

    clearDocs: function () {
      return tx('docs', 'readwrite', function (s) { return s.clear(); }).catch(function () {});
    },

    /* --- préférences -------------------------------------------------- */

    get: function (key, fallback) {
      return tx('kv', 'readonly', function (s) { return s.get(key); })
        .then(function (v) { return v === undefined ? fallback : v; })
        .catch(function () { return fallback; });
    },

    set: function (key, value) {
      return tx('kv', 'readwrite', function (s) { return s.put(value, key); }).catch(function () {});
    },

    /* --- système de fichiers ------------------------------------------ */

    hasFSAccess: typeof global.showDirectoryPicker === 'function' &&
                 typeof global.showOpenFilePicker === 'function',

    dirHandle: null,

    /** Redemande l'autorisation sur une poignée mémorisée. */
    verifyPermission: function (handle, write) {
      if (!handle || !handle.queryPermission) return Promise.resolve(false);
      var opts = { mode: write ? 'readwrite' : 'read' };
      return handle.queryPermission(opts).then(function (state) {
        if (state === 'granted') return true;
        return handle.requestPermission(opts).then(function (s) { return s === 'granted'; });
      }).catch(function () { return false; });
    },

    /** Restaure la poignée de dossier de la session précédente. */
    restoreDir: function () {
      if (!Store.hasFSAccess) return Promise.resolve(null);
      return Store.get('dirHandle').then(function (handle) {
        if (!handle) return null;
        return Store.verifyPermission(handle, true).then(function (ok) {
          if (!ok) return null;
          Store.dirHandle = handle;
          return handle;
        });
      }).catch(function () { return null; });
    },

    pickDir: function () {
      if (!Store.hasFSAccess) return Promise.reject(new Error('unsupported'));
      return global.showDirectoryPicker({ mode: 'readwrite', id: 'recrue-zone' })
        .then(function (handle) {
          Store.dirHandle = handle;
          return Store.set('dirHandle', handle).then(function () { return handle; });
        });
    },

    forgetDir: function () {
      Store.dirHandle = null;
      return Store.set('dirHandle', null);
    },

    /** Liste les fichiers Markdown du dossier courant. */
    listDir: function () {
      var dir = Store.dirHandle;
      if (!dir) return Promise.resolve([]);
      var out = [];
      var it = dir.entries();
      function step() {
        return it.next().then(function (res) {
          if (res.done) return out;
          var name = res.value[0], handle = res.value[1];
          if (handle.kind === 'file' && /\.(md|markdown|mdown|txt)$/i.test(name)) {
            out.push({ name: name, handle: handle });
          }
          return step();
        });
      }
      return step().catch(function () { return out; });
    },

    readHandle: function (handle) {
      return handle.getFile().then(function (f) { return f.text(); });
    },

    writeHandle: function (handle, text) {
      return handle.createWritable().then(function (w) {
        return w.write(text).then(function () { return w.close(); });
      });
    },

    /** Crée (ou récupère) un fichier dans le dossier courant. */
    fileInDir: function (name) {
      if (!Store.dirHandle) return Promise.reject(new Error('no-dir'));
      return Store.dirHandle.getFileHandle(name, { create: true });
    },

    openFiles: function () {
      if (Store.hasFSAccess) {
        return global.showOpenFilePicker({
          multiple: true,
          types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown', '.mdown', '.txt'] } }]
        }).then(function (handles) {
          return Promise.all(handles.map(function (h) {
            return h.getFile().then(function (f) {
              return f.text().then(function (text) { return { name: f.name, text: text, handle: h }; });
            });
          }));
        });
      }
      return Promise.reject(new Error('unsupported'));
    },

    /** Enregistrement « sous » : poignée native si possible, téléchargement sinon. */
    saveAs: function (name, text, mime) {
      mime = mime || 'text/markdown';
      if (typeof global.showSaveFilePicker === 'function') {
        var ext = '.' + (name.split('.').pop() || 'md');
        var accept = {}; accept[mime] = [ext];
        return global.showSaveFilePicker({ suggestedName: name, types: [{ accept: accept }] })
          .then(function (handle) {
            return Store.writeHandle(handle, text).then(function () { return handle; });
          });
      }
      Store.download(name, text, mime);
      return Promise.resolve(null);
    },

    download: function (name, data, mime) {
      var blob = data instanceof Blob ? data : new Blob([data], { type: (mime || 'text/plain') + ';charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    },

    /* --- archive ZIP (écrite à la main, méthode « stored ») ------------ */

    zip: function (files) {
      var enc = new TextEncoder();
      var chunks = [];
      var central = [];
      var offset = 0;

      function u16(n) { return [n & 255, (n >> 8) & 255]; }
      function u32(n) { return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]; }

      var table = Store._crcTable || (Store._crcTable = (function () {
        var t = new Uint32Array(256);
        for (var i = 0; i < 256; i++) {
          var c = i;
          for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
          t[i] = c >>> 0;
        }
        return t;
      })());

      function crc32(bytes) {
        var c = 0xFFFFFFFF;
        for (var i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
      }

      var now = new Date();
      var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() / 2)) & 0xFFFF;
      var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

      files.forEach(function (f) {
        var nameBytes = enc.encode(f.name);
        var data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
        var crc = crc32(data);

        var local = [].concat(
          u32(0x04034b50), u16(20), u16(0), u16(0),
          u16(dosTime), u16(dosDate),
          u32(crc), u32(data.length), u32(data.length),
          u16(nameBytes.length), u16(0)
        );
        chunks.push(new Uint8Array(local), nameBytes, data);

        central.push({ crc: crc, size: data.length, nameBytes: nameBytes, offset: offset });
        offset += local.length + nameBytes.length + data.length;
      });

      var centralStart = offset;
      central.forEach(function (e) {
        var head = [].concat(
          u32(0x02014b50), u16(20), u16(20), u16(0), u16(0),
          u16(dosTime), u16(dosDate),
          u32(e.crc), u32(e.size), u32(e.size),
          u16(e.nameBytes.length), u16(0), u16(0), u16(0), u16(0),
          u32(0), u32(e.offset)
        );
        chunks.push(new Uint8Array(head), e.nameBytes);
        offset += head.length + e.nameBytes.length;
      });

      chunks.push(new Uint8Array([].concat(
        u32(0x06054b50), u16(0), u16(0),
        u16(central.length), u16(central.length),
        u32(offset - centralStart), u32(centralStart), u16(0)
      )));

      return new Blob(chunks, { type: 'application/zip' });
    }
  };

  global.Store = Store;
})(window);
