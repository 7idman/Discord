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

  function linkError(input, shown) {
    if (!input) return;
    var errorId = input.getAttribute('data-error');
    if (!errorId) return;
    var ids = (input.getAttribute('aria-describedby') || '').split(/\\s+/).filter(function (id) {
      return id && id !== errorId;
    });
    if (shown) ids.push(errorId);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
  }

  function syncInputAria(input, invalid) {
    if (!input) return;
    input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    input.classList.toggle('user-invalid-fallback', Boolean(invalid));
    linkError(input, Boolean(invalid));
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
    filter: 'all',
    pollTimer: null,
    channelsSeq: 0,
    loadedChannelsGuildId: null,
    loadedChannelsPreferredId: ''
  };

  function cancelStatusPoll() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function formatJoinDate(value) {
    if (!value) return 'Unknown';
    var d = new Date(value);
    return isNaN(d.getTime()) ? 'Unknown' : d.toLocaleString();
  }

  function renderSparkline(buckets) {
    var host = $('#ovBars');
    var axis = $('#ovAxis');
    var totalEl = $('#ovTotal');
    if (!host || !Array.isArray(buckets)) return;
    host.textContent = '';
    var max = 1;
    var sum = 0;
    buckets.forEach(function (b) {
      var count = typeof b === 'number' ? b : (b.count || 0);
      sum += count;
      if (count > max) max = count;
    });
    if (totalEl) totalEl.textContent = sum + (sum === 1 ? ' join' : ' joins');
    buckets.forEach(function (b, i) {
      var count = typeof b === 'number' ? b : (b.count || 0);
      var label = typeof b === 'number' ? (i + 'h') : b.label;
      var bar = el('i', { title: label + ': ' + count + ' join(s)' });
      bar.style.setProperty('--i', i);
      if (count === 0) bar.setAttribute('data-k', 'zero');
      else bar.style.setProperty('--h', Math.max(8, Math.round((count / max) * 100)) + '%');
      host.appendChild(bar);
    });
    if (axis && buckets.length >= 2) {
      var lbl = function (b, idx) { return typeof b === 'number' ? (idx + 'h') : b.label; };
      axis.textContent = '';
      axis.appendChild(el('span', { text: lbl(buckets[0], 0) }));
      var mid = Math.floor(buckets.length / 2);
      axis.appendChild(el('span', { text: lbl(buckets[mid], mid) }));
      var last = buckets.length - 1;
      axis.appendChild(el('span', { text: lbl(buckets[last], last) }));
    }
  }

  function renderOverview() {
    if (!state.me) return;
    var t = state.me.tenant;
    var botReady = Boolean(state.me.botOnline);
    var clientStatus = state.me.clientStatus || (botReady ? 'ready' : 'offline');
    var hasToken = Boolean(state.me.hasToken);
    var pillState = botReady ? 'online' : clientStatus === 'connecting' ? 'connecting' : clientStatus === 'error' ? 'error' : 'offline';

    var pill = $('#topStatus');
    var pillText = $('#topStatusText');
    if (pill) pill.setAttribute('data-state', pillState);
    if (pillText) {
      pillText.textContent = botReady ? 'Client Online' : clientStatus === 'connecting' ? 'Connecting' : clientStatus === 'error' ? 'Error' : 'Offline';
    }

    var roBot = $('#roBot');
    var roBotBox = $('#roBotBox');
    var roBotSub = $('#roBotSub');
    if (roBotBox) roBotBox.setAttribute('data-state', pillState);
    if (roBot) {
      roBot.textContent = botReady ? 'Online' : clientStatus === 'connecting' ? 'Connecting' : clientStatus === 'error' ? 'Error' : 'Offline';
    }
    if (roBotSub) {
      if (botReady && state.me.botTag) {
        roBotSub.textContent = 'Logged in as ' + state.me.botTag;
      } else if (clientStatus === 'connecting') {
        roBotSub.textContent = 'Connecting to Discord…';
      } else if (clientStatus === 'error') {
        roBotSub.textContent = state.me.clientStatusMessage || 'Token connection failed';
      } else if (hasToken) {
        roBotSub.textContent = 'Saved token is offline';
      } else {
        roBotSub.textContent = 'Save your user token in Settings';
      }
    }

    var banner = $('#tokenBanner');
    var bannerTitle = $('#tokenBannerTitle');
    var bannerSub = $('#tokenBannerSub');
    if (banner) {
      var showBanner = !hasToken || clientStatus === 'error';
      banner.hidden = !showBanner;
      banner.className = 'banner' + (clientStatus === 'error' ? ' err' : '');
      if (bannerTitle) {
        bannerTitle.textContent = clientStatus === 'error' ? 'Discord client connection error' : 'Connect your Discord user token';
      }
      if (bannerSub) {
        bannerSub.textContent = clientStatus === 'error'
          ? (state.me.clientStatusMessage || 'Your saved token could not connect. Open Settings to update it.')
          : 'Save your Discord user token in Settings to load your servers and start monitoring joins.';
      }
    }

    var roDest = $('#roDest');
    var roDestSub = $('#roDestSub');
    if (roDest) roDest.textContent = t.destinationChannelName ? '#' + t.destinationChannelName : 'Not set yet';
    if (roDestSub) roDestSub.textContent = t.destinationGuildName || 'Pick a destination channel below';

    var count = t.monitoredServers.length;
    var cap = t.maxSourceServers || 100;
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
        var display = ev.display_name || ev.username || 'unknown';
        var username = ev.username || 'unknown';
        var row = el('li', { class: 'server-row' },
          el('div', { class: 'server-meta' },
            el('div', { class: 'server-icon', text: username.slice(0, 2).toUpperCase() }),
            el('div', { class: 'server-name' },
              el('b', { text: '@' + username + ' (' + display + ')' }),
              el('span', { text: (ev.guild_name || ev.guild_id || 'Server') + ' • ' + formatJoinDate(ev.joined_at) })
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

  function renderTokenSection() {
    if (!state.me) return;
    var hasToken = Boolean(state.me.hasToken);
    var last4 = state.me.tokenLast4 || '';
    var status = state.me.clientStatus || (state.me.botOnline ? 'ready' : 'offline');
    var msg = state.me.clientStatusMessage || '';
    var tag = state.me.botTag || '';

    var chip = $('#tokenStatusChip');
    var well = $('#tokenStatusWell');
    var title = $('#tokenStatusTitle');
    var sub = $('#tokenStatusSub');
    var input = $('#discordUserToken');
    var clearBtn = $('#clearTokenBtn');

    if (chip) {
      if (!hasToken) {
        chip.className = 'chip';
        chip.textContent = 'Not saved';
      } else if (status === 'ready') {
        chip.className = 'chip ev';
        chip.textContent = 'Connected ••••' + last4;
      } else if (status === 'connecting') {
        chip.className = 'chip amber';
        chip.textContent = 'Connecting ••••' + last4;
      } else if (status === 'error') {
        chip.className = 'chip red';
        chip.textContent = 'Error ••••' + last4;
      } else {
        chip.className = 'chip';
        chip.textContent = 'Saved ••••' + last4;
      }
    }

    if (well) {
      well.className = 'well' + (status === 'ready' ? ' ev' : status === 'error' ? ' red' : hasToken && status === 'connecting' ? ' amber' : '');
    }
    if (title) {
      if (!hasToken) title.textContent = 'No Discord user token connected';
      else if (status === 'ready') title.textContent = tag ? 'Connected as ' + tag : 'Discord client connected';
      else if (status === 'connecting') title.textContent = 'Connecting to Discord…';
      else if (status === 'error') title.textContent = 'Connection failed';
      else title.textContent = 'Discord token saved (offline)';
    }
    if (sub) {
      if (!hasToken) {
        sub.textContent = 'Paste a Discord user token below to save it in Supabase and start your isolated client.';
      } else if (status === 'ready') {
        sub.textContent = 'Token ending in ••••' + last4 + ' is saved in Supabase and actively watching your monitored servers.';
      } else if (status === 'connecting') {
        sub.textContent = 'Token ending in ••••' + last4 + ' is saved in Supabase. Establishing Discord gateway connection…';
      } else if (status === 'error') {
        sub.textContent = msg || 'Saved token failed to authenticate with Discord. Paste a fresh token below to reconnect.';
      } else {
        sub.textContent = 'Token ending in ••••' + last4 + ' is saved in Supabase.';
      }
    }

    if (input) {
      input.placeholder = hasToken
        ? 'Saved (••••' + last4 + ') — paste a new token to replace'
        : 'Paste Discord user token';
    }
    if (clearBtn) {
      clearBtn.hidden = !hasToken;
    }
  }

  function populateDestinationControls() {
    var guildSelect = $('#destGuildSelect');
    var channelSelect = $('#destChannelSelect');
    var dmInput = $('#destAdminDmInput');
    if (!guildSelect || !channelSelect || !state.servers || !state.me) return;

    var t = state.me.tenant;
    var currentGuildId = guildSelect.dataset.edited ? guildSelect.value : (t.destinationGuildId || '');
    var currentChannelId = channelSelect.dataset.edited ? channelSelect.value : t.destinationChannelId;
    var candidates = state.servers.destinationCandidates || [];

    guildSelect.textContent = '';
    if (!candidates.length && !state.me.hasToken) {
      guildSelect.appendChild(el('option', { value: '', text: 'Save your Discord token in Settings first…' }));
    } else if (!candidates.length && !state.me.botOnline) {
      guildSelect.appendChild(el('option', { value: '', text: 'Waiting for Discord client connection…' }));
    } else {
      guildSelect.appendChild(el('option', { value: '', text: 'Select a Discord server…' }));
    }

    candidates.forEach(function (g) {
      var opt = el('option', { value: g.id, text: g.name + ' (' + g.id + ')' });
      if (g.id === currentGuildId) opt.selected = true;
      guildSelect.appendChild(opt);
    });

    if (dmInput && !dmInput.dataset.edited) {
      dmInput.value = t.adminDmUserId || '';
    }

    if (guildSelect.value) {
      if (
        !channelSelect.dataset.edited &&
        (state.loadedChannelsGuildId !== guildSelect.value ||
          state.loadedChannelsPreferredId !== (currentChannelId || ''))
      ) {
        loadChannelsForGuild(guildSelect.value, currentChannelId);
      }
    } else {
      state.channelsSeq += 1;
      state.loadedChannelsGuildId = null;
      state.loadedChannelsPreferredId = '';
      channelSelect.textContent = '';
      channelSelect.appendChild(el('option', { value: '', text: 'Choose a destination server first' }));
    }
  }

  function loadChannelsForGuild(guildId, preferredChannelId) {
    var channelSelect = $('#destChannelSelect');
    if (!channelSelect) return;
    var seq = ++state.channelsSeq;
    if (!guildId) {
      state.loadedChannelsGuildId = null;
      state.loadedChannelsPreferredId = '';
      channelSelect.textContent = '';
      channelSelect.appendChild(el('option', { value: '', text: 'Choose a destination server first' }));
      return;
    }

    channelSelect.textContent = '';
    channelSelect.appendChild(el('option', { value: '', text: 'Loading channels…' }));

    api('/api/me/guilds/' + encodeURIComponent(guildId) + '/channels').then(function (data) {
      if (seq !== state.channelsSeq) return;
      var guildSelect = $('#destGuildSelect');
      if (guildSelect && guildSelect.value && guildSelect.value !== guildId) return;
      state.loadedChannelsGuildId = guildId;
      state.loadedChannelsPreferredId = preferredChannelId || '';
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
      if (seq !== state.channelsSeq) return;
      state.loadedChannelsGuildId = null;
      state.loadedChannelsPreferredId = '';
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
    var cap = t.maxSourceServers || 100;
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
          api('/api/me/servers', { body: { guildId: s.id, guildName: s.name } }).then(function () {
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
      var statusNote = !state.me.hasToken
        ? 'Save your Discord token in Settings first'
        : !state.me.botOnline
          ? 'Connect your Discord client in Settings, then refresh'
          : 'Join with your token account in Discord, then refresh';
      var statusBadge = !state.me.hasToken
        ? 'No token'
        : !state.me.botOnline
          ? 'Client offline'
          : 'Token not in server';
      needsBot.forEach(function (s) {
        inviteHost.appendChild(el('li', { class: 'server-row' },
          el('div', { class: 'server-meta' },
            makeServerAvatar(s),
            el('div', { class: 'server-name' },
              el('b', { text: s.name }),
              el('span', { text: s.id + ' • ' + statusNote })
            )
          ),
          el('div', { class: 'server-acts' },
            el('span', { class: 'chip', text: statusBadge })
          )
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
          el('div', { text: '@' + (ev.username || 'unknown') + ' (' + (ev.display_name || ev.username || 'unknown') + ')' }),
          el('div', { class: 'hint mono', text: ev.user_id || '—' })
        ),
        el('td', { 'data-label': 'Admin status' },
          el('span', { class: ev.is_admin ? 'chip amber' : 'chip ev', text: adminLabel }),
          rolesText ? el('div', { class: 'hint', text: rolesText }) : null
        ),
        el('td', { 'data-label': 'Source server' },
          el('div', { text: ev.guild_name || ev.guild_id || 'Unknown server' }),
          el('div', { class: 'hint mono', text: ev.guild_id || '—' })
        ),
        el('td', { 'data-label': 'Joined' },
          el('div', { text: formatJoinDate(ev.joined_at) })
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
      renderTokenSection();
      populateDestinationControls();
      renderServersView();
      renderLogsTable();
      populateSettingsForm();
    });
  }

  function scheduleStatusPoll(attemptsLeft) {
    cancelStatusPoll();
    if (attemptsLeft <= 0) return;
    state.pollTimer = setTimeout(function () {
      state.pollTimer = null;
      refreshAll(true).then(function () {
        if (state.me && state.me.clientStatus === 'connecting') {
          scheduleStatusPoll(attemptsLeft - 1);
        } else if (state.me && state.me.clientStatus === 'ready') {
          var msg = $('#tokenMsg');
          if (msg) {
            msg.textContent = 'Connected' + (state.me.botTag ? ' as ' + state.me.botTag : '') + '.';
            msg.className = 'form-msg ok';
          }
          toast('Discord client connected' + (state.me.botTag ? ' as ' + state.me.botTag : '') + '.');
        } else if (state.me && state.me.clientStatus === 'error') {
          var errMsg = state.me.clientStatusMessage || 'Could not connect with that token.';
          var msgEl = $('#tokenMsg');
          if (msgEl) {
            msgEl.textContent = errMsg;
            msgEl.className = 'form-msg err';
          }
          toast(errMsg, 'error');
        }
      }).catch(function () {});
    }, 1500);
  }

  function validateTokenInput(input) {
    if (!input) return false;
    var val = input.value.trim();
    if (!val) {
      input.setCustomValidity('Paste your Discord user token.');
      return false;
    }
    if (/\\s/.test(val)) {
      input.setCustomValidity('Discord user token must not contain spaces or newlines.');
      return false;
    }
    if (val.length < 20) {
      input.setCustomValidity('Enter a valid Discord user token (at least 20 characters).');
      return false;
    }
    input.setCustomValidity('');
    return true;
  }

  function wireForms() {
    var tokenForm = $('#tokenForm');
    var tokenInput = $('#discordUserToken');
    var toggleTokenBtn = $('#toggleTokenBtn');
    var clearTokenBtn = $('#clearTokenBtn');

    if (toggleTokenBtn && tokenInput) {
      toggleTokenBtn.addEventListener('click', function () {
        var showing = tokenInput.type === 'text';
        tokenInput.type = showing ? 'password' : 'text';
        toggleTokenBtn.setAttribute('aria-pressed', showing ? 'false' : 'true');
        toggleTokenBtn.textContent = showing ? 'Show' : 'Hide';
      });
    }

    var tokenTouched = false;
    if (tokenInput) {
      tokenInput.addEventListener('input', function () {
        tokenInput.setCustomValidity('');
        if (tokenTouched) {
          var ok = validateTokenInput(tokenInput);
          syncInputAria(tokenInput, !ok);
        } else {
          syncInputAria(tokenInput, false);
        }
      });
      tokenInput.addEventListener('blur', function () {
        if (!tokenInput.value.trim()) return;
        tokenTouched = true;
        var ok = validateTokenInput(tokenInput);
        syncInputAria(tokenInput, !ok);
      });
      tokenInput.addEventListener('invalid', function () {
        tokenTouched = true;
        syncInputAria(tokenInput, true);
      });
    }

    if (tokenForm && tokenInput) {
      tokenForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = $('#saveTokenBtn');
        var msg = $('#tokenMsg');
        var valid = validateTokenInput(tokenInput);
        if (!valid) {
          syncInputAria(tokenInput, true);
          tokenInput.reportValidity();
          tokenInput.focus();
          return;
        }
        syncInputAria(tokenInput, false);
        cancelStatusPoll();
        var rawToken = tokenInput.value.trim();
        if (msg) { msg.textContent = ''; msg.className = 'form-msg'; }
        busy(btn, true, 'Connecting');
        api('/api/me/token', {
          body: { token: rawToken }
        }).then(function (res) {
          tokenTouched = false;
          tokenInput.value = '';
          tokenInput.type = 'password';
          if (toggleTokenBtn) {
            toggleTokenBtn.setAttribute('aria-pressed', 'false');
            toggleTokenBtn.textContent = 'Show';
          }
          syncInputAria(tokenInput, false);
          if (res.clientError) {
            if (msg) { msg.textContent = res.clientError; msg.className = 'form-msg err'; }
            toast('Token saved, but Discord connection failed: ' + res.clientError, 'error');
            return refreshAll(true);
          }
          if (res.clientStatus === 'ready') {
            var label = 'Token saved & connected' + (res.botTag ? ' as ' + res.botTag : '') + '.';
            if (msg) { msg.textContent = label; msg.className = 'form-msg ok'; }
            toast(label);
            return refreshAll(true);
          }
          if (msg) { msg.textContent = 'Token saved. Connecting to Discord…'; msg.className = 'form-msg ok'; }
          toast('Token saved. Connecting to Discord…');
          return refreshAll(true).then(function () {
            scheduleStatusPoll(6);
          });
        }).catch(function (err) {
          if (msg) { msg.textContent = err.message; msg.className = 'form-msg err'; }
          toast(err.message, 'error');
        }).then(function () { busy(btn, false); });
      });
    }

    if (clearTokenBtn) {
      clearTokenBtn.addEventListener('click', function () {
        var msg = $('#tokenMsg');
        confirmDialog({
          title: 'Disconnect & clear Discord token?',
          body: 'Your isolated Discord client will disconnect immediately and your saved user token will be removed from Supabase.',
          ok: 'Disconnect & clear',
          danger: true
        }).then(function (yes) {
          if (!yes) return;
          cancelStatusPoll();
          busy(clearTokenBtn, true, 'Clearing');
          api('/api/me/token', { body: { clear: true } }).then(function () {
            tokenTouched = false;
            if (tokenInput) {
              tokenInput.value = '';
              tokenInput.setCustomValidity('');
              syncInputAria(tokenInput, false);
            }
            if (msg) { msg.textContent = 'Token cleared and client disconnected.'; msg.className = 'form-msg ok'; }
            toast('Discord token cleared.');
            return refreshAll(true);
          }).catch(function (err) {
            if (msg) { msg.textContent = err.message; msg.className = 'form-msg err'; }
            toast(err.message, 'error');
          }).then(function () { busy(clearTokenBtn, false); });
        });
      });
    }

    var guildSelect = $('#destGuildSelect');
    var channelSelect = $('#destChannelSelect');
    if (guildSelect) {
      guildSelect.addEventListener('change', function () {
        guildSelect.dataset.edited = '1';
        guildSelect.setCustomValidity('');
        guildSelect.removeAttribute('aria-invalid');
        if (channelSelect) {
          delete channelSelect.dataset.edited;
          channelSelect.setCustomValidity('');
          channelSelect.removeAttribute('aria-invalid');
        }
        loadChannelsForGuild(guildSelect.value, null);
      });
    }
    if (channelSelect) {
      channelSelect.addEventListener('change', function () {
        channelSelect.dataset.edited = '1';
        channelSelect.setCustomValidity('');
        channelSelect.removeAttribute('aria-invalid');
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
        var selectedGuild = guildSelect ? guildSelect.value : '';
        var selectedChannel = channelSelect ? channelSelect.value : '';
        if (!selectedGuild && guildSelect) {
          guildSelect.setCustomValidity('Choose a destination server.');
          guildSelect.setAttribute('aria-invalid', 'true');
          guildSelect.reportValidity();
          guildSelect.focus();
          return;
        }
        if (!selectedChannel && channelSelect) {
          channelSelect.setCustomValidity('Choose a destination text channel.');
          channelSelect.setAttribute('aria-invalid', 'true');
          channelSelect.reportValidity();
          channelSelect.focus();
          return;
        }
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
            destinationGuildId: selectedGuild,
            destinationChannelId: selectedChannel,
            adminDmUserId: dmVal || null
          }
        }).then(function () {
          state.loadedChannelsGuildId = selectedGuild;
          state.loadedChannelsPreferredId = selectedChannel;
          if (guildSelect) delete guildSelect.dataset.edited;
          if (channelSelect) delete channelSelect.dataset.edited;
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
          return refreshAll();
        }).catch(function (err) {
          toast(err.message, 'error');
          return refreshAll().catch(function () {});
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
    if (state.me && state.me.clientStatus === 'connecting') {
      scheduleStatusPoll(6);
    }
  }).catch(function (err) {
    toast(err.message, 'error');
  });

  setInterval(function () {
    if (!doc.hidden) {
      api('/api/me').then(function (me) {
        state.me = me;
        renderOverview();
        renderTokenSection();
      }).catch(function () {});
    }
  }, 45000);
})();
`;
}
