/*
 * UnIntelliJ Islands+ — loaded by VS Code's workbench.html when Islands+ is enabled.
 * Moves UnIntelliJ's project, branch and run status bar items into the title bar, where IntelliJ's
 * New UI shows them. VS Code keeps updating the moved elements; if it re-inserts one in the status
 * bar, the observer moves it back. Each one leaves a marker in the status bar, so that VS Code can still
 * add other entries next to it. It also gives notifications their bold title. No HTML strings are
 * used (VS Code enforces Trusted Types).
 *
 * Islands+ only applies while UnIntelliJ runs: the extension shows a hidden "unintellij.alive" status
 * bar entry. When it is missing (UnIntelliJ disabled, or not started after a grace period), the
 * stylesheet is switched off and VS Code looks standard again, without restarting.
 */
(function () {
  'use strict';

  // The Continue / Abort buttons of a merge or rebase under way have their own status bar entries (colored by
  // the extension itself): they are moved with the branch name so the title bar block still reads as one widget.
  var LEFT = ['unintellij.project', 'unintellij.branch.name', 'unintellij.branch.continue', 'unintellij.branch.abort'];
  var RIGHT = ['unintellij.run.selector', 'unintellij.run.run', 'unintellij.run.debug', 'unintellij.run.stop'];

  function findItem(id) {
    // Status bar entries are identified by "<extension id>.<item id>".
    return document.querySelector('[id$="' + id + '"].statusbar-item') || document.querySelector('.statusbar-item[id$="' + id + '"]');
  }

  function container(side) {
    var titlebar = document.querySelector('.part.titlebar');
    if (!titlebar) {
      return undefined;
    }
    var existing = titlebar.querySelector('.unintellij-titlebar-widgets.' + side);
    if (existing) {
      return existing;
    }
    var host = titlebar.querySelector(side === 'left' ? '.titlebar-left' : '.titlebar-right');
    if (!host) {
      return undefined;
    }
    var element = document.createElement('div');
    element.className = 'unintellij-titlebar-widgets ' + side;
    if (side === 'left') {
      host.appendChild(element);
    } else {
      // Next to VS Code's own title bar buttons (layout, accounts), not right after the title.
      host.insertBefore(element, host.querySelector('.update-toolbar-container, .action-toolbar-container, .window-controls-container'));
    }
    return element;
  }

  /** The entries in the title bar, each with the (invisible) marker of its place in the status bar. */
  var markers = new Map();

  /**
   * VS Code adds an entry to the status bar with `insertBefore(entry, neighbour)`, which throws, and loses the
   * entry, when the neighbour is in the title bar: the entry then goes before the marker of that neighbour.
   */
  function acceptMovedNeighbours(items) {
    if (Object.prototype.hasOwnProperty.call(items, 'insertBefore')) {
      return;
    }
    items.insertBefore = function (entry, neighbour) {
      var marker = neighbour && neighbour.parentNode !== items && markers.get(neighbour);
      return window.Node.prototype.insertBefore.call(items, entry, marker || neighbour);
    };
  }

  function leaveMarker(item) {
    var marker = document.createComment('');
    acceptMovedNeighbours(item.parentNode);
    item.parentNode.insertBefore(marker, item);
    markers.set(item, marker);
  }

  /** Forgets the entries VS Code removed, or put back in the status bar itself. */
  function cleanMarkers() {
    markers.forEach(function (marker, item) {
      if (!item.closest('.unintellij-titlebar-widgets')) {
        marker.remove();
        markers.delete(item);
      }
    });
  }

  function place(ids, side) {
    var target = container(side);
    if (!target) {
      return;
    }
    // In the declared order. An item already in its place is left alone: moving it would call this again (see
    // the observer), without end, and a button moved between the press and the release of the mouse gets no click.
    var index = 0;
    ids.forEach(function (id) {
      var item = findItem(id);
      if (item) {
        var there = target.children[index++];
        if (there !== item) {
          if (!item.closest('.unintellij-titlebar-widgets')) {
            leaveMarker(item);
          }
          target.insertBefore(item, there || null);
        }
      }
    });
  }

  /**
   * IntelliJ's Project tool window is the first button of the left stripe. VS Code always lists an
   * extension's activity bar button after its own: give Project's the first place.
   */
  function projectFirst() {
    var bar = document.querySelector('.part.activitybar');
    var items = document.querySelectorAll('.part.activitybar .action-item');
    // Only the vertical stripe: the buttons are stacked blocks, which a flex column can reorder.
    if (!bar || !items.length || bar.offsetHeight <= bar.offsetWidth) {
      return;
    }
    Array.prototype.forEach.call(items, function (item) {
      var list = item.parentElement;
      if (list && list.closest('.composite-bar') && list.style.display !== 'flex') {
        list.style.display = 'flex';
        list.style.flexDirection = 'column';
      }
      var labelled = item.matches('[aria-label]') ? item : item.querySelector('[aria-label]');
      var label = (labelled && labelled.getAttribute('aria-label')) || '';
      var first = /^(Project|Projet)(\s|$|\()/.test(label);
      var order = first ? '-1' : '';
      if (item.style.order !== order) {
        item.style.order = order;
      }
    });
  }

  /** IntelliJ colors the branch widget counts: blue ↙ incoming, green ↗ outgoing. */
  function colorCounts() {
    var item = findItem('unintellij.branch.name');
    if (!item) {
      return;
    }
    var walker = document.createTreeWalker(item, window.NodeFilter.SHOW_TEXT);
    var nodes = [];
    for (var node = walker.nextNode(); node; node = walker.nextNode()) {
      if (/[↙↗]\d/.test(node.nodeValue) && !(node.parentElement && node.parentElement.classList.contains('unintellij-count'))) {
        nodes.push(node);
      }
    }
    nodes.forEach(function (textNode) {
      var parts = textNode.nodeValue.split(/([↙↗]\d+)/);
      var fragment = document.createDocumentFragment();
      parts.forEach(function (part) {
        if (!part) {
          return;
        }
        if (/^[↙↗]\d+$/.test(part)) {
          var span = document.createElement('span');
          span.className = 'unintellij-count ' + (part[0] === '↙' ? 'incoming' : 'outgoing');
          span.textContent = part;
          fragment.appendChild(span);
        } else {
          fragment.appendChild(document.createTextNode(part));
        }
      });
      textNode.parentNode.replaceChild(fragment, textNode);
    });
  }

  /** A first sentence followed by another one (not an abbreviation or a number: "e.g. X", "1. X"). */
  var TITLE = /^.{0,80}?[^.\s]{2}\s?[.!?…](?=\s+[^\s\p{Ll}])/u;

  /** VS Code's notifications are one text: when it has several sentences, the first one is IntelliJ's bold title. */
  function titleNotifications() {
    document.querySelectorAll('.notification-list-item-message > span').forEach(function (message) {
      // The title itself, once made, starts with an element.
      var text = message.firstChild;
      var found = text && text.nodeType === window.Node.TEXT_NODE && TITLE.exec(text.nodeValue);
      if (!found) {
        return;
      }
      text.splitText(found[0].length);
      var title = el('span', 'unintellij-notification-title');
      message.insertBefore(title, text);
      title.appendChild(text);
    });
  }

  /**
   * IntelliJ opens the project and branch popups under the widget clicked, not in the middle of the
   * window: a quick input shown right after a click on a left title bar widget is moved under it.
   */
  var anchor = null;
  document.addEventListener(
    'mousedown',
    function (event) {
      var item = event.target && event.target.closest && event.target.closest('.unintellij-titlebar-widgets.left .statusbar-item');
      anchor = item ? { rect: item.getBoundingClientRect(), until: Date.now() + 2000 } : null;
    },
    true,
  );

  function quickInputChanged(widget) {
    var visible = widget.style.display !== 'none' && widget.offsetParent !== null;
    if (!visible) {
      widget.classList.remove('unintellij-anchored');
      return;
    }
    if (anchor && Date.now() < anchor.until && !widget.classList.contains('unintellij-anchored')) {
      var parent = widget.offsetParent.getBoundingClientRect();
      widget.style.setProperty('--unintellij-anchor-left', Math.max(4, anchor.rect.left - parent.left) + 'px');
      widget.style.setProperty('--unintellij-anchor-top', anchor.rect.bottom - parent.top + 4 + 'px');
      widget.classList.add('unintellij-anchored');
      anchor = null;
    }
  }

  var watchedQuickInput = null;
  function watchQuickInput() {
    var widget = document.querySelector('.quick-input-widget');
    if (!widget || widget === watchedQuickInput) {
      return;
    }
    watchedQuickInput = widget;
    new MutationObserver(function () {
      quickInputChanged(widget);
    }).observe(widget, { attributes: true, attributeFilter: ['style'] });
    quickInputChanged(widget);
  }

  var ALIVE = 'unintellij.alive';

  // --- Show Usages popup ------------------------------------------------------------------------
  /*
   * IntelliJ's Show Usages popup, which VS Code's API cannot draw: UnIntelliJ sends the usages (code
   * already colored) over a WebSocket on 127.0.0.1 whose port and secret it puts in the hidden
   * "alive" status bar entry, and gets back the one to open.
   */
  var PROTOCOL = 1;
  var bridge = null;
  var bridgeAddress = null;

  function connectBridge() {
    var item = findItem(ALIVE);
    var label = item && (item.getAttribute('aria-label') || (item.querySelector('[aria-label]') || { getAttribute: function () { return ''; } }).getAttribute('aria-label'));
    var match = label && /unintellij-bridge (\d+) ([0-9a-f]+)/.exec(label);
    if (!match || match[0] === bridgeAddress) {
      return;
    }
    bridgeAddress = match[0];
    if (bridge) {
      bridge.close();
    }
    var socket = new window.WebSocket('ws://127.0.0.1:' + match[1] + '/?token=' + match[2]);
    socket.onopen = function () {
      socket.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL }));
      sentTheme = null;
      sendTheme();
    };
    socket.onmessage = function (event) {
      var message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === 'usages') {
        showUsages(message);
      } else if (message.type === 'locate') {
        locate(message.entry);
      }
    };
    socket.onclose = function () {
      if (bridge === socket) {
        bridge = null;
        bridgeAddress = null;
      }
    };
    bridge = socket;
  }

  /** Where an entry is: UnIntelliJ opens its menu under it in the title bar, above it in the status bar. */
  function locate(entry) {
    var item = findItem(entry);
    if (item) {
      var rect = item.getBoundingClientRect();
      send({ type: 'located', entry: entry, left: rect.left, top: item.closest('.unintellij-titlebar-widgets') ? rect.bottom + 4 : undefined });
    }
  }

  /** The window's classes name the theme it shows: UnIntelliJ colors popup code with that theme. */
  var sentTheme = null;
  function sendTheme() {
    var workbench = document.querySelector('.monaco-workbench');
    var classes = workbench ? workbench.className : '';
    if (classes !== sentTheme && bridge && bridge.readyState === window.WebSocket.OPEN) {
      sentTheme = classes;
      send({ type: 'theme', classes: classes.split(/\s+/).filter(Boolean) });
    }
  }

  function send(message) {
    if (bridge && bridge.readyState === window.WebSocket.OPEN) {
      bridge.send(JSON.stringify(message));
    }
  }

  function el(tag, className, text) {
    var element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text !== undefined) {
      element.textContent = text;
    }
    return element;
  }

  /** The code of a row: colored segments, the usage itself marked. */
  function codeElement(row) {
    var code = el('span', 'unintellij-usage-code');
    var offset = 0;
    row.segments.forEach(function (segment) {
      var text = segment.text;
      var start = offset;
      var end = offset + text.length;
      offset = end;
      // Split the segment where the usage starts and ends.
      var cuts = [0, text.length];
      if (row.match) {
        [row.match[0], row.match[1]].forEach(function (cut) {
          if (cut > start && cut < end) {
            cuts.push(cut - start);
          }
        });
      }
      cuts.sort(function (a, b) {
        return a - b;
      });
      for (var i = 0; i + 1 < cuts.length; i++) {
        if (cuts[i] === cuts[i + 1]) {
          continue;
        }
        var span = el('span', null, text.slice(cuts[i], cuts[i + 1]));
        if (segment.color) {
          span.style.color = segment.color;
        }
        if (segment.bold) {
          span.style.fontWeight = 'bold';
        }
        if (segment.italic) {
          span.style.fontStyle = 'italic';
        }
        if (segment.underline || segment.strikethrough) {
          span.style.textDecoration = (segment.underline ? 'underline ' : '') + (segment.strikethrough ? 'line-through' : '');
        }
        var at = start + cuts[i];
        if (row.match && at >= row.match[0] && at < row.match[1]) {
          span.className = 'unintellij-usage-match';
        }
        code.appendChild(span);
      }
    });
    return code;
  }

  var usages = null;

  function closeUsages(picked) {
    if (!usages) {
      return;
    }
    var state = usages;
    usages = null;
    state.element.remove();
    if (!picked) {
      send({ type: 'closed', id: state.id });
    }
  }

  function pick(index, toSide) {
    var state = usages;
    if (!state || index < 0) {
      return;
    }
    closeUsages(true);
    send({ type: 'open', id: state.id, index: index, toSide: !!toSide });
  }

  /** Under the caret of the focused editor, like IntelliJ; else near the top of the window. */
  function anchorPoint() {
    var cursor = document.querySelector('.monaco-editor.focused .cursors-layer .cursor') || document.querySelector('.monaco-editor .cursors-layer .cursor');
    var rect = cursor && cursor.getBoundingClientRect();
    if (rect && rect.width + rect.height > 0) {
      return { x: rect.left, y: rect.bottom + 2 };
    }
    return { x: window.innerWidth / 2 - 300, y: 80 };
  }

  function showUsages(message) {
    closeUsages(false);
    var popup = el('div', 'unintellij-usages');
    // The code in the editor's font, like IntelliJ (VS Code sets it on editors only).
    var lines = document.querySelector('.monaco-editor .view-lines');
    if (lines) {
      var font = window.getComputedStyle(lines);
      popup.style.setProperty('--unintellij-code-font', font.fontFamily);
      popup.style.setProperty('--unintellij-code-size', font.fontSize);
    }
    popup.tabIndex = -1;
    var header = el('div', 'unintellij-usages-header');
    var title = el('span', 'unintellij-usages-title');
    title.appendChild(document.createTextNode(message.title + ' '));
    title.appendChild(el('b', null, message.symbol));
    title.appendChild(document.createTextNode(' '));
    title.appendChild(el('span', 'unintellij-usages-scope', message.scope));
    header.appendChild(title);
    header.appendChild(el('span', 'unintellij-usages-count', message.count));
    var search = el('span', 'unintellij-usages-search');
    header.appendChild(search);
    popup.appendChild(header);
    var list = el('div', 'unintellij-usages-list');
    popup.appendChild(list);
    var empty = el('div', 'unintellij-usages-empty', message.empty);
    popup.appendChild(empty);

    var rows = message.rows.map(function (row, index) {
      var element = el('div', 'unintellij-usage' + (row.test ? ' test' : ''));
      element.title = row.path && row.path + ':' + row.line;
      if (row.icon) {
        var icon = el('img', 'unintellij-usage-icon');
        icon.src = row.icon;
        icon.alt = '';
        element.appendChild(icon);
      }
      element.appendChild(codeElement(row));
      var location = el('span', 'unintellij-usage-location');
      location.appendChild(document.createTextNode(row.file + ' '));
      location.appendChild(el('span', 'unintellij-usage-line', String(row.line)));
      element.appendChild(location);
      element.addEventListener('mousedown', function (event) {
        event.preventDefault();
      });
      element.addEventListener('click', function (event) {
        pick(index, event.shiftKey || event.altKey);
      });
      element.addEventListener('mousemove', function () {
        if (usages && usages.selected !== index) {
          select(index, false);
        }
      });
      list.appendChild(element);
      var text = row.segments
        .map(function (s) {
          return s.text;
        })
        .join('');
      return { element: element, index: index, text: (text + ' ' + row.file).toLowerCase() };
    });

    usages = { id: message.id, element: popup, list: list, rows: rows, visible: rows.slice(), selected: message.selected || 0, filter: '', search: search, empty: empty, shownAt: Date.now() };
    // Inside the workbench, for the theme's colors (CSS variables) and its light / dark class.
    (document.querySelector('.monaco-workbench') || document.body).appendChild(popup);
    var point = anchorPoint();
    var width = popup.offsetWidth;
    var height = popup.offsetHeight;
    var left = Math.max(8, Math.min(point.x - 30, window.innerWidth - width - 8));
    var top = point.y;
    if (top + height > window.innerHeight - 8) {
      // No room below the caret: above it, like IntelliJ.
      top = Math.max(8, point.y - height - 24);
    }
    popup.style.left = left + 'px';
    popup.style.top = top + 'px';
    applyFilter();
    select(usages.selected, true);
    popup.focus();
  }

  function select(index, reveal) {
    if (!usages) {
      return;
    }
    usages.rows.forEach(function (row) {
      row.element.classList.toggle('selected', row.index === index);
    });
    usages.selected = index;
    var row = usages.rows[index];
    if (reveal && row) {
      row.element.scrollIntoView({ block: 'nearest' });
    }
  }

  /** IntelliJ's speed search: typing keeps the rows containing the text (code or file name). */
  function applyFilter() {
    var filter = usages.filter.toLowerCase();
    usages.visible = usages.rows.filter(function (row) {
      var shown = !filter || row.text.indexOf(filter) >= 0;
      row.element.style.display = shown ? '' : 'none';
      return shown;
    });
    usages.search.textContent = usages.filter;
    usages.search.style.display = usages.filter ? '' : 'none';
    usages.empty.style.display = usages.visible.length ? 'none' : '';
    if (!usages.visible.some(function (row) {
      return row.index === usages.selected;
    })) {
      select(usages.visible.length ? usages.visible[0].index : -1, true);
    }
  }

  function move(delta) {
    var visible = usages.visible;
    if (!visible.length) {
      return;
    }
    var at = visible.findIndex(function (row) {
      return row.index === usages.selected;
    });
    var next = Math.max(0, Math.min(visible.length - 1, (at < 0 ? 0 : at) + delta));
    select(visible[next].index, true);
  }

  var PAGE = 10;
  window.addEventListener(
    'keydown',
    function (event) {
      if (!usages) {
        return;
      }
      var handled = true;
      switch (event.key) {
        case 'Escape':
          closeUsages(false);
          break;
        case 'ArrowDown':
          move(1);
          break;
        case 'ArrowUp':
          move(-1);
          break;
        case 'PageDown':
          move(PAGE);
          break;
        case 'PageUp':
          move(-PAGE);
          break;
        case 'Home':
          move(-usages.rows.length);
          break;
        case 'End':
          move(usages.rows.length);
          break;
        case 'Enter':
          pick(usages.selected, event.shiftKey || event.altKey);
          break;
        case 'Backspace':
          usages.filter = usages.filter.slice(0, -1);
          applyFilter();
          break;
        default:
          if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            usages.filter += event.key;
            applyFilter();
          } else if (event.key === 'Tab' || (event.key.length === 1 && (event.ctrlKey || event.metaKey))) {
            // Nothing else while the popup is open (no Ctrl+P behind it).
          } else {
            handled = ['Shift', 'Control', 'Alt', 'Meta'].indexOf(event.key) >= 0;
            if (!handled) {
              closeUsages(false);
            }
          }
      }
      if (handled) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );

  window.addEventListener(
    'mousedown',
    function (event) {
      // The Ctrl+click that opened the popup may still be finishing.
      if (usages && !usages.element.contains(event.target) && Date.now() - usages.shownAt > 300) {
        closeUsages(false);
      }
    },
    true,
  );
  window.addEventListener('blur', function () {
    closeUsages(false);
  });

  /** Time UnIntelliJ gets to start before Islands+ is switched off (extensions start after the window). */
  var GRACE_MS = 30000;
  var started = Date.now();
  var seen = false;

  /** Switches the stylesheet and the moved widgets on or off; returns whether Islands+ is active. */
  function checkAlive() {
    var alive = !!findItem(ALIVE);
    seen = seen || alive;
    var active = alive || (!seen && Date.now() - started < GRACE_MS);
    // Its address ends with a version ("?v=…").
    var sheet = document.querySelector('link[href*="unintellij-islands.css"]');
    if (sheet && sheet.disabled === active) {
      sheet.disabled = !active;
    }
    document.querySelectorAll('.unintellij-titlebar-widgets').forEach(function (element) {
      element.style.display = active ? '' : 'none';
    });
    return active;
  }

  var scheduled = false;
  function sync() {
    scheduled = false;
    cleanMarkers();
    if (!checkAlive()) {
      return;
    }
    place(LEFT, 'left');
    place(RIGHT, 'right');
    colorCounts();
    titleNotifications();
    projectFirst();
    watchQuickInput();
    connectBridge();
    sendTheme();
  }

  new MutationObserver(function () {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(sync);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  // UnIntelliJ never started: switch off once the grace period is over, even if nothing changes.
  window.setTimeout(sync, GRACE_MS + 500);
})();
