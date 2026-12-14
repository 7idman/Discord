export function adminClientScript() {
  return `
(function () {
  'use strict';
  var doc = document;
  function $(sel, root) { return (root || doc).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }

  function el(tag, attrs) {
    var node = doc.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === false || v == null) return;
        if (k === 'text') node.textContent = v;
        else node.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child == null || child === false) continue;
      node.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
    }
    return node;
  }

  function api(path, opts) {
    opts = opts || {};
    var init = {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(path, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401) {
          window.location.href = '/';
          throw new Error('Session expired. Please sign in again.');
        }
        if (!res.ok || data.error) {
          throw new Error(data.error || ('Request failed (' + res.status + ')'));
        }
        return data;
      });
    });
  }

  function toast(message, kind) {
    var host = $('#toasts');
    if (!host) return;
    var cls = 'toast' + (kind === 'error' ? ' toast-error' : kind === 'warning' ? ' toast-warning' : '');
    var node = el('div', { class: cls, role: kind === 'error' ? 'alert' : 'status', text: message });
    host.appendChild(node);
    while (host.children.length > 4) host.removeChild(host.firstChild);
    setTimeout(function () {
      node.classList.add('out');
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 220);
    }, kind === 'error' ? 6000 : 3800);
  }

  function busy(button, on, label) {
    if (!button) return;
    var text = button.querySelector('.btn-label');
    if (on) {
      if (text && label) { button.setAttribute('data-label', text.textContent); text.textContent = label; }
      button.classList.add('is-busy');
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
    } else {
      if (text && button.hasAttribute('data-label')) { text.textContent = button.getAttribute('data-label'); button.removeAttribute('data-label'); }
      button.classList.remove('is-busy');
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }

  function confirmDialog(spec) {
    return new Promise(function (resolve) {
      if (typeof HTMLDialogElement === 'undefined') {
        resolve(window.confirm(spec.title + (spec.body ? '\\n\\n' + spec.body : '')));
        return;
      }
      var opener = doc.activeElement;
      var dlg = el('dialog', { class: 'dlg', 'aria-labelledby': 'dlgTitle', closedby: 'any' });
      var form = el('form', { method: 'dialog' });
      form.appendChild(el('h3', { id: 'dlgTitle', text: spec.title }));
      if (spec.body) form.appendChild(el('p', { text: spec.body }));
      var ok = el('button', { class: 'btn ' + (spec.danger ? 'btn-danger' : 'btn-primary'), type: 'submit', value: 'ok', text: spec.ok || 'Confirm' });
      var cancel = el('button', { class: 'btn btn-quiet', type: 'submit', value: 'cancel', formnovalidate: true, text: spec.cancel || 'Cancel' });
      form.appendChild(el('div', { class: 'dlg-actions' }, ok, cancel));
      dlg.appendChild(form);
      dlg.addEventListener('close', function () {
        var accepted = dlg.returnValue === 'ok';
        if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
        if (opener && opener.focus) opener.focus();
        resolve(accepted);
      });
      doc.body.appendChild(dlg);
      dlg.showModal();
    });
  }

  function formatDuration(sec) {
    sec = Math.max(0, Number(sec || 0));
    var d = Math.floor(sec / 86400);
    var h = Math.floor((sec % 86400) / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = Math.floor(sec % 60);
    if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + s + 's';
    return s + 's';
  }

  function initViews() {
    var views = $$('[data-view]');
    var links = $$('[data-nav]');
    if (!views.length) return;
    var title = $('#viewTitle');
    var first = true;
    function show() {
      var hash = (window.location.hash || '').replace(/^#/, '');
      var target = views.filter(function (v) { return v.getAttribute('data-view') === hash; })[0] || views[0];
      var active = target.getAttribute('data-view');
      views.forEach(function (v) { v.hidden = v !== target; });
      links.forEach(function (a) {
        if (a.getAttribute('data-nav') === active) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      });
      if (title) title.textContent = target.getAttribute('data-title') || '';
      if (!first) { window.scrollTo(0, 0); target.focus({ preventScroll: true }); }
      first = false;
    }
    window.addEventListener('hashchange', show);
    show();
  }

  var state = {
    overview: null,
    diagnostics: null,
    inspected: null,
    tenantFilter: 'all',
    tenantQuery: '',
    eventFilter: 'all',
    eventQuery: '',
    sort: { colIndex: -1, direction: 'ascending', type: 'string' }
  };

  var collator = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    : null;

  function compareStrings(a, b) {
    if (collator) return collator.compare(a, b);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function applyTableSort(table, th, announce) {
    if (!table || !th || !table.tBodies[0]) return;
    var tbody = table.tBodies[0];
    var rows = Array.prototype.slice.call(tbody.rows);
    var direction = state.sort.colIndex === th.cellIndex
      ? (state.sort.direction === 'ascending' ? 'descending' : 'ascending')
      : 'ascending';
    var type = th.getAttribute('data-type') || 'string';

    state.sort = { colIndex: th.cellIndex, direction: direction, type: type };

    var headers = Array.prototype.slice.call(table.tHead.rows[0].cells);
    headers.forEach(function (h) { h.removeAttribute('aria-sort'); });
    th.setAttribute('aria-sort', direction);

    var factor = direction === 'ascending' ? 1 : -1;
    var readVal = function (row) {
      var cell = row.cells[th.cellIndex];
      if (!cell) return '';
      var dv = cell.getAttribute('data-value');
      return dv != null ? dv : cell.textContent.trim();
    };

    rows.sort(function (a, b) {
      var va = readVal(a);
      var vb = readVal(b);
      if (type === 'number') {
        return factor * ((Number(va) || 0) - (Number(vb) || 0));
      }
      return factor * compareStrings(String(va), String(vb));
    });

    rows.forEach(function (row) {
      if (typeof tbody.moveBefore === 'function') tbody.moveBefore(row, null);
      else tbody.appendChild(row);
    });

    if (announce) {
      var status = $('#adminSortStatus');
      var btn = th.querySelector('button');
      if (status && btn) {
        status.textContent = 'Sorted by ' + btn.textContent.trim() + ', ' + direction + ', ' + rows.length + ' rows';
      }
    }
  }

  function initSortableTable() {
    var table = $('#adminTenantsTable');
    if (!table) return;
    table.addEventListener('command', function (event) {
      if (event.command === '--sort' && event.source) {
        applyTableSort(table, event.source.closest('th'), true);
      }
    });
    if (!('commandForElement' in HTMLButtonElement.prototype)) {
      $$('button[command="--sort"]', table.tHead).forEach(function (btn) {
        btn.addEventListener('click', function () {
          applyTableSort(table, btn.closest('th'), true);
        });
      });
    }
  }

  function renderSparkline(buckets) {
    var host = $('#admBars');
    var axis = $('#admAxis');
    var totalEl = $('#admTotal');
    if (!host || !Array.isArray(buckets)) return;
    host.textContent = '';
    var max = 1;
    var sum = 0;
    buckets.forEach(function (b) {
      var count = Number(b.count || 0);
      sum += count;
      if (count > max) max = count;
    });
    if (totalEl) totalEl.textContent = sum + (sum === 1 ? ' join' : ' joins');
    buckets.forEach(function (b, i) {
      var count = Number(b.count || 0);
      var bar = el('i', { title: b.label + ': ' + count + ' join(s)' });
      bar.style.setProperty('--i', i);
      if (count === 0) bar.setAttribute('data-k', 'zero');
      else bar.style.setProperty('--h', Math.max(8, Math.round((count / max) * 100)) + '%');
      host.appendChild(bar);
    });
    if (axis && buckets.length >= 2) {
      axis.textContent = '';
      axis.appendChild(el('span', { text: buckets[0].label }));
      axis.appendChild(el('span', { text: buckets[Math.floor(buckets.length / 2)].label }));
      axis.appendChild(el('span', { text: buckets[buckets.length - 1].label }));
    }
  }

  function statusChip(status) {
    if (status === 'ready' || status === 'pass' || status === 'ok') return el('span', { class: 'chip ev', text: status });
    if (status === 'connecting' || status === 'warn' || status === 'unknown') return el('span', { class: 'chip amber', text: status });
    if (status === 'error' || status === 'fail') return el('span', { class: 'chip red', text: status });
    return el('span', { class: 'chip', text: status || 'offline' });
  }

  function kickUser(userId, username, btn) {
    confirmDialog({
      title: 'Disconnect @' + username + '?',
      body: 'This immediately logs out their open dashboard session(s) and stops their runtime Discord client. Their saved database workspace stays intact.',
      ok: 'Disconnect user',
      danger: true
    }).then(function (yes) {
      if (!yes) return;
      if (btn) busy(btn, true, 'Kicking');
      api('/api/admin/tenants/' + encodeURIComponent(userId) + '/kick', { method: 'POST', body: {} }).then(function () {
        toast('Disconnected @' + username + '.');
        return refreshAll();
      }).catch(function (err) {
        toast(err.message, 'error');
      }).then(function () {
        if (btn) busy(btn, false);
      });
    });
  }

  function removeUser(userId, username, btn) {
    confirmDialog({
      title: 'Permanently remove @' + username + '?',
      body: 'This disconnects their session, stops their Discord client, and permanently deletes their workspace, Discord token, monitored servers, and join logs from Supabase.',
      ok: 'Remove user',
      danger: true
    }).then(function (yes) {
      if (!yes) return;
      if (btn) busy(btn, true, 'Removing');
      api('/api/admin/tenants/' + encodeURIComponent(userId), { method: 'DELETE' }).then(function () {
        if (state.inspected && state.inspected.tenant && state.inspected.tenant.tenantId === userId) {
          state.inspected = null;
        }
        toast('Removed @' + username + ' and wiped their workspace.');
        return refreshAll();
      }).catch(function (err) {
        toast(err.message, 'error');
      }).then(function () {
        if (btn) busy(btn, false);
      });
    });
  }

  function renderOverview() {
    var ov = state.overview;
    if (!ov) return;
    var m = ov.metrics;
    var p = ov.process;
    var env = ov.environment;

    var pill = $('#topStatus');
    var pillText = $('#topStatusText');
    var healthy = Boolean(m.supabaseReady) && m.clientsError === 0;
    if (pill) pill.setAttribute('data-state', !m.supabaseReady ? 'error' : healthy ? 'online' : 'connecting');
    if (pillText) pillText.textContent = !m.supabaseReady ? 'DB Issue' : m.activeConnectionsCount + ' Active Now';

    var onlineBox = $('#admOnlineBox');
    var onlineVal = $('#admOnlineVal');
    var onlineSub = $('#admOnlineSub');
    if (onlineBox) onlineBox.setAttribute('data-state', m.activeConnectionsCount > 0 ? 'online' : 'offline');
    if (onlineVal) onlineVal.textContent = m.onlineUsersCount + (m.onlineUsersCount === 1 ? ' web user' : ' web users');
    if (onlineSub) onlineSub.textContent = m.activeConnectionsCount + ' total active • ' + m.clientsReady + ' Discord client(s)';

    var cliVal = $('#admClientsVal');
    var cliSub = $('#admClientsSub');
    if (cliVal) cliVal.textContent = m.clientsReady + ' / ' + m.tenantsWithToken;
    if (cliSub) cliSub.textContent = m.clientsConnecting + ' connecting • ' + m.clientsError + ' error(s)';

    var dbBox = $('#admDbBox');
    var dbVal = $('#admDbVal');
    var dbSub = $('#admDbSub');
    if (dbBox) dbBox.setAttribute('data-state', m.supabaseReady ? 'online' : 'error');
    if (dbVal) dbVal.textContent = (m.supabaseReady ? 'Connected' : 'Error') + ' • ' + m.joinsLast24h + ' joins';
    if (dbSub) dbSub.textContent = m.totalTenants + ' tenant(s) • ' + m.totalMonitoredServers + ' server(s) • ' + m.deliverySuccessRate + '% sent';

    var memVal = $('#admMemVal');
    var memSub = $('#admMemSub');
    if (memVal) memVal.textContent = p.heapUsedMb + ' MB';
    if (memSub) memSub.textContent = 'RSS ' + p.rssMb + ' MB • Up ' + formatDuration(p.uptimeSeconds);

    renderSparkline(m.hourlyBuckets || []);

    var activeList = $('#admActiveList');
    var activeEmpty = $('#admActiveEmpty');
    var activeCount = $('#admActiveCount');
    var activeRows = ov.activeConnections || [];
    if (activeCount) activeCount.textContent = activeRows.length + ' active';
    if (activeList && activeEmpty) {
      activeList.textContent = '';
      activeEmpty.hidden = activeRows.length > 0;
      activeRows.forEach(function (c) {
        var badges = [];
        if (c.webOnline) {
          badges.push(el('span', { class: 'chip ev', text: 'Web online (' + c.sessionCount + ')' }));
        }
        if (c.discordConnected) {
          badges.push(el('span', { class: 'chip ev', text: 'Discord ' + (c.botTag || 'ready') + (c.wsPingMs != null ? ' • ' + c.wsPingMs + 'ms' : '') }));
        }
        if (c.isSelf) {
          badges.push(el('span', { class: 'chip', text: 'You' }));
        }

        var kickBtn = el('button', { type: 'button', class: 'btn btn-quiet btn-sm' }, el('span', { class: 'btn-label', text: 'Kick' }));
        if (c.isSelf) kickBtn.disabled = true;
        kickBtn.addEventListener('click', function () {
          kickUser(c.userId, c.username, kickBtn);
        });

        var removeBtn = el('button', { type: 'button', class: 'btn btn-danger btn-sm' }, el('span', { class: 'btn-label', text: 'Remove' }));
        if (c.isSelf) removeBtn.disabled = true;
        removeBtn.addEventListener('click', function () {
          removeUser(c.userId, c.username, removeBtn);
        });

        var seenText = c.lastSeenAt ? new Date(c.lastSeenAt).toLocaleString() : 'Active';
        var pathText = c.lastPath ? ' • ' + c.lastPath : '';
        activeList.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-meta' },
            el('div', { class: 'server-icon', text: (c.username || '?').slice(0, 2).toUpperCase() }),
            el('div', { class: 'server-name' },
              el('b', { text: '@' + c.username + (c.globalName ? ' (' + c.globalName + ')' : '') }),
              el('span', { text: c.userId + ' • ' + seenText + pathText })
            )
          ),
          el('div', { class: 'server-acts' }, badges[0], badges[1], badges[2], kickBtn, removeBtn)
        ));
      });
    }

    var envList = $('#admEnvList');
    if (envList) {
      envList.textContent = '';
      var items = [
        ['Node.js / Platform', p.nodeVersion + ' (' + p.platform + ')'],
        ['Discord OAuth2', env.oauthConfigured ? 'Configured' : 'Missing credentials'],
        ['Session Secret', env.sessionSecretPersistent ? 'Persistent (.env)' : 'Ephemeral (resets on restart)'],
        ['Public Base URL', env.publicBaseUrl || 'Derived from request Host header'],
        ['Authorized Admins', env.adminUserCount + ' Discord ID(s)'],
        ['HTTP Telemetry', p.totalRequests + ' requests • ' + p.apiErrors4xx + ' 4xx • ' + p.apiErrors5xx + ' 5xx'],
        ['Last Join Recorded', m.lastMemberJoinAt ? new Date(m.lastMemberJoinAt).toLocaleString() : 'None since startup']
      ];
      items.forEach(function (pair) {
        envList.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-name' }, el('b', { text: pair[0] })),
          el('span', { class: 'mono hint', text: pair[1] })
        ));
      });
    }

    var errList = $('#admErrorFeed');
    var errEmpty = $('#admErrorEmpty');
    if (errList && errEmpty) {
      errList.textContent = '';
      var issues = [];
      (ov.recentServerErrors || []).forEach(function (err) {
        issues.push({
          title: (err.scope || 'HTTP') + ' error',
          sub: err.message + ' • ' + new Date(err.at).toLocaleString(),
          kind: 'red'
        });
      });
      (ov.recentEvents || []).forEach(function (ev) {
        var hasErr = (ev.delivery_errors && ev.delivery_errors.length) || (!ev.admin_channel_message_sent && !ev.admin_dm_sent);
        if (!hasErr) return;
        var msg = ev.delivery_errors && ev.delivery_errors.length
          ? ev.delivery_errors.map(function (d) { return d.message; }).join('; ')
          : 'No delivery target sent';
        issues.push({
          title: 'Delivery failed (@' + ev.tenant_username + ')',
          sub: '@' + ev.username + ' in ' + ev.guild_name + ' — ' + msg,
          kind: 'amber'
        });
      });
      errEmpty.hidden = issues.length > 0;
      issues.slice(0, 8).forEach(function (item) {
        errList.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-name' },
            el('b', { text: item.title }),
            el('span', { text: item.sub })
          ),
          el('span', { class: 'chip ' + item.kind, text: item.kind === 'red' ? 'Server' : 'Delivery' })
        ));
      });
    }
  }

  function renderTenantsTable() {
    var ov = state.overview;
    var tbody = $('#adminTenantsRows');
    var empty = $('#adminTenantsEmpty');
    var table = $('#adminTenantsTable');
    if (!ov || !tbody || !empty) return;

    var q = state.tenantQuery.trim().toLowerCase();
    var filtered = (ov.tenants || []).filter(function (t) {
      if (state.tenantFilter === 'online' && !t.webOnline && !t.botOnline) return false;
      if (state.tenantFilter === 'ready' && t.clientStatus !== 'ready') return false;
      if (state.tenantFilter === 'connecting' && t.clientStatus !== 'connecting') return false;
      if (state.tenantFilter === 'error' && t.clientStatus !== 'error' && t.recentFailuresCount === 0) return false;
      if (state.tenantFilter === 'with_token' && !t.hasToken) return false;
      if (!q) return true;
      var hay = [t.username, t.globalName, t.tenantId, t.botTag, t.destinationGuildName, t.destinationChannelName].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    tbody.textContent = '';
    empty.hidden = filtered.length > 0;

    filtered.forEach(function (t) {
      var inspectBtn = el('button', { type: 'button', class: 'btn btn-quiet btn-sm' }, el('span', { class: 'btn-label', text: 'Inspect' }));
      inspectBtn.addEventListener('click', function () {
        inspectTenant(t.tenantId, inspectBtn);
      });

      var reconnectBtn = el('button', { type: 'button', class: 'btn btn-primary btn-sm' }, el('span', { class: 'btn-label', text: 'Reconnect' }));
      if (!t.hasToken) reconnectBtn.disabled = true;
      reconnectBtn.addEventListener('click', function () {
        busy(reconnectBtn, true, 'Starting');
        api('/api/admin/tenants/' + encodeURIComponent(t.tenantId) + '/reconnect', { method: 'POST', body: {} }).then(function (res) {
          if (res.clientError) toast('Reconnect failed for @' + t.username + ': ' + res.clientError, 'error');
          else toast('Client ' + (res.clientStatus || 'started') + ' for @' + t.username + '.');
          return refreshAll();
        }).catch(function (err) {
          toast(err.message, 'error');
        }).then(function () { busy(reconnectBtn, false); });
      });

      var kickBtn = el('button', { type: 'button', class: 'btn btn-quiet btn-sm' }, el('span', { class: 'btn-label', text: 'Kick' }));
      if (t.isSelf || (!t.webOnline && t.clientStatus === 'offline')) kickBtn.disabled = true;
      kickBtn.addEventListener('click', function () {
        kickUser(t.tenantId, t.username, kickBtn);
      });

      var removeBtn = el('button', { type: 'button', class: 'btn btn-danger btn-sm' }, el('span', { class: 'btn-label', text: 'Remove' }));
      if (t.isSelf) removeBtn.disabled = true;
      removeBtn.addEventListener('click', function () {
        removeUser(t.tenantId, t.username, removeBtn);
      });

      var pingText = t.wsPingMs != null ? t.wsPingMs + 'ms' : '—';
      var statusDetail = t.botTag ? t.botTag + ' • ' + pingText : (t.clientStatusMessage || (t.hasToken ? 'Token saved' : 'No token'));
      var destLabel = t.destinationChannelName ? '#' + t.destinationChannelName : 'Not set';
      var destSub = t.destinationGuildName || (t.adminDmUserId ? 'DM ' + t.adminDmUserId : '—');

      var tr = el('tr', null,
        el('th', { scope: 'row', 'data-value': t.username || t.tenantId },
          el('div', { text: '@' + (t.username || 'unknown') + (t.globalName ? ' (' + t.globalName + ')' : '') }),
          el('div', { class: 'hint mono', text: t.tenantId })
        ),
        el('td', { 'data-label': 'Status', 'data-value': (t.webOnline ? '0_' : '1_') + t.clientStatus },
          el('div', { class: 'actions' },
            statusChip(t.clientStatus),
            t.webOnline ? el('span', { class: 'chip ev', text: 'Web online' }) : null
          ),
          el('div', { class: 'hint', text: statusDetail })
        ),
        el('td', { 'data-label': 'Token', 'data-value': t.hasToken ? 1 : 0 },
          el('span', { class: t.hasToken ? 'chip mono' : 'chip', text: t.hasToken ? '••••' + (t.tokenLast4 || '') : 'None' })
        ),
        el('td', { 'data-label': 'Servers', 'data-value': String(t.monitoredCount) },
          el('div', { class: 'num', text: t.monitoredCount + ' / ' + t.maxSourceServers }),
          el('div', { class: 'hint', text: 'Live cache: ' + t.liveGuildCount })
        ),
        el('td', { 'data-label': 'Destination', 'data-value': destLabel },
          el('div', { text: destLabel }),
          el('div', { class: 'hint', text: destSub })
        ),
        el('td', { 'data-label': 'Events', 'data-value': String(t.recentEventsCount) },
          el('div', { class: 'num', text: t.recentEventsCount + ' joins' }),
          el('div', { class: 'hint', text: t.recentFailuresCount + ' failed' })
        ),
        el('td', { 'data-label': 'Actions' },
          el('div', { class: 'actions' }, inspectBtn, reconnectBtn, kickBtn, removeBtn)
        )
      );
      tbody.appendChild(tr);
    });

    if (table && state.sort.colIndex >= 0 && table.tHead && table.tHead.rows[0] && table.tHead.rows[0].cells[state.sort.colIndex]) {
      var th = table.tHead.rows[0].cells[state.sort.colIndex];
      state.sort.direction = state.sort.direction === 'ascending' ? 'descending' : 'ascending';
      applyTableSort(table, th, false);
    }
  }

  function inspectTenant(tenantId, btn) {
    if (btn) busy(btn, true, 'Checking');
    api('/api/admin/tenants/' + encodeURIComponent(tenantId) + '/diagnostics').then(function (data) {
      state.inspected = data;
      renderTenantInspector();
      var box = $('#tenantInspector');
      if (box && box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }).catch(function (err) {
      toast(err.message, 'error');
    }).then(function () {
      if (btn) busy(btn, false);
    });
  }

  function renderTenantInspector() {
    var box = $('#tenantInspector');
    var empty = $('#inspectorEmpty');
    var body = $('#inspectorBody');
    if (!box || !empty || !body) return;

    var d = state.inspected;
    if (!d) {
      empty.hidden = false;
      body.hidden = true;
      return;
    }

    empty.hidden = true;
    body.hidden = false;
    body.textContent = '';

    var t = d.tenant;
    var r = d.runtime;
    body.appendChild(el('div', { class: 'well' },
      el('b', { text: '@' + t.username + ' (' + t.tenantId + ')' }),
      el('p', {
        text: 'Client: ' + r.status +
          (r.tag ? ' (' + r.tag + ')' : '') +
          (r.wsPingMs != null ? ' • WS ping ' + r.wsPingMs + ' ms' : '') +
          ' • Cached guilds: ' + r.guildCount +
          ' • Events this session: ' + r.eventsProcessed +
          ' • Failures: ' + r.deliveryFailures
      })
    ));

    body.appendChild(el('div', {
      class: 'well ' + (d.destinationCheck.status === 'ok' ? 'ev' : d.destinationCheck.status === 'error' ? 'red' : 'amber')
    },
      el('b', { text: 'Destination Check: ' + d.destinationCheck.status.toUpperCase() }),
      el('p', { text: d.destinationCheck.detail })
    ));

    var srvList = el('ul', { class: 'server-list' });
    if (!d.serverChecks.length) {
      srvList.appendChild(el('li', { class: 'server-row' }, el('span', { class: 'hint', text: 'No monitored servers configured for this tenant.' })));
    } else {
      d.serverChecks.forEach(function (s) {
        var chip = s.reachable === true
          ? el('span', { class: 'chip ev', text: 'Reachable' })
          : s.reachable === false
            ? el('span', { class: 'chip red', text: 'Not in client cache' })
            : el('span', { class: 'chip', text: 'Client offline' });
        srvList.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-name' },
            el('b', { text: s.guildName }),
            el('span', { text: s.guildId })
          ),
          chip
        ));
      });
    }
    body.appendChild(el('h4', { text: 'Monitored Servers Reachability (' + d.serverChecks.length + ')' }));
    body.appendChild(srvList);

    if (d.recentErrors && d.recentErrors.length) {
      body.appendChild(el('h4', { text: 'Recent Delivery Errors (' + d.recentErrors.length + ')' }));
      var errUl = el('ul', { class: 'server-list' });
      d.recentErrors.forEach(function (e) {
        var msg = (e.errors || []).map(function (item) { return item.message; }).join('; ') || 'Not delivered';
        errUl.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-name' },
            el('b', { text: '@' + e.username + ' in ' + e.guildName }),
            el('span', { text: new Date(e.joinedAt).toLocaleString() + ' — ' + msg })
          ),
          el('span', { class: 'chip red', text: 'Failed' })
        ));
      });
      body.appendChild(errUl);
    }
  }

  function renderDiagnostics() {
    var d = state.diagnostics;
    var checksHost = $('#diagChecks');
    var issuesHost = $('#diagIssues');
    var issuesEmpty = $('#diagIssuesEmpty');
    var summary = $('#diagSummary');
    if (!checksHost || !issuesHost || !issuesEmpty) return;

    if (!d) {
      if (summary) summary.textContent = 'Click "Run Diagnostics" to test Supabase latency, schema columns, Discord OAuth config, and per-tenant client reachability.';
      return;
    }

    if (summary) {
      summary.textContent = 'Last run: ' + new Date(d.generatedAt).toLocaleString() + ' • Overall: ' + d.overallStatus.toUpperCase();
    }

    checksHost.textContent = '';
    (d.checks || []).forEach(function (c) {
      var cls = c.status === 'pass' ? 'well ev' : c.status === 'fail' ? 'well red' : 'well amber';
      checksHost.appendChild(el('div', { class: cls },
        el('div', { class: 'panel-head', style: 'margin-bottom:4px' },
          el('b', { text: c.label }),
          statusChip(c.status)
        ),
        el('p', { text: c.detail })
      ));
    });

    issuesHost.textContent = '';
    var issues = d.tenantIssues || [];
    issuesEmpty.hidden = issues.length > 0;
    issues.forEach(function (item) {
      issuesHost.appendChild(el('li', { class: 'server-row' },
        el('div', { class: 'server-name' },
          el('b', { text: '@' + item.username + ' (' + item.tenantId + ')' }),
          el('span', { text: item.issue })
        ),
        statusChip(item.severity)
      ));
    });
  }

  function renderEventsTable() {
    var ov = state.overview;
    var tbody = $('#adminEventsRows');
    var empty = $('#adminEventsEmpty');
    if (!ov || !tbody || !empty) return;

    var q = state.eventQuery.trim().toLowerCase();
    var filtered = (ov.recentEvents || []).filter(function (ev) {
      if (state.eventFilter === 'admins' && !ev.is_admin) return false;
      if (state.eventFilter === 'errors') {
        var failed = (ev.delivery_errors && ev.delivery_errors.length > 0) || (!ev.admin_channel_message_sent && !ev.admin_dm_sent);
        if (!failed) return false;
      }
      if (!q) return true;
      var hay = [ev.tenant_username, ev.tenant_id, ev.username, ev.display_name, ev.user_id, ev.guild_name, ev.guild_id].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    tbody.textContent = '';
    empty.hidden = filtered.length > 0;

    filtered.forEach(function (ev) {
      var delivered = ev.admin_channel_message_sent || ev.admin_dm_sent;
      var errMsg = Array.isArray(ev.delivery_errors) && ev.delivery_errors.length
        ? ev.delivery_errors.map(function (e) { return e.message; }).join('; ')
        : '';
      var adminLabel = ev.is_guild_owner ? 'Owner (Admin)' : ev.is_admin ? 'Admin' : 'Regular member';

      tbody.appendChild(el('tr', null,
        el('th', { scope: 'row' },
          el('div', { text: '@' + ev.tenant_username }),
          el('div', { class: 'hint mono', text: ev.tenant_id || '—' })
        ),
        el('td', { 'data-label': 'Member' },
          el('div', { text: '@' + ev.username + ' (' + ev.display_name + ')' }),
          el('div', { class: 'hint mono', text: ev.user_id })
        ),
        el('td', { 'data-label': 'Role' },
          el('span', { class: ev.is_admin ? 'chip amber' : 'chip ev', text: adminLabel })
        ),
        el('td', { 'data-label': 'Source server' },
          el('div', { text: ev.guild_name }),
          el('div', { class: 'hint mono', text: ev.guild_id })
        ),
        el('td', { 'data-label': 'Joined' },
          el('div', { text: new Date(ev.joined_at).toLocaleString() })
        ),
        el('td', { 'data-label': 'Delivery' },
          el('span', { class: delivered ? 'chip ev' : 'chip red', text: delivered ? 'Sent' : 'Failed' }),
          errMsg ? el('div', { class: 'hint', text: errMsg }) : null
        )
      ));
    });
  }

  function refreshAll() {
    return api('/api/admin/overview').then(function (data) {
      state.overview = data;
      if (state.inspected && state.inspected.tenant && Array.isArray(data.tenants)) {
        var stillExists = data.tenants.some(function (t) {
          return t.tenantId === state.inspected.tenant.tenantId;
        });
        if (!stillExists) state.inspected = null;
      }
      renderOverview();
      renderTenantsTable();
      renderEventsTable();
      renderTenantInspector();
    });
  }

  function runDiag(btn) {
    if (btn) busy(btn, true, 'Running');
    return api('/api/admin/diagnostics', { method: 'POST', body: {} }).then(function (data) {
      state.diagnostics = data;
      renderDiagnostics();
      toast('Diagnostics finished: ' + data.overallStatus.toUpperCase(), data.overallStatus === 'fail' ? 'error' : data.overallStatus === 'warn' ? 'warning' : 'ok');
      return refreshAll();
    }).catch(function (err) {
      toast(err.message, 'error');
    }).then(function () {
      if (btn) busy(btn, false);
    });
  }

  function wireControls() {
    var refreshBtn = $('#admRefreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        busy(refreshBtn, true, 'Refreshing');
        refreshAll().then(function () {
          toast('Metrics refreshed.');
        }).catch(function (err) {
          toast(err.message, 'error');
        }).then(function () { busy(refreshBtn, false); });
      });
    }

    var runDiagBtn = $('#runDiagBtn');
    if (runDiagBtn) {
      runDiagBtn.addEventListener('click', function () {
        runDiag(runDiagBtn);
      });
    }

    var diagTopBtn = $('#admRunDiagTopBtn');
    if (diagTopBtn) {
      diagTopBtn.addEventListener('click', function () {
        window.location.hash = '#diagnostics';
        runDiag(diagTopBtn);
      });
    }

    var tenantSearch = $('#adminTenantSearch');
    if (tenantSearch) {
      tenantSearch.addEventListener('input', function () {
        state.tenantQuery = tenantSearch.value;
        renderTenantsTable();
      });
    }

    $$('#adminTenantChips button').forEach(function (chip) {
      chip.addEventListener('click', function () {
        state.tenantFilter = chip.getAttribute('data-filter');
        $$('#adminTenantChips button').forEach(function (c) {
          c.setAttribute('aria-pressed', c === chip ? 'true' : 'false');
        });
        renderTenantsTable();
      });
    });

    var eventSearch = $('#adminEventSearch');
    if (eventSearch) {
      eventSearch.addEventListener('input', function () {
        state.eventQuery = eventSearch.value;
        renderEventsTable();
      });
    }

    $$('#adminEventChips button').forEach(function (chip) {
      chip.addEventListener('click', function () {
        state.eventFilter = chip.getAttribute('data-filter');
        $$('#adminEventChips button').forEach(function (c) {
          c.setAttribute('aria-pressed', c === chip ? 'true' : 'false');
        });
        renderEventsTable();
      });
    });
  }

  initViews();
  initSortableTable();
  wireControls();

  refreshAll().catch(function (err) {
    toast(err.message, 'error');
  });

  setInterval(function () {
    if (!doc.hidden) {
      refreshAll().catch(function () {});
    }
  }, 30000);
})();
`;
}
