export function dashboardClientScript() {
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

  // ── Views (hash router) ────────────────────────────────────────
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
    me: null,
    servers: null,
    events: [],
    filter: 'all'
  };

  function renderSparkline(buckets) {
    var host = $('#ovBars');
    var axis = $('#ovAxis');
    var totalEl = $('#ovTotal');
    if (!host || !Array.isArray(buckets)) return;
    host.textContent = '';
    var max = 1;
    var sum = 0;
    buckets.forEach(function (b) {
      sum += b.count;
      if (b.count > max) max = b.count;
    });
    if (totalEl) totalEl.textContent = sum + (sum === 1 ? ' join' : ' joins');
    buckets.forEach(function (b, i) {
      var bar = el('i', { title: b.label + ': ' + b.count + ' join(s)' });
      bar.style.setProperty('--i', i);
      if (b.count === 0) bar.setAttribute('data-k', 'zero');
      else bar.style.setProperty('--h', Math.max(8, Math.round((b.count / max) * 100)) + '%');
      host.appendChild(bar);
    });
    if (axis && buckets.length >= 2) {
      axis.textContent = '';
      axis.appendChild(el('span', { text: buckets[0].label }));
      axis.appendChild(el('span', { text: buckets[Math.floor(buckets.length / 2)].label }));
      axis.appendChild(el('span', { text: buckets[buckets.length - 1].label }));
    }
  }

  function renderOverview() {
    if (!state.me) return;
    var t = state.me.tenant;
    var botReady = Boolean(state.me.botOnline);
    var pill = $('#topStatus');
    var pillText = $('#topStatusText');
    if (pill) pill.setAttribute('data-state', botReady ? 'online' : 'offline');
    if (pillText) pillText.textContent = botReady ? 'Self-Bot Online' : 'Connecting';

    var roBot = $('#roBot');
    var roBotBox = $('#roBotBox');
    var roBotSub = $('#roBotSub');
    if (roBotBox) roBotBox.setAttribute('data-state', botReady ? 'online' : 'offline');
    if (roBot) roBot.textContent = botReady ? 'Online' : 'Offline';
    if (roBotSub) roBotSub.textContent = state.me.botTag ? 'Logged in as ' + state.me.botTag : 'Waiting for Discord';

    var roDest = $('#roDest');
    var roDestSub = $('#roDestSub');
    if (roDest) roDest.textContent = t.destinationChannelName ? '#' + t.destinationChannelName : 'Not set yet';
    if (roDestSub) roDestSub.textContent = t.destinationGuildName || 'Pick a destination channel below';

    var count = t.monitoredServers.length;
    var cap = t.maxSourceServers || 40;
    var roServers = $('#roServers');
    if (roServers) roServers.textContent = count + ' / ' + cap;

    var roJoins = $('#roJoins');
    if (roJoins) roJoins.textContent = String(state.me.joinsLast24h || 0);

    renderSparkline(state.me.hourlyBuckets || []);

    // Latest joins preview
    var previewHost = $('#recentJoinsList');
    var previewEmpty = $('#recentJoinsEmpty');
    if (previewHost && previewEmpty) {
      previewHost.textContent = '';
      var latest = state.events.slice(0, 5);
      previewEmpty.hidden = latest.length > 0;
      latest.forEach(function (ev) {
        var chipClass = ev.is_admin ? 'chip amber' : 'chip ev';
        var chipLabel = ev.is_guild_owner ? 'Owner (Admin)' : ev.is_admin ? 'Admin' : 'Regular member';
        var row = el('li', { class: 'server-row' },
          el('div', { class: 'server-meta' },
            el('div', { class: 'server-icon', text: (ev.username || '?').slice(0, 2).toUpperCase() }),
            el('div', { class: 'server-name' },
              el('b', { text: '@' + ev.username + ' (' + ev.display_name + ')' }),
              el('span', { text: ev.guild_name + ' • ' + new Date(ev.joined_at).toLocaleString() })
            )
          ),
          el('div', { class: 'server-acts' },
            el('span', { class: chipClass, text: chipLabel }),
            el('span', {
              class: ev.admin_channel_message_sent || ev.admin_dm_sent ? 'chip ev' : 'chip red',
              text: ev.admin_channel_message_sent || ev.admin_dm_sent ? 'Sent' : 'Failed'
            })
          )
        );
        previewHost.appendChild(row);
      });
    }
  }

  function populateDestinationControls() {
    var guildSelect = $('#destGuildSelect');
    var channelSelect = $('#destChannelSelect');
    var dmInput = $('#destAdminDmInput');
    if (!guildSelect || !channelSelect || !state.servers || !state.me) return;

    var t = state.me.tenant;
    var currentGuildId = guildSelect.value || t.destinationGuildId || '';
    guildSelect.textContent = '';
    guildSelect.appendChild(el('option', { value: '', text: 'Select a Discord server…' }));

    var candidates = state.servers.destinationCandidates || [];
    candidates.forEach(function (g) {
      var opt = el('option', { value: g.id, text: g.name + ' (' + g.id + ')' });
      if (g.id === currentGuildId) opt.selected = true;
      guildSelect.appendChild(opt);
    });

    if (dmInput && !dmInput.dataset.edited) {
      dmInput.value = t.adminDmUserId || '';
    }

    if (guildSelect.value) {
      loadChannelsForGuild(guildSelect.value, t.destinationChannelId);
    } else {
      channelSelect.textContent = '';
      channelSelect.appendChild(el('option', { value: '', text: 'Choose a destination server first' }));
    }
  }

  function loadChannelsForGuild(guildId, preferredChannelId) {
    var channelSelect = $('#destChannelSelect');
    if (!channelSelect) return;
    if (!guildId) {
      channelSelect.textContent = '';
      channelSelect.appendChild(el('option', { value: '', text: 'Choose a destination server first' }));
      return;
    }

    channelSelect.textContent = '';
    channelSelect.appendChild(el('option', { value: '', text: 'Loading channels…' }));

    api('/api/me/guilds/' + encodeURIComponent(guildId) + '/channels').then(function (data) {
      var channels = data.channels || [];
      channelSelect.textContent = '';
      if (!channels.length) {
        channelSelect.appendChild(el('option', { value: '', text: 'No text channels found' }));
        return;
      }
      channelSelect.appendChild(el('option', { value: '', text: 'Select a private admin channel…' }));
      channels.forEach(function (ch) {
        var opt = el('option', { value: ch.id, text: '#' + ch.name + ' (' + ch.typeLabel + ')' });
        if (preferredChannelId && ch.id === preferredChannelId) opt.selected = true;
        channelSelect.appendChild(opt);
      });
    }).catch(function (err) {
      channelSelect.textContent = '';
      channelSelect.appendChild(el('option', { value: '', text: 'Could not load channels' }));
      toast(err.message, 'error');
    });
  }

  function makeServerAvatar(g) {
    var wrap = el('div', { class: 'server-icon' });
    if (g.iconUrl) {
      wrap.appendChild(el('img', { src: g.iconUrl, alt: '', width: '38', height: '38' }));
    } else {
      wrap.textContent = (g.name || 'S').slice(0, 2).toUpperCase();
    }
    return wrap;
  }

  function renderServersView() {
    if (!state.servers || !state.me) return;
    var t = state.me.tenant;
    var cap = t.maxSourceServers || 40;
    var monitored = state.servers.monitored || [];
    var available = state.servers.availableToMonitor || [];
    var needsBot = state.servers.needsBotInvite || [];

    var countLabel = $('#capCountLabel');
    var capBar = $('#capProgressBar');
    if (countLabel) countLabel.textContent = monitored.length + ' of ' + cap + ' used';
    if (capBar) capBar.style.width = Math.min(100, Math.round((monitored.length / cap) * 100)) + '%';

    var monHost = $('#monitoredServersList');
    var monEmpty = $('#monitoredServersEmpty');
    if (monHost && monEmpty) {
      monHost.textContent = '';
      monEmpty.hidden = monitored.length > 0;
      monitored.forEach(function (s) {
        var btn = el('button', { type: 'button', class: 'btn btn-danger btn-sm' }, el('span', { class: 'btn-label', text: 'Stop monitoring' }));
        btn.addEventListener('click', function () {
          confirmDialog({
            title: 'Stop monitoring ' + s.name + '?',
            body: 'Member joins in this server will stop forwarding to your destination channel. You can re-add it anytime.',
            ok: 'Stop monitoring',
            danger: true
          }).then(function (yes) {
            if (!yes) return;
            busy(btn, true, 'Removing');
            api('/api/me/servers/' + encodeURIComponent(s.id), { method: 'DELETE' }).then(function () {
              toast('Stopped monitoring ' + s.name + '.');
              return refreshAll();
            }).catch(function (err) {
              toast(err.message, 'error');
              busy(btn, false);
            });
          });
        });

        monHost.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-meta' },
            makeServerAvatar(s),
            el('div', { class: 'server-name' },
              el('b', { text: s.name }),
              el('span', { text: s.id })
            )
          ),
          el('div', { class: 'server-acts' },
            el('span', { class: 'chip ev', text: 'Monitoring' }),
            btn
          )
        ));
      });
    }

    var availHost = $('#availableServersList');
    var availEmpty = $('#availableServersEmpty');
    if (availHost && availEmpty) {
      availHost.textContent = '';
      availEmpty.hidden = available.length > 0;
      available.forEach(function (s) {
        var btn = el('button', { type: 'button', class: 'btn btn-primary btn-sm' }, el('span', { class: 'btn-label', text: 'Monitor server' }));
        if (monitored.length >= cap) btn.disabled = true;
        btn.addEventListener('click', function () {
          busy(btn, true, 'Adding');
          api('/api/me/servers', { body: { guildId: s.id } }).then(function () {
            toast('Now monitoring ' + s.name + '.');
            return refreshAll();
          }).catch(function (err) {
            toast(err.message, 'error');
            busy(btn, false);
          });
        });

        availHost.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-meta' },
            makeServerAvatar(s),
            el('div', { class: 'server-name' },
              el('b', { text: s.name }),
              el('span', { text: s.id })
            )
          ),
          el('div', { class: 'server-acts' }, btn)
        ));
      });
    }

    var inviteHost = $('#inviteServersList');
    var inviteEmpty = $('#inviteServersEmpty');
    if (inviteHost && inviteEmpty) {
      inviteHost.textContent = '';
      inviteEmpty.hidden = needsBot.length > 0;
      needsBot.forEach(function (s) {
        var link = el('a', {
          class: 'btn btn-quiet btn-sm',
          href: '/auth/bot-invite?guild_id=' + encodeURIComponent(s.id)
        }, el('span', { class: 'btn-label', text: 'Join / Add' }));
        inviteHost.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-meta' },
            makeServerAvatar(s),
            el('div', { class: 'server-name' },
              el('b', { text: s.name }),
              el('span', { text: s.id + (s.isManager ? ' • Can add bot' : ' • Ask server admin to invite') })
            )
          ),
          el('div', { class: 'server-acts' }, link)
        ));
      });
    }
  }

  function renderLogsTable() {
    var tbody = $('#logsRows');
    var empty = $('#logsEmpty');
    var search = $('#logsSearch');
    if (!tbody || !empty) return;

    var q = (search ? search.value : '').trim().toLowerCase();
    var filtered = state.events.filter(function (ev) {
      if (state.filter === 'admins' && !ev.is_admin) return false;
      if (state.filter === 'non_admins' && ev.is_admin) return false;
      if (state.filter === 'errors' && (!ev.delivery_errors || ev.delivery_errors.length === 0)) return false;
      if (!q) return true;
      var hay = [ev.username, ev.display_name, ev.user_id, ev.guild_name, ev.guild_id].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    tbody.textContent = '';
    empty.hidden = filtered.length > 0;

    filtered.forEach(function (ev) {
      var adminLabel = ev.is_guild_owner ? 'Server Owner (Admin)' : ev.is_admin ? 'Admin' : 'Not an admin';
      var rolesText = Array.isArray(ev.roles) && ev.roles.length ? ' • Roles: ' + ev.roles.join(', ') : '';
      var delivered = ev.admin_channel_message_sent || ev.admin_dm_sent;
      var deliveryText = delivered ? 'Delivered' : 'Failed';
      if (Array.isArray(ev.delivery_errors) && ev.delivery_errors.length) {
        deliveryText = ev.delivery_errors.map(function (e) { return e.message; }).join('; ');
      }

      var tr = el('tr', null,
        el('th', { scope: 'row' },
          el('div', { text: '@' + ev.username + ' (' + ev.display_name + ')' }),
          el('div', { class: 'hint mono', text: ev.user_id })
        ),
        el('td', { 'data-label': 'Admin status' },
          el('span', { class: ev.is_admin ? 'chip amber' : 'chip ev', text: adminLabel }),
          rolesText ? el('div', { class: 'hint', text: rolesText }) : null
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
          !delivered || (ev.delivery_errors && ev.delivery_errors.length)
            ? el('div', { class: 'hint', text: deliveryText })
            : null
        )
      );
      tbody.appendChild(tr);
    });
  }

  function populateSettingsForm() {
    if (!state.me) return;
    var t = state.me.tenant;
    var ignoreSw = $('#setIgnoreBots');
    var selfSw = $('#setMonitorDest');
    var dmInput = $('#setAdminDm');
    if (ignoreSw) ignoreSw.checked = Boolean(t.ignoreBots);
    if (selfSw) selfSw.checked = Boolean(t.monitorDestinationServer);
    if (dmInput) dmInput.value = t.adminDmUserId || '';
  }

  function refreshAll(forceServers) {
    return Promise.all([
      api('/api/me'),
      api('/api/me/servers' + (forceServers ? '?refresh=1' : '')),
      api('/api/me/events')
    ]).then(function (results) {
      state.me = results[0];
      state.servers = results[1];
      state.events = results[2].events || [];
      renderOverview();
      populateDestinationControls();
      renderServersView();
      renderLogsTable();
      populateSettingsForm();
    });
  }

  function wireForms() {
    var guildSelect = $('#destGuildSelect');
    if (guildSelect) {
      guildSelect.addEventListener('change', function () {
        loadChannelsForGuild(guildSelect.value, null);
      });
    }

    var dmInput = $('#destAdminDmInput');
    if (dmInput) {
      dmInput.addEventListener('input', function () {
        dmInput.dataset.edited = '1';
        dmInput.setCustomValidity('');
        dmInput.removeAttribute('aria-invalid');
      });
    }

    var destForm = $('#destinationForm');
    if (destForm) {
      destForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var msg = $('#destMsg');
        var btn = $('#saveDestBtn');
        var dmVal = dmInput ? dmInput.value.trim() : '';
        if (dmVal && !/^\\d{17,20}$/.test(dmVal)) {
          dmInput.setCustomValidity('Discord User ID must be 17 to 20 digits.');
          dmInput.setAttribute('aria-invalid', 'true');
          dmInput.reportValidity();
          dmInput.focus();
          return;
        }
        if (msg) { msg.textContent = ''; msg.className = 'form-msg'; }
        busy(btn, true, 'Saving');
        api('/api/me/destination', {
          body: {
            destinationGuildId: guildSelect.value,
            destinationChannelId: $('#destChannelSelect').value,
            adminDmUserId: dmVal || null
          }
        }).then(function () {
          if (dmInput) delete dmInput.dataset.edited;
          if (msg) { msg.textContent = 'Destination saved.'; msg.className = 'form-msg ok'; }
          toast('Destination channel saved.');
          return refreshAll();
        }).catch(function (err) {
          if (msg) { msg.textContent = err.message; msg.className = 'form-msg err'; }
          toast(err.message, 'error');
        }).then(function () { busy(btn, false); });
      });
    }

    var testBtn = $('#testAlertBtn');
    if (testBtn) {
      testBtn.addEventListener('click', function () {
        busy(testBtn, true, 'Sending');
        api('/api/me/test', { method: 'POST', body: {} }).then(function (res) {
          toast(res.summary || 'Test alert sent!');
        }).catch(function (err) {
          toast(err.message, 'error');
        }).then(function () { busy(testBtn, false); });
      });
    }

    var refreshBtn = $('#refreshServersBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        busy(refreshBtn, true, 'Refreshing');
        refreshAll(true).then(function () {
          toast('Server list refreshed.');
        }).catch(function (err) {
          toast(err.message, 'error');
        }).then(function () { busy(refreshBtn, false); });
      });
    }

    var logsRefresh = $('#refreshLogsBtn');
    if (logsRefresh) {
      logsRefresh.addEventListener('click', function () {
        busy(logsRefresh, true, 'Refreshing');
        refreshAll().then(function () {
          toast('Join logs updated.');
        }).catch(function (err) {
          toast(err.message, 'error');
        }).then(function () { busy(logsRefresh, false); });
      });
    }

    var search = $('#logsSearch');
    if (search) {
      search.addEventListener('input', renderLogsTable);
    }

    $$('#logFilterChips button').forEach(function (chip) {
      chip.addEventListener('click', function () {
        state.filter = chip.getAttribute('data-filter');
        $$('#logFilterChips button').forEach(function (c) {
          c.setAttribute('aria-pressed', c === chip ? 'true' : 'false');
        });
        renderLogsTable();
      });
    });

    var settingsForm = $('#settingsForm');
    if (settingsForm) {
      var setDm = $('#setAdminDm');
      if (setDm) {
        setDm.addEventListener('input', function () {
          setDm.setCustomValidity('');
          setDm.removeAttribute('aria-invalid');
        });
      }
      settingsForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = $('#saveSettingsBtn');
        var msg = $('#settingsMsg');
        var dmVal = setDm ? setDm.value.trim() : '';
        if (dmVal && !/^\\d{17,20}$/.test(dmVal)) {
          setDm.setCustomValidity('Discord User ID must be 17 to 20 digits.');
          setDm.setAttribute('aria-invalid', 'true');
          setDm.reportValidity();
          setDm.focus();
          return;
        }
        if (msg) { msg.textContent = ''; msg.className = 'form-msg'; }
        busy(btn, true, 'Saving');
        api('/api/me/settings', {
          body: {
            ignoreBots: Boolean($('#setIgnoreBots').checked),
            monitorDestinationServer: Boolean($('#setMonitorDest').checked),
            adminDmUserId: dmVal || null
          }
        }).then(function () {
          if (msg) { msg.textContent = 'Preferences saved.'; msg.className = 'form-msg ok'; }
          toast('Preferences updated.');
          return refreshAll();
        }).catch(function (err) {
          if (msg) { msg.textContent = err.message; msg.className = 'form-msg err'; }
          toast(err.message, 'error');
        }).then(function () { busy(btn, false); });
      });
    }
  }

  initViews();
  wireForms();

  var params = new URLSearchParams(window.location.search);
  var addedGuild = params.get('added_guild');
  var inviteNotice = params.get('notice');
  if (addedGuild || inviteNotice) {
    window.history.replaceState({}, '', window.location.pathname + window.location.hash);
  }

  refreshAll(Boolean(addedGuild)).then(function () {
    if (inviteNotice) toast(inviteNotice);
  }).catch(function (err) {
    toast(err.message, 'error');
  });
})();
`;
}
