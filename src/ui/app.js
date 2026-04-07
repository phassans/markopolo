// markopolo
(function () {
  var allFiles = [];
  var currentFile = null;
  var searchTimeout = null;
  var ws = null;
  var headingObserver = null;
  var collapsed = JSON.parse(localStorage.getItem('mp-collapsed') || '{}');
  var recent = JSON.parse(localStorage.getItem('mp-recent') || '[]');
  var activeTag = null;
  var isEditing = false;
  var currentFileData = null;
  var sidebarFilterQuery = '';

  function $(s) { return document.querySelector(s); }
  function $$(s) { return document.querySelectorAll(s); }

  // ── Feature 2: Smart copy for code blocks ──

  window.__copyCode = function(btn) {
    var wrap = btn.closest('.code-block-wrap');
    var text = wrap.querySelector('code').textContent;
    var lang = wrap.dataset.lang || '';
    if (/^(bash|sh|shell|zsh)$/.test(lang)) {
      text = text.split('\n')
        .filter(function(l) { return !/^\s*#/.test(l) || /^#!/.test(l); })
        .map(function(l) { return l.replace(/^\s*\$\s?/, ''); })
        .join('\n').trim();
    }
    navigator.clipboard.writeText(text).then(function() {
      btn.textContent = 'Copied!';
      setTimeout(function() { btn.textContent = 'Copy'; }, 1500);
    });
  };

  // ── Theme ──

  function setupTheme() {
    $('#theme-toggle').addEventListener('click', toggleTheme);
  }

  function toggleTheme() {
    var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    var next = isDark ? 'light' : 'dark';
    if (next === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    localStorage.setItem('markopolo-theme', next);
    $('#theme-toggle').textContent = next === 'dark' ? '☀️' : '🌙';
    if (window.mermaid) {
      mermaid.initialize({ startOnLoad: false, theme: next === 'dark' ? 'dark' : 'default' });
      initMermaid();
    }
  }

  // ── Mobile sidebar ──

  function setupHome() {
    var logo = $('#logo-home');
    if (logo) {
      logo.onclick = function() {
        currentFile = null;
        window.location.hash = '';
        $$('.file-item').forEach(function(el) { el.classList.remove('active'); });
        showEmpty();
      };
    }
  }

  function setupMobileSidebar() {
    var toggle = $('#sidebar-toggle');
    var overlay = $('#sidebar-overlay');
    if (toggle) {
      toggle.onclick = function() {
        document.body.classList.toggle('sidebar-open');
      };
    }
    if (overlay) {
      overlay.onclick = function() {
        document.body.classList.remove('sidebar-open');
      };
    }
  }

  function closeMobileSidebar() {
    document.body.classList.remove('sidebar-open');
  }

  // ── Connection banner ──

  var connectionLost = false;

  function showConnectionBanner() {
    if (connectionLost) return;
    connectionLost = true;
    var banner = $('#connection-banner');
    if (banner) banner.classList.add('show');
  }

  function hideConnectionBanner() {
    connectionLost = false;
    var banner = $('#connection-banner');
    if (banner) banner.classList.remove('show');
  }

  // ── Init ──

  async function init() {
    setupTheme();
    setupHome();
    setupMobileSidebar();
    setupActions();
    await loadFiles();
    setupSearch();
    setupSidebarFilter();
    setupWS();
    setupKeys();
    checkAI();

    // Fetch cwd for the folder picker
    try {
      var stats = await (await fetch('/api/stats')).json();
      currentCwd = stats.cwd || '';
    } catch(e) {}

    // Parse hash with optional heading anchor (path::headingId)
    if (allFiles.length > 0) {
      updateChangeFolderLink();
      var hash = decodeURIComponent(window.location.hash.slice(1));
      var scrollId = null;
      if (hash.includes('::')) {
        var parts = hash.split('::');
        hash = parts[0];
        scrollId = parts[1];
      }
      var target = hash ? allFiles.find(function(f) { return f.path === hash; }) : null;
      if (target) {
        await openFile(target, scrollId);
      } else {
        var readme = allFiles.find(function(f) {
          return f.path.toLowerCase() === 'readme.md';
        });
        await openFile(readme || allFiles[0]);
      }
    } else {
      showEmpty();
    }
  }

  // ── Data ──

  async function loadFiles() {
    allFiles = await (await fetch('/api/files')).json();
    renderSidebar();
    updateStats();
  }

  function updateStats() {
    var w = allFiles.reduce(function(s, f) { return s + f.words; }, 0);
    $('#stats-badge').textContent = allFiles.length + ' files · ' + w.toLocaleString() + ' words';
  }

  // ── Sidebar filter ──

  function setupSidebarFilter() {
    var input = $('#sidebar-filter');
    if (!input) return;
    input.addEventListener('input', function() {
      sidebarFilterQuery = input.value.trim().toLowerCase();
      renderSidebar(computeMatchSet());
    });
  }

  function computeMatchSet() {
    var matchSet = null;
    var hasFilter = sidebarFilterQuery || activeTag;
    if (hasFilter) {
      matchSet = new Set();
      allFiles.forEach(function(f) {
        var matchesFilter = !sidebarFilterQuery ||
          f.title.toLowerCase().includes(sidebarFilterQuery) ||
          f.path.toLowerCase().includes(sidebarFilterQuery);
        var matchesTag = !activeTag ||
          (f.tags && f.tags.indexOf(activeTag) >= 0);
        if (matchesFilter && matchesTag) matchSet.add(f.path);
      });
    }
    return matchSet;
  }

  // ── Tags ──

  function filterByTag(tag) {
    activeTag = (activeTag === tag) ? null : tag;
    // Update sidebar filter input if there's a tag active
    renderSidebar(computeMatchSet());
  }

  // ── Feature 5: Recently viewed ──

  function addRecent(path) {
    recent = recent.filter(function(p) { return p !== path; });
    recent.unshift(path);
    if (recent.length > 5) recent = recent.slice(0, 5);
    localStorage.setItem('mp-recent', JSON.stringify(recent));
  }

  function removeRecent(path) {
    recent = recent.filter(function(p) { return p !== path; });
    localStorage.setItem('mp-recent', JSON.stringify(recent));
    renderSidebar(computeMatchSet());
  }

  function renderRecent(container) {
    var valid = recent.map(function(p) {
      return allFiles.find(function(f) { return f.path === p; });
    }).filter(Boolean);
    if (!valid.length) return;

    var sec = document.createElement('div');
    sec.className = 'recent-section';
    sec.innerHTML = '<div class="recent-label">Recent</div>';
    valid.forEach(function(file) {
      var el = document.createElement('div');
      el.className = 'file-item recent-item' + (currentFile && currentFile.path === file.path ? ' active' : '');
      el.dataset.path = file.path;
      el.innerHTML = '<span class="file-item-name">' + esc(file.title) + '</span>' +
        '<span class="recent-close" title="Remove">&times;</span>';
      el.querySelector('.recent-close').onclick = function(e) {
        e.stopPropagation();
        removeRecent(file.path);
      };
      el.onclick = function() { clearSearchSilent(); openFile(file); };
      sec.appendChild(el);
    });
    container.appendChild(sec);
  }

  // ── Sidebar tree ──

  function buildTree(files) {
    var root = { _f: [], _d: {} };
    files.forEach(function(file) {
      var parts = file.path.split('/');
      var node = root;
      for (var i = 0; i < parts.length - 1; i++) {
        if (!node._d[parts[i]]) node._d[parts[i]] = { _f: [], _d: {} };
        node = node._d[parts[i]];
      }
      node._f.push(file);
    });
    return root;
  }

  function countFiles(node) {
    var n = node._f.length;
    Object.keys(node._d).forEach(function(k) { n += countFiles(node._d[k]); });
    return n;
  }

  function renderSidebar(matchSet) {
    // If no explicit matchSet, compute from sidebar filter + active tag
    if (!matchSet) matchSet = computeMatchSet();

    var el = $('#file-list');
    el.innerHTML = '';

    // Active tag indicator
    if (activeTag) {
      var tagBar = document.createElement('div');
      tagBar.className = 'active-tag-bar';
      tagBar.innerHTML = 'Tag: <strong>' + esc(activeTag) + '</strong> <span class="active-tag-clear">&times;</span>';
      tagBar.querySelector('.active-tag-clear').onclick = function() { filterByTag(activeTag); };
      el.appendChild(tagBar);
    }

    renderRecent(el);
    var treeLabel = document.createElement('div');
    treeLabel.className = 'tree-label';
    treeLabel.textContent = 'Explorer';
    el.appendChild(treeLabel);
    renderNode(buildTree(allFiles), el, '', 0, matchSet);

    // Show generate card if applicable (only when not filtering)
    if (!matchSet && allFiles.length > 0) {
      showGenerateCard();
    }
  }

  function treeHasMatch(node, matchSet) {
    if (!matchSet) return true;
    if (node._f.some(function(f) { return matchSet.has(f.path); })) return true;
    return Object.keys(node._d).some(function(k) { return treeHasMatch(node._d[k], matchSet); });
  }

  function renderNode(node, container, prefix, depth, matchSet) {
    // At root level (depth 0), render pinned files BEFORE folders
    if (depth === 0) {
      var pinnedFiles = node._f.filter(function(f) { return f.frontmatter && f.frontmatter.pin; });
      if (pinnedFiles.length > 0) {
        var sortedPinned = pinnedFiles.slice().sort(function(a, b) {
          return docTypeSortKey(a.path) - docTypeSortKey(b.path);
        });
        sortedPinned.forEach(function(file) {
          if (matchSet && !matchSet.has(file.path)) return;
          var el = document.createElement('div');
          el.className = 'file-item pinned-item';
          el.dataset.path = file.path;
          if (currentFile && currentFile.path === file.path) el.classList.add('active');
          var displayName = file.title || file.path.split('/').pop().replace(/\.(md|markdown)$/, '');
          el.innerHTML = '<span class="file-item-name">' + esc(displayName) + '</span>';
          el.onclick = function() { clearSearchSilent(); openFile(file); };
          container.appendChild(el);
        });
      }
    }

    var dirs = Object.keys(node._d).sort();
    dirs.forEach(function(name) {
      var path = prefix ? prefix + '/' + name : name;
      var sub = node._d[name];
      // When filtering, skip folders with no matches and auto-expand those with matches
      if (matchSet && !treeHasMatch(sub, matchSet)) return;
      var isClosed = matchSet ? false : (collapsed[path] === true);
      var folder = document.createElement('div');
      folder.className = 'tree-folder' + (isClosed ? ' collapsed' : '');
      folder.dataset.folderPath = path;

      var hdr = document.createElement('div');
      hdr.className = 'tree-folder-header';
      hdr.innerHTML = '<span class="tree-chevron"><svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></span>' +
        '<span class="tree-folder-name">' + esc(name) + '</span>' +
        '<span class="tree-folder-count">' + countFiles(sub) + '</span>';

      // Chevron click: toggle collapse
      hdr.querySelector('.tree-chevron').onclick = function(e) {
        e.stopPropagation();
        var c = !folder.classList.contains('collapsed');
        folder.classList.toggle('collapsed', c);
        collapsed[path] = c;
        localStorage.setItem('mp-collapsed', JSON.stringify(collapsed));
      };

      // Folder name click: open overview or go home
      hdr.querySelector('.tree-folder-name').onclick = function(e) {
        e.stopPropagation();
        // Try to find _overview.md for this module — check multiple path formats
        var overviewFile = allFiles.find(function(f) {
          return f.path === path + '/_overview.md'
            || f.path === path.replace(/[/\\]/g, '-') + '/_overview.md';
        });
        if (overviewFile) {
          openFile(overviewFile);
        } else {
          // Go home / dashboard
          currentFile = null;
          window.location.hash = '';
          $$('.file-item').forEach(function(el) { el.classList.remove('active'); });
          showEmpty();
        }
      };

      // Count click: toggle collapse too
      hdr.querySelector('.tree-folder-count').onclick = function(e) {
        e.stopPropagation();
        var c = !folder.classList.contains('collapsed');
        folder.classList.toggle('collapsed', c);
        collapsed[path] = c;
        localStorage.setItem('mp-collapsed', JSON.stringify(collapsed));
      };

      var children = document.createElement('div');
      children.className = 'tree-children';
      renderNode(sub, children, path, depth + 1, matchSet);

      folder.appendChild(hdr);
      folder.appendChild(children);
      container.appendChild(folder);
    });

    var sortedFiles = node._f.slice().sort(function(a, b) {
      return docTypeSortKey(a.path) - docTypeSortKey(b.path);
    });
    sortedFiles.forEach(function(file) {
      if (matchSet && !matchSet.has(file.path)) return; // hide non-matches
      // Skip pinned files at root — already rendered above folders
      if (depth === 0 && file.frontmatter && file.frontmatter.pin) return;
      var el = document.createElement('div');
      el.className = 'file-item';
      el.dataset.path = file.path;
      if (currentFile && currentFile.path === file.path) el.classList.add('active');

      var fname = file.path.split('/').pop().replace(/\.(md|markdown)$/, '');
      var displayName = docTypeLabel(fname) || file.title || fname;
      el.innerHTML = '<span class="file-item-name">' + esc(displayName) + '</span>';

      el.onclick = function() { clearSearchSilent(); openFile(file); };
      container.appendChild(el);
    });
  }

  // ── Open file ──

  async function openFile(file, scrollToId) {
    currentFile = file;
    isEditing = false;
    closeMobileSidebar();
    addRecent(file.path);
    window.location.hash = encodeURIComponent(file.path);

    // Expand parent folders so the file is visible in sidebar
    var parts = file.path.split('/');
    if (parts.length > 1) {
      var acc = '';
      for (var i = 0; i < parts.length - 1; i++) {
        acc += (i > 0 ? '/' : '') + parts[i];
        collapsed[acc] = false;
      }
      localStorage.setItem('mp-collapsed', JSON.stringify(collapsed));
      renderSidebar(computeMatchSet());
    }

    $$('.file-item').forEach(function(el) {
      el.classList.toggle('active', el.dataset.path === file.path);
    });

    // Scroll sidebar to the active file
    setTimeout(function() {
      var active = $('.file-item.active');
      if (active) active.scrollIntoView({ block: 'nearest' });
    }, 50);

    var data = await (await fetch('/api/file?path=' + encodeURIComponent(file.path))).json();
    currentFileData = data;
    renderContent(data);
    renderToc(data.toc);
    initMermaid();
    setupWikilinks();
    setupHeadingLinks();
    setupHeadingObserver();

    // Feature 4: Scroll to section
    if (scrollToId) {
      setTimeout(function() {
        var target = document.getElementById(scrollToId);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    }
  }

  // ── Feature 6: Breadcrumbs ──

  function renderBreadcrumbs(path) {
    var parts = path.split('/');
    var fileName = parts.pop();
    if (!parts.length) return '<span class="breadcrumb-file">' + esc(fileName) + '</span>';

    var html = '';
    var accumulated = '';
    parts.forEach(function(part, i) {
      accumulated += (i > 0 ? '/' : '') + part;
      var folderPath = accumulated;
      html += '<span class="breadcrumb-seg" data-folder="' + esc(folderPath) + '">' + esc(part) + '</span>';
      html += '<span class="breadcrumb-sep">/</span>';
    });
    html += '<span class="breadcrumb-file">' + esc(fileName) + '</span>';
    return html;
  }

  function setupBreadcrumbs() {
    $$('.breadcrumb-seg').forEach(function(el) {
      el.onclick = function() {
        var folderPath = el.dataset.folder;
        // Try to open _overview.md for this folder
        var overviewFile = allFiles.find(function(f) {
          return f.path === folderPath + '/_overview.md'
            || f.path === folderPath.replace(/[/\\]/g, '-') + '/_overview.md';
        });
        if (overviewFile) {
          openFile(overviewFile);
        } else {
          // Fallback: expand folder in sidebar and go home
          var parts = folderPath.split('/');
          var acc = '';
          parts.forEach(function(p, i) {
            acc += (i > 0 ? '/' : '') + p;
            collapsed[acc] = false;
          });
          localStorage.setItem('mp-collapsed', JSON.stringify(collapsed));
          renderSidebar();
          currentFile = null;
          window.location.hash = '';
          showEmpty();
        }
      };
    });
  }

  function renderContent(data) {
    var ct = $('#content');
    var readTime = Math.max(1, Math.ceil(data.words / 200));

    // Tags
    var tagsHtml = '';
    if (data.tags && data.tags.length > 0) {
      tagsHtml = '<div class="tags-row">';
      data.tags.forEach(function(tag) {
        var cls = 'tag-chip' + (activeTag === tag ? ' active' : '');
        tagsHtml += '<span class="' + cls + '" data-tag="' + esc(tag) + '">' + esc(tag) + '</span>';
      });
      tagsHtml += '</div>';
    }

    // Backlinks
    var backlinksHtml = '';
    if (data.backlinks && data.backlinks.length > 0) {
      backlinksHtml = '<div class="backlinks-section">' +
        '<div class="backlinks-label">Linked from</div>' +
        '<div class="backlinks-list">';
      data.backlinks.forEach(function(bl) {
        backlinksHtml += '<span class="backlink-item" data-path="' + esc(bl.path) + '">' + esc(bl.title) + '</span>';
      });
      backlinksHtml += '</div></div>';
    }

    ct.innerHTML = '<div class="content-inner">' +
      '<div class="file-header">' +
        '<div class="breadcrumbs">' + renderBreadcrumbs(data.path) + '</div>' +
        '<div class="file-header-title">' + esc(data.title) + '</div>' +
        '<div class="file-meta">' +
          '<span>' + data.words + ' words</span>' +
          '<span>' + data.sections + ' sections</span>' +
          '<span>' + readTime + ' min read</span>' +
          '<div class="file-meta-actions">' +
            '<button class="edit-toggle" title="Edit this document">Edit</button>' +
            '<button class="print-btn" onclick="window.print()" title="Print this document">Print</button>' +
          '</div>' +
        '</div>' +
        tagsHtml +
      '</div>' +
      '<div class="markdown-body">' + stripLeadingH1(data.html) + '</div>' +
      backlinksHtml +
    '</div>';

    ct.scrollTop = 0;
    setupBreadcrumbs();

    // Tag chip click handlers
    $$('.tag-chip').forEach(function(el) {
      el.onclick = function() { filterByTag(el.dataset.tag); };
    });

    // Backlink click handlers
    $$('.backlink-item').forEach(function(el) {
      el.onclick = function() {
        var f = allFiles.find(function(x) { return x.path === el.dataset.path; });
        if (f) openFile(f);
      };
    });

    // Intercept clicks on internal markdown links (e.g., ./core/overview.md)
    $$('.markdown-body a').forEach(function(el) {
      var href = el.getAttribute('href');
      if (!href || !href.match(/\.md(#.*)?$/)) return; // only .md links
      if (href.startsWith('http://') || href.startsWith('https://')) return; // skip external
      el.onclick = function(e) {
        e.preventDefault();
        // Resolve relative path from current file's directory
        var base = currentFile ? currentFile.path.replace(/[^/]*$/, '') : '';
        var resolved = href.replace(/^\.\//, '');
        if (base && !resolved.startsWith('/')) {
          resolved = base + resolved;
        }
        // Normalize: remove ../ segments
        var parts = resolved.split('/');
        var normalized = [];
        for (var i = 0; i < parts.length; i++) {
          if (parts[i] === '..') normalized.pop();
          else if (parts[i] !== '.') normalized.push(parts[i]);
        }
        // Split off heading anchor if present
        var finalPath = normalized.join('/');
        var heading = null;
        var hashIdx = finalPath.indexOf('#');
        if (hashIdx >= 0) {
          heading = finalPath.slice(hashIdx + 1);
          finalPath = finalPath.slice(0, hashIdx);
        }
        var f = allFiles.find(function(x) { return x.path === finalPath; });
        if (f) openFile(f, heading);
      };
    });

    // Edit button
    var editBtn = $('.edit-toggle');
    if (editBtn) editBtn.onclick = function() { toggleEditor(); };
  }

  // ── Inline editor ──

  function toggleEditor() {
    if (isEditing) {
      // Switch back to view mode — re-open the file
      isEditing = false;
      openFile(currentFile);
      return;
    }
    isEditing = true;
    var body = $('.markdown-body');
    if (!body || !currentFileData) return;

    var editBtn = $('.edit-toggle');
    if (editBtn) editBtn.textContent = 'View';

    body.innerHTML = '<div class="editor-toolbar">' +
      '<button class="editor-save-btn">Save (⌘S)</button>' +
      '<span class="save-status"></span>' +
    '</div>' +
    '<textarea class="editor-textarea"></textarea>';

    var textarea = $('.editor-textarea');
    var saveBtn = $('.editor-save-btn');
    var status = $('.save-status');

    // Set value programmatically — innerHTML would HTML-escape the content
    textarea.value = currentFileData.fullRaw || currentFileData.raw;

    textarea.oninput = function() {
      status.textContent = 'Unsaved changes';
      status.className = 'save-status unsaved';
    };

    saveBtn.onclick = function() { saveFile(textarea, status); };
  }

  async function saveFile(textarea, status) {
    if (!textarea || !currentFile) return;
    status.textContent = 'Saving...';
    status.className = 'save-status saving';

    try {
      var res = await fetch('/api/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: currentFile.path, content: textarea.value }),
      });
      var data = await res.json();
      if (data.ok) {
        status.textContent = 'Saved';
        status.className = 'save-status saved';
      } else {
        status.textContent = 'Error: ' + (data.error || 'unknown');
        status.className = 'save-status error';
      }
    } catch (e) {
      status.textContent = 'Error: ' + e.message;
      status.className = 'save-status error';
    }
  }

  // ── Feature 3: Anchor link sharing ──

  function setupHeadingLinks() {
    $$('.markdown-body h1, .markdown-body h2, .markdown-body h3').forEach(function(h) {
      h.style.cursor = 'pointer';
      h.onclick = function() {
        var url = location.origin + location.pathname + '#' + encodeURIComponent(currentFile.path) + '::' + h.id;
        navigator.clipboard.writeText(url).then(function() {
          showToast('Link copied');
        });
      };
    });
  }

  // ── TOC ──

  function renderToc(toc) {
    var panel = $('#toc-list');
    panel.innerHTML = '';
    toc.forEach(function(item) {
      var a = document.createElement('a');
      a.className = 'toc-item toc-h' + item.level;
      a.textContent = item.text;
      a.dataset.id = item.id;
      a.onclick = function() {
        var h = document.getElementById(item.id);
        if (h) h.scrollIntoView({ behavior: 'smooth' });
      };
      panel.appendChild(a);
    });
  }

  function setupHeadingObserver() {
    if (headingObserver) headingObserver.disconnect();
    var headings = $$('.markdown-body h1, .markdown-body h2, .markdown-body h3');
    if (!headings.length) return;
    headingObserver = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) {
        if (entry.isIntersecting) {
          $$('.toc-item').forEach(function(el) { el.classList.remove('active'); });
          var t = $('.toc-item[data-id="' + entry.target.id + '"]');
          if (t) t.classList.add('active');
        }
      });
    }, { rootMargin: '-5% 0px -85% 0px', root: $('#content') });
    headings.forEach(function(h) { headingObserver.observe(h); });
  }

  // ── Mermaid ──

  function initMermaid() {
    if (!window.mermaid) return;
    $$('.mermaid-block').forEach(function(block, i) {
      var graph = (block.dataset.graph || '')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
      if (!graph) return;
      try {
        window.mermaid.render('mm-' + i + '-' + Date.now(), graph).then(function(r) {
          block.innerHTML = r.svg;
        }).catch(function() {
          block.innerHTML = '<div class="mermaid-error">Diagram error:\n' + esc(graph) + '</div>';
        });
      } catch(e) {
        block.innerHTML = '<div class="mermaid-error">Diagram error:\n' + esc(graph) + '</div>';
      }
    });
  }

  // ── Wikilinks ──

  function setupWikilinks() {
    $$('.wikilink').forEach(function(el) {
      el.onclick = function(e) {
        e.preventDefault();
        var target = el.dataset.target.toLowerCase();
        var match = allFiles.find(function(f) {
          return f.title.toLowerCase() === target || f.path.toLowerCase().includes(target);
        });
        if (match) openFile(match);
      };
    });
  }

  // ── Search ──

  function setupSearch() {
    var input = $('#search-input');
    input.addEventListener('input', function() {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(function() { doSearch(input.value); }, 150);
    });
  }

  async function doSearch(q) {
    if (!q.trim()) { clearSearch(); return; }
    var results = await (await fetch('/api/search?q=' + encodeURIComponent(q))).json();
    renderSidebar(new Set(results.map(function(r) { return r.path; })));
    showSearchResults(q, results);
  }

  function showSearchResults(query, results) {
    var total = results.reduce(function(s, r) { return s + r.matches.length; }, 0);
    var html = '<div class="search-results">' +
      '<div class="search-header">' + total + ' results across ' + results.length +
      ' files for "<strong>' + esc(query) + '</strong>"</div>';

    results.forEach(function(r) {
      html += '<div class="search-result-group">' +
        '<div class="search-result-file" data-path="' + esc(r.path) + '">' +
        esc(r.title) + ' <span style="color:var(--text-tertiary);font-weight:400">— ' + esc(r.path) + '</span></div>';

      r.matches.forEach(function(m) {
        // Feature 4: Store headingId on search result hit
        var headingAttr = m.headingId ? ' data-heading="' + esc(m.headingId) + '"' : '';
        html += '<div class="search-result-hit" data-path="' + esc(r.path) + '"' + headingAttr + '>' +
          '<div class="search-result-text">' + highlightText(m.text, query) + '</div></div>';
      });
      html += '</div>';
    });

    html += '</div>';
    $('#content').innerHTML = html;

    // Feature 4: Click search result -> scroll to matched section
    // Use event delegation on the container to handle clicks on child elements
    var container = $('.search-results');
    if (container) {
      container.addEventListener('click', function(e) {
        var hit = e.target.closest('.search-result-hit');
        var fileEl = e.target.closest('.search-result-file');
        var el = hit || fileEl;
        if (!el) return;
        var path = el.dataset.path;
        var heading = el.dataset.heading || null;
        var f = allFiles.find(function(x) { return x.path === path; });
        if (f) {
          clearSearchSilent();
          openFile(f, heading);
        }
      });
    }
  }

  function highlightText(text, query) {
    var safe = esc(text);
    var words = query.trim().split(/\s+/);
    words.forEach(function(word) {
      if (word.length < 2) return;
      var re = new RegExp('(' + escRe(word) + ')', 'gi');
      safe = safe.replace(re, '<mark>$1</mark>');
    });
    return safe;
  }

  function clearSearchSilent() {
    $('#search-input').value = '';
    renderSidebar(computeMatchSet());
  }

  function clearSearch() {
    $('#search-input').value = '';
    renderSidebar(computeMatchSet());
    if (currentFile) openFile(currentFile);
    else showEmpty();
  }

  function clearSidebarFilter() {
    var input = $('#sidebar-filter');
    if (input) input.value = '';
    sidebarFilterQuery = '';
    activeTag = null;
    renderSidebar();
  }

  // ── WebSocket ──

  function setupWS() {
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/ws');
    ws.onopen = function() { hideConnectionBanner(); };
    ws.onerror = function() { showConnectionBanner(); };
    ws.onmessage = async function(ev) {
      var msg = JSON.parse(ev.data);
      if (msg.type === 'fileChange') {
        await loadFiles();
        if (!msg.path) {
          // Directory switch — reload and show first file
          if (allFiles.length > 0) {
            updateChangeFolderLink();
            await openFile(allFiles[0]);
          }
          return;
        }
        if (msg.deleted && currentFile && currentFile.path === msg.path) {
          currentFile = null; showEmpty();
        } else if (currentFile && currentFile.path === msg.path) {
          if (isEditing) {
            showToast('File changed on disk (editing)');
          } else {
            openFile(currentFile);
          }
        }
        if (!isEditing) showToast(msg.path + (msg.deleted ? ' removed' : ' updated'));
      }
      if (msg.type === 'init-complete') {
        await loadFiles();
        if (allFiles.length > 0) {
          updateChangeFolderLink();
          await openFile(allFiles[0]);
        }
      }
    };
    ws.onclose = function() { showConnectionBanner(); setTimeout(setupWS, 2000); };
  }

  function showToast(msg) {
    var t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(function() { t.classList.remove('show'); }, 2000);
  }

  // ── AI Chat ──

  var aiEnabled = false;
  var chatOpen = false;
  var chatHistory = [];
  var chatStreaming = false;

  async function checkAI() {
    try {
      var stats = await (await fetch('/api/stats')).json();
      aiEnabled = !!stats.aiEnabled;
      if (aiEnabled) {
        $('#chat-toggle').style.display = 'flex';
        $('#chat-toggle').onclick = toggleChat;
        $('#chat-send').onclick = sendChat;
        $('#chat-clear').onclick = clearChat;
        var input = $('#chat-input');
        input.addEventListener('keydown', function(e) {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendChat();
          }
        });
        // Auto-resize textarea
        input.addEventListener('input', function() {
          input.style.height = 'auto';
          input.style.height = Math.min(input.scrollHeight, 100) + 'px';
        });
      }
    } catch(e) {}
  }

  function toggleChat() {
    chatOpen = !chatOpen;
    var panel = $('#chat-panel');
    var toc = $('#toc-panel');
    var btn = $('#chat-toggle');
    if (chatOpen) {
      panel.style.display = 'flex';
      if (toc) toc.style.display = 'none';
      btn.classList.add('active');
      $('#chat-input').focus();
    } else {
      panel.style.display = 'none';
      if (toc) toc.style.display = '';
      btn.classList.remove('active');
    }
  }

  function clearChat() {
    chatHistory = [];
    $('#chat-messages').innerHTML = '';
  }

  function appendChatMsg(role, content) {
    var msgs = $('#chat-messages');
    var div = document.createElement('div');
    div.className = 'chat-msg chat-msg-' + role;
    if (role === 'assistant') {
      div.innerHTML = renderSimpleMarkdown(content);
    } else if (role === 'error') {
      div.className = 'chat-msg chat-msg-error';
      div.textContent = content;
    } else {
      div.textContent = content;
    }
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
    return div;
  }

  // Markdown renderer for chat messages
  function renderSimpleMarkdown(text) {
    var html = text
      // Code blocks (must be first)
      .replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>')
      // Inline code
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      // Bold
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      // Italic
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      // Headings (## and ###)
      .replace(/^### (.+)$/gm, '<h4>$1</h4>')
      .replace(/^## (.+)$/gm, '<h3>$1</h3>')
      // Blockquotes
      .replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>')
      // Bullet lists
      .replace(/^- (.+)$/gm, '<li>$1</li>')
      // Citation links: [filename#section] → clickable link
      .replace(/\[([^\]]+\.md(?:#[^\]]*)?)\]/g, function(_, ref) {
        var parts = ref.split('#');
        var file = parts[0];
        var anchor = parts[1] || '';
        var display = anchor ? file + ' → ' + anchor.replace(/-/g, ' ') : file;
        return '<a class="chat-citation" data-path="' + file + '" data-anchor="' + anchor + '" title="' + ref + '">' + display + '</a>';
      })
      // Paragraphs
      .replace(/\n\n/g, '</p><p>')
      .replace(/\n/g, '<br>')
      .replace(/^/, '<p>').replace(/$/, '</p>')
      .replace(/<p><\/p>/g, '')
      // Clean up list items
      .replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>')
      .replace(/<\/ul>\s*<ul>/g, '');
    return html;
  }

  async function sendChat() {
    if (chatStreaming) return;
    var input = $('#chat-input');
    var question = input.value.trim();
    if (!question) return;

    input.value = '';
    input.style.height = 'auto';

    appendChatMsg('user', question);
    chatHistory.push({ role: 'user', content: question });

    chatStreaming = true;
    $('#chat-send').disabled = true;

    var msgDiv = appendChatMsg('assistant', '');
    var fullText = '';
    var renderPending = false;

    function scheduleRender() {
      if (renderPending) return;
      renderPending = true;
      requestAnimationFrame(function() {
        renderPending = false;
        msgDiv.innerHTML = renderSimpleMarkdown(fullText);
        // Wire up citation click handlers
        msgDiv.querySelectorAll('.chat-citation').forEach(function(el) {
          el.onclick = function(e) {
            e.preventDefault();
            var path = el.dataset.path;
            var f = allFiles.find(function(x) { return x.path === path; });
            if (f) { toggleChat(); openFile(f, el.dataset.anchor || null); }
          };
        });
        $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
      });
    }

    try {
      var res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: question, history: chatHistory.slice(0, -1) }),
      });

      if (!res.ok) {
        var err = await res.json();
        appendChatMsg('error', err.error || 'Request failed');
        chatStreaming = false;
        $('#chat-send').disabled = false;
        return;
      }

      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buffer = '';

      while (true) {
        var result = await reader.read();
        if (result.done) break;

        buffer += decoder.decode(result.value, { stream: true });
        var lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (var i = 0; i < lines.length; i++) {
          var line = lines[i];
          if (line.startsWith('data: ')) {
            var data = line.slice(6);
            if (data === '[DONE]') break;
            try {
              var parsed = JSON.parse(data);
              if (parsed.type === 'text') {
                fullText += parsed.text;
                scheduleRender();
              } else if (parsed.type === 'error') {
                appendChatMsg('error', parsed.text);
              }
            } catch(e) {}
          }
        }
      }

      // Final render after stream completes
      if (fullText) {
        msgDiv.innerHTML = renderSimpleMarkdown(fullText);
        msgDiv.querySelectorAll('.chat-citation').forEach(function(el) {
          el.onclick = function(e) {
            e.preventDefault();
            var path = el.dataset.path;
            var f = allFiles.find(function(x) { return x.path === path; });
            if (f) { toggleChat(); openFile(f, el.dataset.anchor || null); }
          };
        });
        $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
        chatHistory.push({ role: 'assistant', content: fullText });
      }
    } catch(e) {
      appendChatMsg('error', 'Connection error: ' + e.message);
    }

    chatStreaming = false;
    $('#chat-send').disabled = false;
  }

  // ── Feature 7: Quick file switcher (⌘P) ──

  var paletteOpen = false;

  function openPalette() {
    if (paletteOpen) return;
    paletteOpen = true;
    var o = document.createElement('div');
    o.className = 'palette-overlay';
    o.onclick = function(e) { if (e.target === o) closePalette(); };
    o.innerHTML = '<div class="palette">' +
      '<input class="palette-input" placeholder="Type to find a file..." autofocus>' +
      '<div class="palette-results"></div></div>';
    document.body.appendChild(o);

    var input = o.querySelector('.palette-input');
    var results = o.querySelector('.palette-results');
    var activeIdx = 0;
    // autofocus doesn't work on dynamically added elements — focus explicitly
    requestAnimationFrame(function() { input.focus(); });

    function render(query) {
      var filtered = allFiles;
      if (query) {
        var q = query.toLowerCase();
        filtered = allFiles.filter(function(f) {
          return f.title.toLowerCase().includes(q) || f.path.toLowerCase().includes(q);
        }).sort(function(a, b) {
          // Prefer title-start matches
          var aTitle = a.title.toLowerCase().indexOf(q) === 0 ? 0 : 1;
          var bTitle = b.title.toLowerCase().indexOf(q) === 0 ? 0 : 1;
          return aTitle - bTitle;
        });
      }
      filtered = filtered.slice(0, 12);
      activeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1));

      results.innerHTML = '';
      filtered.forEach(function(f, i) {
        var el = document.createElement('div');
        el.className = 'palette-item' + (i === activeIdx ? ' active' : '');
        el.dataset.idx = i;
        el.dataset.path = f.path;
        el.innerHTML = '<span class="palette-item-title">' + highlightChars(f.title, query) + '</span>' +
          '<span class="palette-item-path">' + esc(f.path) + '</span>';
        el.onmouseenter = function() {
          activeIdx = i;
          results.querySelectorAll('.palette-item').forEach(function(it, j) {
            it.classList.toggle('active', j === i);
          });
        };
        el.onclick = function(e) {
          e.stopPropagation();
          closePalette();
          openFile(f);
        };
        results.appendChild(el);
      });
      return filtered;
    }

    function highlightChars(title, query) {
      if (!query) return esc(title);
      var safe = esc(title);
      var q = query.toLowerCase();
      var re = new RegExp('(' + escRe(q) + ')', 'gi');
      return safe.replace(re, '<strong>$1</strong>');
    }

    render('');

    input.addEventListener('input', function() { activeIdx = 0; render(input.value); });
    input.addEventListener('keydown', function(e) {
      var items = results.querySelectorAll('.palette-item');
      if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, items.length - 1); render(input.value); }
      if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(activeIdx - 1, 0); render(input.value); }
      if (e.key === 'Enter') {
        e.preventDefault();
        var active = items[activeIdx];
        if (active) active.click();
      }
      if (e.key === 'Escape') { closePalette(); }
    });
  }

  function closePalette() {
    paletteOpen = false;
    var o = $('.palette-overlay');
    if (o) o.remove();
  }

  // ── Keyboard ──

  function setupKeys() {
    document.addEventListener('keydown', function(e) {
      // Save in editor
      if ((e.metaKey || e.ctrlKey) && e.key === 's' && isEditing) {
        e.preventDefault();
        var ta = $('.editor-textarea');
        var st = $('.save-status');
        if (ta && st) saveFile(ta, st);
        return;
      }
      // Quick switcher
      if ((e.metaKey || e.ctrlKey) && e.key === 'p') { e.preventDefault(); openPalette(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); $('#search-input').focus(); return; }
      if (e.key === 'Escape') {
        if (paletteOpen) { closePalette(); return; }
        $('#search-input').blur(); clearSearch(); closeModal();
        return;
      }
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === '?') showModal();
      if ((e.key === 't' || e.key === 'T') && !e.metaKey && !e.ctrlKey) toggleTheme();
      if (e.metaKey && e.key === '[') { e.preventDefault(); navFile(-1); }
      if (e.metaKey && e.key === ']') { e.preventDefault(); navFile(1); }
    });
  }

  function navFile(d) {
    if (!currentFile) return;
    var i = allFiles.findIndex(function(f) { return f.path === currentFile.path; });
    if (i + d >= 0 && i + d < allFiles.length) openFile(allFiles[i + d]);
  }

  function showModal() {
    closeModal();
    var o = document.createElement('div');
    o.className = 'modal-overlay';
    o.onclick = function(e) { if (e.target === o) closeModal(); };
    o.innerHTML = '<div class="modal"><h3>Keyboard Shortcuts</h3>' +
      '<div class="modal-row"><span>Quick open</span><span class="modal-key">⌘P</span></div>' +
      '<div class="modal-row"><span>Search</span><span class="modal-key">⌘K</span></div>' +
      '<div class="modal-row"><span>Close / Clear</span><span class="modal-key">Esc</span></div>' +
      '<div class="modal-row"><span>Prev file</span><span class="modal-key">⌘[</span></div>' +
      '<div class="modal-row"><span>Next file</span><span class="modal-key">⌘]</span></div>' +
      '<div class="modal-row"><span>Theme</span><span class="modal-key">T</span></div>' +
      '<div class="modal-row"><span>Print</span><span class="modal-key">⌘P (in doc)</span></div>' +
      '<div class="modal-row"><span>Shortcuts</span><span class="modal-key">?</span></div>' +
      '</div>';
    document.body.appendChild(o);
  }

  function closeModal() { var o = $('.modal-overlay'); if (o) o.remove(); }

  var currentCwd = '';

  function showEmpty(prefillPath) {
    var hasFiles = allFiles && allFiles.length > 0;
    if (hasFiles && !prefillPath) return;

    var pathVal = prefillPath || currentCwd || '';

    var backBtn = (_prevFiles && _prevFiles.length > 0)
      ? '<button class="back-btn" onclick="window.__goBack()">&#8592; Back to docs</button>'
      : '';

    $('#content').innerHTML = '<div class="empty-state">' +
      backBtn +
      '<h2>Welcome to markopolo</h2>' +
      '<p class="empty-subtitle">Point to a folder to get started</p>' +
      '<div class="picker-box">' +
        '<label class="picker-label" for="folder-path">Folder path</label>' +
        '<div class="path-input-wrap">' +
          '<input type="text" id="folder-path" class="path-input" placeholder="/path/to/your/project" value="' + esc(pathVal) + '">' +
          '<button onclick="window.__validatePath()" class="path-go-btn" title="Go">&#8594;</button>' +
        '</div>' +
        '<div id="folder-contents" class="folder-list" style="display:none"></div>' +
        '<div id="folder-status" class="folder-status" style="display:none"></div>' +
        '<div id="path-actions" style="display:none"></div>' +
        '<div id="init-status"></div>' +
      '</div>' +
    '</div>';
    $('#toc-list').innerHTML = '';

    // Fill path from server stats if empty
    if (!pathVal) {
      fetch('/api/stats').then(function(r) { return r.json(); }).then(function(stats) {
        currentCwd = stats.cwd || '';
        var inp = document.getElementById('folder-path');
        if (inp && !inp.value && currentCwd) {
          inp.value = currentCwd;
          window.__validatePath();
        }
      }).catch(function() {});
    }

    var input = document.getElementById('folder-path');
    if (input) {
      input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') window.__validatePath();
      });
      if (pathVal) input.focus();
    }

    if (pathVal) {
      window.__validatePath();
    }
  }

  window.__validatePath = async function() {
    var input = document.getElementById('folder-path');
    var contentsEl = document.getElementById('folder-contents');
    var actionsEl = document.getElementById('path-actions');
    var statusEl = document.getElementById('init-status');
    var folderStatus = document.getElementById('folder-status');
    if (!input) return;

    var targetPath = input.value.trim();
    if (!targetPath) return;

    // Reset
    if (contentsEl) contentsEl.style.display = 'none';
    if (actionsEl) { actionsEl.style.display = 'none'; actionsEl.innerHTML = ''; }
    if (statusEl) { statusEl.textContent = ''; statusEl.className = ''; }
    if (folderStatus) { folderStatus.style.display = 'none'; folderStatus.innerHTML = ''; }

    try {
      var res = await fetch('/api/validate-path?path=' + encodeURIComponent(targetPath));
      var info = await res.json();

      if (!info.exists || !info.isDirectory) {
        if (statusEl) {
          statusEl.textContent = 'Path does not exist or is not a directory.';
          statusEl.className = 'init-status-error';
        }
        return;
      }

      // Show subdirectories for navigation
      var dirRes = await fetch('/api/list-dir?path=' + encodeURIComponent(targetPath));
      var dirs = await dirRes.json();

      if (dirs.length > 0 && contentsEl) {
        var parentPath = targetPath.replace(/\/[^/]+\/?$/, '') || '/';
        var html = '<div class="folder-item folder-item-parent" data-path="' + esc(parentPath) + '"><span class="folder-item-icon">&#8593;</span> ..</div>';
        dirs.forEach(function(d) {
          html += '<div class="folder-item" data-path="' + esc(targetPath.replace(/\/$/, '') + '/' + d) + '"><span class="folder-item-icon">&#9656;</span> ' + esc(d) + '</div>';
        });
        contentsEl.innerHTML = html;
        contentsEl.style.display = 'block';
        contentsEl.querySelectorAll('.folder-item').forEach(function(el) {
          el.onclick = function() {
            input.value = el.dataset.path;
            window.__validatePath();
          };
        });
      } else if (contentsEl) {
        contentsEl.style.display = 'none';
      }

      // Fetch module info for richer status
      var moduleNames = [];
      var totalModules = 0;
      var staleModules = 0;
      if (info.hasGeneratedDocs) {
        try {
          var modRes = await fetch('/api/modules');
          var modData = await modRes.json();
          var mods = modData.modules || {};
          for (var mk in mods) {
            totalModules++;
            moduleNames.push(mk);
            if (mods[mk].stale) staleModules++;
          }
        } catch(e) {}
      }

      // Show what was detected — specific but compact
      if (folderStatus) {
        var statusHtml = '';
        if (info.hasGeneratedDocs && totalModules > 0) {
          var names = moduleNames.slice(0, 5).map(function(n) { return '<strong>' + esc(n) + '</strong>'; }).join(', ');
          if (moduleNames.length > 5) names += ' +' + (moduleNames.length - 5) + ' more';
          statusHtml = '<span class="folder-status-dot"></span> Docs: ' + names;
        } else if (info.hasMarkdown) {
          statusHtml = '<span class="folder-status-dot"></span> Found markdown files' + (info.hasSource ? ' and source code' : '');
        } else if (info.hasSource) {
          statusHtml = '<span class="folder-status-dot"></span> Found source code in this folder';
        } else {
          statusHtml = '<span class="folder-status-dot folder-status-dot-empty"></span> No markdown or source files found here. Try a subfolder.';
        }
        folderStatus.innerHTML = statusHtml;
        folderStatus.style.display = 'flex';
      }

      // Show action buttons
      if (actionsEl) {
        var btns = '';
        var hasDocs = info.hasMarkdown || info.hasGeneratedDocs;
        if (hasDocs) {
          btns += '<button class="init-btn" onclick="window.__browseDocs()">Open docs</button>';
        }
        if (info.hasSource) {
          var genLabel = hasDocs ? 'Regenerate docs' : 'Generate docs from source';
          btns += '<button class="' + (hasDocs ? 'browse-btn' : 'init-btn') + '" onclick="window.__runInit()">' + genLabel + '</button>';
        }
        if (btns) {
          actionsEl.innerHTML = btns;
          actionsEl.style.display = 'flex';
        }
      }
    } catch(e) {
      if (statusEl) {
        statusEl.textContent = 'Error validating path: ' + e.message;
        statusEl.className = 'init-status-error';
      }
    }
  };

  window.__browseDocs = async function() {
    var input = document.getElementById('folder-path');
    var statusEl = document.getElementById('init-status');
    var btns = document.querySelectorAll('#path-actions button');
    if (!input) return;

    var targetPath = input.value.trim();
    btns.forEach(function(b) { b.disabled = true; });
    if (statusEl) {
      statusEl.textContent = 'Loading docs...';
      statusEl.className = 'init-status-progress';
    }

    try {
      var res = await fetch('/api/browse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath }),
      });
      var data = await res.json();
      if (res.ok) {
        if (data.files === 0) {
          if (statusEl) {
            statusEl.textContent = 'No markdown files found in that directory.';
            statusEl.className = 'init-status-error';
          }
          btns.forEach(function(b) { b.disabled = false; });
          return;
        }
        currentCwd = targetPath;
        await loadFiles();
        if (allFiles.length > 0) {
          await openFile(allFiles[0]);
          updateChangeFolderLink();
        }
      } else {
        if (statusEl) {
          statusEl.textContent = 'Error: ' + (data.error || 'Browse failed');
          statusEl.className = 'init-status-error';
        }
        btns.forEach(function(b) { b.disabled = false; });
      }
    } catch(e) {
      if (statusEl) {
        statusEl.textContent = 'Connection error: ' + e.message;
        statusEl.className = 'init-status-error';
      }
      btns.forEach(function(b) { b.disabled = false; });
    }
  };

  var _initAbort = null;

  window.__runInit = async function() {
    var input = document.getElementById('folder-path');
    var statusEl = document.getElementById('init-status');
    var btns = document.querySelectorAll('#path-actions button');
    if (!input || !statusEl) return;

    var targetPath = input.value.trim();

    // Check if API key is set
    var stats = null;
    try { stats = await (await fetch('/api/stats')).json(); } catch(e) {}
    var hasAi = stats && stats.aiEnabled;

    // If no API key, confirm with user before proceeding
    if (!hasAi) {
      var existing = document.getElementById('apikey-modal');
      if (existing) existing.remove();

      var confirmed = await new Promise(function(resolve) {
        var modal = document.createElement('div');
        modal.id = 'apikey-modal';
        modal.className = 'modal-overlay';
        modal.innerHTML =
          '<div class="modal-box">' +
            '<div class="modal-title">No API key set</div>' +
            '<p class="modal-desc">Without an Anthropic API key, only <strong>static analysis</strong> docs will be generated — basic structure, exports, and file maps. No AI-written descriptions or explanations.</p>' +
            '<p class="modal-desc" style="margin-bottom:0">You can add a key now, or continue without one.</p>' +
            '<div class="modal-actions" style="margin-top:16px">' +
              '<button class="modal-btn-cancel" id="nokey-cancel">Cancel</button>' +
              '<button class="browse-btn" id="nokey-addkey" style="font-size:13px;padding:7px 16px">Add API key</button>' +
              '<button class="modal-btn-save" id="nokey-continue">Continue without AI</button>' +
            '</div>' +
          '</div>';
        document.body.appendChild(modal);
        modal.addEventListener('click', function(e) {
          if (e.target === modal) { modal.remove(); resolve('cancel'); }
        });
        document.getElementById('nokey-cancel').onclick = function() { modal.remove(); resolve('cancel'); };
        document.getElementById('nokey-addkey').onclick = function() { modal.remove(); resolve('addkey'); };
        document.getElementById('nokey-continue').onclick = function() { modal.remove(); resolve('continue'); };
      });

      if (confirmed === 'cancel') return;
      if (confirmed === 'addkey') {
        window.__setApiKey();
        return;
      }
      // 'continue' — proceed with static analysis
    }

    btns.forEach(function(b) { b.disabled = true; });

    var cancelBtn = '<button class="init-cancel-btn" onclick="window.__cancelInit()">Cancel</button>';

    if (hasAi) {
      statusEl.innerHTML = '<div class="init-progress-wrap">' +
        '<div class="init-progress-msg">Generating AI-enriched docs — this may take 2-3 minutes...</div>' +
        '<div class="init-progress-bar"><div class="init-progress-fill"></div></div>' +
        '<div class="init-progress-hint">Claude is analyzing your source code and writing documentation</div>' +
        cancelBtn +
        '</div>';
    } else {
      statusEl.innerHTML = '<div class="init-progress-wrap">' +
        '<div class="init-progress-msg">Generating docs from static analysis...</div>' +
        '<div class="init-progress-bar"><div class="init-progress-fill init-progress-fast"></div></div>' +
        '<div class="init-progress-hint">No API key set — using static analysis only (fast, free). Add a key via the gear menu for AI-enriched docs.</div>' +
        cancelBtn +
        '</div>';
    }
    statusEl.className = 'init-status-progress';

    // Create abort controller for cancellation
    _initAbort = new AbortController();

    try {
      var res = await fetch('/api/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceDir: targetPath, force: true }),
        signal: _initAbort.signal,
      });
      _initAbort = null;
      var data = await res.json();
      if (res.ok) {
        statusEl.innerHTML = '';
        statusEl.textContent = 'Generated ' + data.files + ' docs! Loading...';
        statusEl.className = 'init-status-success';
        setTimeout(function() { window.location.reload(); }, 1000);
      } else {
        statusEl.innerHTML = '';
        statusEl.textContent = 'Error: ' + (data.error || 'Generation failed');
        statusEl.className = 'init-status-error';
        btns.forEach(function(b) { b.disabled = false; });
      }
    } catch(e) {
      _initAbort = null;
      if (e.name === 'AbortError') {
        statusEl.innerHTML = '';
        statusEl.textContent = 'Generation cancelled.';
        statusEl.className = 'init-status-error';
      } else {
        statusEl.innerHTML = '';
        statusEl.textContent = 'Connection error: ' + e.message;
        statusEl.className = 'init-status-error';
      }
      btns.forEach(function(b) { b.disabled = false; });
    }
  };

  window.__cancelInit = function() {
    // Cancel frontend fetch
    if (_initAbort) {
      _initAbort.abort();
      _initAbort = null;
    }
    // Cancel server-side generation
    fetch('/api/cancel-init', { method: 'POST' }).catch(function() {});
  };

  // Store previous state so we can go back from the folder picker
  var _prevFiles = null;
  var _prevFile = null;
  var _prevCwd = null;

  window.__changeFolder = async function() {
    // Save current state for "Back" button
    if (allFiles && allFiles.length > 0) {
      _prevFiles = allFiles.slice();
      _prevFile = currentFile;
      _prevCwd = currentCwd;
    }
    allFiles = [];
    currentFile = null;
    renderSidebar();
    // Fetch fresh sourceDir from server — show the project root, not the .markopolo/docs path
    try {
      var stats = await (await fetch('/api/stats')).json();
      currentCwd = stats.sourceDir || stats.cwd || currentCwd;
    } catch(e) {}
    showEmpty(currentCwd);
    setTimeout(function() {
      var input = document.getElementById('folder-path');
      if (input) {
        input.focus();
        input.select();
      }
    }, 100);
  };

  window.__goBack = async function() {
    if (_prevFiles && _prevFiles.length > 0) {
      allFiles = _prevFiles;
      currentFile = _prevFile;
      currentCwd = _prevCwd;
      _prevFiles = null;
      _prevFile = null;
      _prevCwd = null;
      renderSidebar();
      if (currentFile) {
        await openFile(currentFile);
      } else if (allFiles.length > 0) {
        await openFile(allFiles[0]);
      }
      updateChangeFolderLink();
    }
  };

  function updateChangeFolderLink() {
    var existing = document.getElementById('change-folder-link');
    if (existing) existing.remove();
    var header = $('.sidebar-header');
    if (!header) return;
    var link = document.createElement('a');
    link.id = 'change-folder-link';
    link.className = 'change-folder-link';
    link.href = '#';
    link.textContent = 'Change folder';
    link.onclick = function(e) {
      e.preventDefault();
      window.__changeFolder();
    };
    header.appendChild(link);
  }

  // ── Util ──

  function docTypeLabel() { return null; }

  function docTypeSortKey(path) {
    var parts = path.split('/');
    var fname = parts.pop().toLowerCase();
    var parentFolder = parts.length > 0 ? parts[parts.length - 1].toLowerCase() : '';
    // Reference files: named reference.md OR overview.md OR matching parent folder (e.g. generators/generators.md)
    if (fname === 'reference.md' || fname === 'overview.md' || fname === parentFolder + '.md') return 0;
    if (fname === 'api-reference.md') return 1;
    if (fname === 'data-flow.md') return 2;
    if (fname === 'dependencies.md') return 3;
    if (fname === 'files.md') return 4;
    if (fname === 'error-handling.md') return 5;
    if (fname === 'runbook.md') return 6;
    // Project-level docs
    if (fname.startsWith('readme')) return -3;
    if (fname === 'index.md') return -2;
    if (fname === 'architecture.md') return -1;
    if (fname === 'how-it-works.md') return -1;
    return 10;
  }

  // Remove the first H1 from rendered HTML — the file header already shows the title
  function stripLeadingH1(html) {
    return html.replace(/^\s*<h1[^>]*>[\s\S]*?<\/h1>\s*/, '');
  }

  function esc(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // ── Build 4: Generate card in sidebar ──

  function showGenerateCard() {
    fetch('/api/stats').then(function(r) { return r.json(); }).then(function(stats) {
      if (stats.hasSource && !stats.hasGeneratedDocs && allFiles.length > 0) {
        var el = $('#file-list');
        if (!el) return;
        var card = document.createElement('div');
        card.className = 'generate-card';
        card.innerHTML = '<div class="generate-card-title">Generate full docs</div>' +
          '<p class="generate-card-desc">Create API references, architecture diagrams, data flow maps, and more from your source code.</p>' +
          '<button class="init-btn generate-card-btn" onclick="window.__generateFromCard(this)">Generate docs</button>';
        el.appendChild(card);
      }
    }).catch(function() {});
  }

  window.__generateFromCard = async function(btn) {
    var card = btn ? btn.closest('.generate-card') : null;

    // Check if API key is set
    var stats = null;
    try { stats = await (await fetch('/api/stats')).json(); } catch(e) {}
    var hasAi = stats && stats.aiEnabled;

    if (card) {
      if (hasAi) {
        card.innerHTML = '<div class="generate-card-title">Generating docs...</div>' +
          '<div class="init-progress-bar"><div class="init-progress-fill"></div></div>' +
          '<p class="generate-card-desc">Claude is analyzing your code. This may take 2-3 minutes.</p>';
      } else {
        card.innerHTML = '<div class="generate-card-title">Generating docs...</div>' +
          '<div class="init-progress-bar"><div class="init-progress-fill init-progress-fast"></div></div>' +
          '<p class="generate-card-desc">Static analysis only (no API key). Add one via the gear menu for AI-enriched docs.</p>';
      }
    }
    try {
      var res = await fetch('/api/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: '.' }),
      });
      var data = await res.json();
      if (res.ok) {
        await loadFiles();
        if (allFiles.length > 0) {
          var readme = allFiles.find(function(f) {
            return f.path.toLowerCase() === 'readme.md';
          });
          await openFile(readme || allFiles[0]);
        }
      } else {
        showToast('Error: ' + (data.error || 'Generation failed'));
        if (btn) { btn.disabled = false; btn.textContent = 'Generate docs'; }
      }
    } catch(e) {
      showToast('Connection error: ' + e.message);
      if (btn) { btn.disabled = false; btn.textContent = 'Generate docs'; }
    }
  };

  // ── Build 5: Actions dropdown ──

  var actionsOpen = false;

  function setupActions() {
    var toggle = $('#actions-toggle');
    if (!toggle) return;
    toggle.onclick = function(e) {
      e.stopPropagation();
      toggleActions();
    };
    document.addEventListener('click', function() {
      if (actionsOpen) closeActions();
    });
  }

  function toggleActions() {
    if (actionsOpen) { closeActions(); return; }
    actionsOpen = true;
    var wrap = $('#actions-wrap');
    if (!wrap) return;
    var dd = document.createElement('div');
    dd.className = 'actions-dropdown';
    dd.id = 'actions-dropdown';
    dd.innerHTML = '<div class="actions-item" onclick="window.__setApiKey()">API key...</div>' +
      '<div class="actions-item" onclick="window.__changeFolder()">Change folder...</div>';
    dd.onclick = function(e) { e.stopPropagation(); };
    wrap.appendChild(dd);
  }

  function closeActions() {
    actionsOpen = false;
    var dd = $('#actions-dropdown');
    if (dd) dd.remove();
  }

  window.__setApiKey = async function() {
    closeActions();
    // Remove existing modal if any
    var existing = document.getElementById('apikey-modal');
    if (existing) existing.remove();

    // Check if key is already set
    var alreadySet = false;
    try {
      var stats = await (await fetch('/api/stats')).json();
      alreadySet = stats && stats.aiEnabled;
    } catch(e) {}

    var statusHtml = alreadySet
      ? '<div class="apikey-current-status apikey-set"><span class="folder-status-dot"></span> API key is set for this session</div>'
      : '<div class="apikey-current-status apikey-unset"><span class="folder-status-dot folder-status-dot-empty"></span> No API key set</div>';

    var modal = document.createElement('div');
    modal.id = 'apikey-modal';
    modal.className = 'modal-overlay';
    modal.innerHTML =
      '<div class="modal-box">' +
        '<div class="modal-title">Anthropic API Key</div>' +
        '<p class="modal-desc">Required for AI chat and AI-enriched doc generation. Your key stays in memory and is never stored to disk.</p>' +
        statusHtml +
        '<input type="password" id="apikey-input" class="modal-input" placeholder="' + (alreadySet ? 'Enter new key to replace...' : 'sk-ant-...') + '" autocomplete="off">' +
        '<div class="modal-actions">' +
          '<button class="modal-btn-cancel" onclick="document.getElementById(\'apikey-modal\').remove()">Cancel</button>' +
          '<button class="modal-btn-save" id="apikey-save-btn">' + (alreadySet ? 'Update' : 'Save') + '</button>' +
        '</div>' +
        '<div id="apikey-status"></div>' +
      '</div>';
    document.body.appendChild(modal);

    // Close on overlay click
    modal.addEventListener('click', function(e) {
      if (e.target === modal) modal.remove();
    });

    var input = document.getElementById('apikey-input');
    var saveBtn = document.getElementById('apikey-save-btn');
    input.focus();

    async function save() {
      var key = input.value.trim();
      if (!key) return;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        var res = await fetch('/api/set-api-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: key }),
        });
        if (res.ok) {
          modal.remove();
          showToast('API key saved for this session');
        } else {
          var data = await res.json();
          var st = document.getElementById('apikey-status');
          if (st) { st.textContent = data.error || 'Failed'; st.className = 'init-status-error'; }
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save';
        }
      } catch(e) {
        var st = document.getElementById('apikey-status');
        if (st) { st.textContent = 'Connection error'; st.className = 'init-status-error'; }
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save';
      }
    }

    saveBtn.onclick = save;
    input.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') save();
    });
  };

  window.__regenerateDocs = async function() {
    closeActions();
    if (!confirm('Regenerate all docs? This will overwrite existing generated docs.')) return;
    showToast('Regenerating docs...');
    try {
      var res = await fetch('/api/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: '.', force: true }),
      });
      var data = await res.json();
      if (res.ok) {
        await loadFiles();
        if (allFiles.length > 0) {
          var readme = allFiles.find(function(f) {
            return f.path.toLowerCase() === 'readme.md';
          });
          await openFile(readme || allFiles[0]);
        }
        showToast('Docs regenerated!');
      } else {
        showToast('Error: ' + (data.error || 'Regeneration failed'));
      }
    } catch(e) {
      showToast('Connection error: ' + e.message);
    }
  };

  // ── Build 7: Create README ──

  window.__createReadme = async function() {
    var projectName = (currentCwd || '').split('/').pop() || 'My Project';
    try {
      var res = await fetch('/api/create-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'README.md',
          content: '# ' + projectName + '\n\n'
        }),
      });
      if (res.ok) {
        setTimeout(function() { window.location.reload(); }, 500);
      } else {
        var data = await res.json();
        showToast('Error: ' + (data.error || 'Create failed'));
      }
    } catch(e) {
      showToast('Connection error: ' + e.message);
    }
  };

  init();
})();
