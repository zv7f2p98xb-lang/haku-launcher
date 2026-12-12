(function () {
  'use strict';

  var REPO = 'zv7f2p98xb-lang/haku-launcher';

  // --- 1. GitHub Latest Release Fetcher & Platform Check ---
  function initReleaseFetcher() {
    var ua = navigator.userAgent || '';
    var notwin = document.getElementById('notwin');
    if (notwin && !/Windows/i.test(ua)) {
      notwin.style.display = 'block';
    }

    var downloadBtn = document.getElementById('download');
    var navDownload = document.getElementById('nav-download');
    var navVersion = document.getElementById('nav-version');
    var meta = document.getElementById('meta');

    fetch('https://api.github.com/repos/' + REPO + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
    })
      .then(function (res) {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then(function (rel) {
        var assets = Array.isArray(rel.assets) ? rel.assets : [];
        var exe = assets.find(function (a) {
          return /\.exe$/i.test(a.name || '');
        });
        if (!exe || !exe.browser_download_url) return;

        if (downloadBtn) downloadBtn.href = exe.browser_download_url;
        if (navDownload) navDownload.href = exe.browser_download_url;

        var version = String(rel.tag_name || '').replace(/^v/, '');
        if (navVersion && version) navVersion.textContent = 'v' + version;

        if (meta) {
          var mb = Math.round((Number(exe.size) || 0) / 1048576);
          var date = rel.published_at
            ? new Date(rel.published_at).toLocaleDateString('en', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })
            : '';
          meta.textContent = '';
          var summary = 'Version ' + version + (mb ? ' · ' + mb + ' MB' : '') + (date ? ' · ' + date : '') + ' · ';
          meta.append(document.createTextNode(summary));
          if (rel.html_url) {
            var notes = document.createElement('a');
            notes.href = rel.html_url;
            notes.target = '_blank';
            notes.rel = 'noopener';
            notes.textContent = "What's new";
            meta.append(notes);
          }
        }
      })
      .catch(function () {});
  }

  // --- 2. Tab Switching (Sidebar + Tour Pills + Feature Cards) ---
  var TAB_ORDER = ['home', 'versions', 'profiles', 'library', 'community', 'friends', 'settings'];

  function switchTab(tabId) {
    if (TAB_ORDER.indexOf(tabId) === -1) return;

    document.querySelectorAll('.tour-pill[data-tab-target]').forEach(function (pill) {
      pill.setAttribute('aria-selected', pill.dataset.tabTarget === tabId ? 'true' : 'false');
    });

    document.querySelectorAll('.mk-nav-btn[data-tab-target]').forEach(function (btn) {
      var active = btn.dataset.tabTarget === tabId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      if (btn.parentElement) btn.parentElement.classList.toggle('is-active', active);
    });

    document.querySelectorAll('.mk-view[data-tab-panel]').forEach(function (panel) {
      var active = panel.dataset.tabPanel === tabId;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
  }

  function initTabs() {
    document.querySelectorAll('[data-tab-target]').forEach(function (el) {
      el.addEventListener('click', function () {
        switchTab(el.dataset.tabTarget);
      });
    });

    document.querySelectorAll('[data-jump-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.dataset.jumpTab;
        switchTab(target);
        var preview = document.getElementById('preview');
        if (preview) preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    // Arrow key navigation on tablists
    document.querySelectorAll('[role="tablist"]').forEach(function (tablist) {
      tablist.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        var tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
        var idx = tabs.indexOf(document.activeElement);
        if (idx === -1) return;
        e.preventDefault();
        var dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        var next = tabs[(idx + dir + tabs.length) % tabs.length];
        if (next) {
          next.focus();
          if (next.dataset.tabTarget) switchTab(next.dataset.tabTarget);
        }
      });
    });
  }

  // --- 3. Console Drawer & Home PLAY Simulation ---
  var gameState = 'idle'; // idle | launching | running
  var launchTimer = null;

  function appendConsoleLog(line) {
    var logs = document.getElementById('mk-console-logs');
    if (!logs) return;
    var row = document.createElement('div');
    row.textContent = line;
    logs.appendChild(row);
    logs.scrollTop = logs.scrollHeight;
  }

  function initPlayAndConsole() {
    var playBtn = document.getElementById('mk-play-btn');
    var playImg = document.getElementById('mk-play-img');
    var playtimeMid = document.getElementById('mk-playtime-mid');
    var progressWrap = document.getElementById('mk-progress-wrap');
    var progressLabel = document.getElementById('mk-progress-label');
    var progressPct = document.getElementById('mk-progress-pct');
    var progressFill = document.getElementById('mk-progress-fill');
    var playingDot = document.getElementById('mk-playing-dot');
    var profileSelect = document.getElementById('mk-profile-select');

    var consoleToggle = document.getElementById('mk-console-toggle');
    var consoleDrawer = document.getElementById('mk-console-drawer');
    var consoleClose = document.getElementById('mk-console-close');

    function setConsoleOpen(open) {
      if (!consoleDrawer || !consoleToggle) return;
      consoleDrawer.hidden = !open;
      consoleToggle.classList.toggle('is-active', open);
      consoleToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    if (consoleToggle) {
      consoleToggle.addEventListener('click', function () {
        setConsoleOpen(consoleDrawer ? consoleDrawer.hidden : false);
      });
    }
    if (consoleClose) {
      consoleClose.addEventListener('click', function () {
        setConsoleOpen(false);
      });
    }

    function resetToIdle() {
      clearTimeout(launchTimer);
      gameState = 'idle';
      if (playImg) {
        playImg.src = './assets/play-button.png';
        playImg.alt = 'PLAY';
      }
      if (progressWrap) progressWrap.hidden = true;
      if (playtimeMid) playtimeMid.hidden = false;
      if (playingDot) playingDot.hidden = true;
      if (progressFill) progressFill.style.width = '0%';
    }

    function startLaunch(targetName) {
      if (gameState === 'launching') return;
      if (gameState === 'running') {
        appendConsoleLog('[Haku] Stopping game session...');
        resetToIdle();
        return;
      }

      gameState = 'launching';
      var activeTarget = targetName || (profileSelect ? profileSelect.value : 'Minecraft 1.21.4');
      if (playtimeMid) playtimeMid.hidden = true;
      if (progressWrap) progressWrap.hidden = false;
      if (playingDot) playingDot.hidden = false;

      var stages = [
        { label: 'Checking Java 21 (Haku)...', pct: 28, delay: 0 },
        { label: 'Verifying files & mods...', pct: 64, delay: 650 },
        { label: 'Starting ' + activeTarget + '...', pct: 95, delay: 1300 },
      ];

      stages.forEach(function (st) {
        launchTimer = setTimeout(function () {
          if (gameState !== 'launching') return;
          if (progressLabel) progressLabel.textContent = st.label;
          if (progressPct) progressPct.textContent = st.pct + '%';
          if (progressFill) progressFill.style.width = st.pct + '%';
          appendConsoleLog('[Haku] ' + st.label);
        }, st.delay);
      });

      launchTimer = setTimeout(function () {
        if (gameState !== 'launching') return;
        gameState = 'running';
        if (progressWrap) progressWrap.hidden = true;
        if (playtimeMid) {
          playtimeMid.hidden = false;
          playtimeMid.textContent = 'Playing ' + activeTarget + ' (click PLAYING to stop)';
        }
        if (playImg) {
          playImg.src = './assets/playing-button.png';
          playImg.alt = 'PLAYING';
        }
        appendConsoleLog('[Minecraft] Client running — click PLAYING button to stop demo');
      }, 2000);
    }

    if (playBtn) {
      playBtn.addEventListener('click', function () {
        startLaunch();
      });
    }

    document.querySelectorAll('[data-launch-trigger]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab('home');
        startLaunch(btn.dataset.launchTrigger);
      });
    });
  }

  // --- 4. Versions Tab ---
  var VERSIONS = [
    { id: '1.21.4', type: 'release', installed: true, note: 'Latest Release' },
    { id: '25w02a', type: 'snapshot', installed: false, note: 'Snapshot' },
    { id: '1.21.1', type: 'release', installed: true, note: 'Modded favorite' },
    { id: '1.20.1', type: 'release', installed: true, note: 'Legacy Forge/Fabric' },
    { id: '1.12.2', type: 'release', installed: false, note: 'Requires Java 8' },
    { id: 'b1.7.3', type: 'old', installed: false, note: 'Beta' },
  ];
  var selectedVersion = '1.21.4';
  var activeVersionFilter = 'all';

  function renderVersions() {
    var listEl = document.getElementById('mk-version-list');
    if (!listEl) return;
    listEl.textContent = '';

    var filtered = VERSIONS.filter(function (v) {
      if (activeVersionFilter === 'all') return true;
      if (activeVersionFilter === 'installed') return v.installed;
      return v.type === activeVersionFilter;
    });

    filtered.forEach(function (v) {
      var isSelected = v.id === selectedVersion;
      var row = document.createElement('div');
      row.className = 'mk-version-row' + (isSelected ? ' is-selected' : '');

      var left = document.createElement('div');
      var title = document.createElement('strong');
      title.style.fontSize = '13px';
      title.textContent = 'Minecraft ' + v.id;

      var tag = document.createElement('span');
      tag.className = 'mk-tag ' + (v.installed ? 'mk-tag--emerald' : 'mk-tag--zinc');
      tag.style.marginLeft = '8px';
      tag.textContent = v.installed ? 'Installed' : v.note;

      left.append(title, tag);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isSelected ? 'mk-btn-cyan' : 'mk-btn-ghost';
      btn.textContent = isSelected ? 'Selected' : 'Select';
      btn.addEventListener('click', function () {
        selectedVersion = v.id;
        var select = document.getElementById('mk-profile-select');
        if (select) {
          var opt = Array.from(select.options).find(function (o) {
            return o.value.indexOf(v.id) !== -1;
          });
          if (opt) select.value = opt.value;
        }
        renderVersions();
      });

      row.append(left, btn);
      listEl.append(row);
    });
  }

  function initVersions() {
    renderVersions();
    document.querySelectorAll('#mk-version-filters [data-vfilter]').forEach(function (pill) {
      pill.addEventListener('click', function () {
        activeVersionFilter = pill.dataset.vfilter;
        document.querySelectorAll('#mk-version-filters .mk-pill').forEach(function (p) {
          p.classList.toggle('is-active', p === pill);
        });
        renderVersions();
      });
    });
  }

  // --- 5. Profiles & Modrinth Store Tab ---
  var PROFILES = {
    fps: {
      name: 'FPS Boost',
      meta: 'Fabric 1.21.4',
      installed: ['Sodium', 'Lithium', 'FerriteCore', 'e4mc'],
      store: ['Iris Shaders', 'Mod Menu', 'Entity Culling', 'Zoomify'],
    },
    tech: {
      name: 'Tech Pack',
      meta: 'NeoForge 1.21.1',
      installed: ['Create', 'Applied Energistics 2', 'JEI', 'e4mc'],
      store: ['Mekanism', 'Jade', 'Sophisticated Backpacks'],
    },
    shared: {
      name: 'Cozy Winter',
      meta: 'Shared by @alex · Fabric 1.21.4',
      installed: ['Sodium', 'Iris Shaders', 'Presence Footsteps', 'e4mc'],
      store: ['Sound Physics Remastered', 'Continuity'],
    },
  };
  var activeProfileKey = 'fps';
  var activeProfileSub = 'installed';

  function renderProfileMods() {
    var container = document.getElementById('mk-mods-container');
    var nameEl = document.getElementById('mk-prof-name');
    var metaEl = document.getElementById('mk-prof-meta');
    if (!container) return;

    var prof = PROFILES[activeProfileKey];
    if (nameEl) nameEl.textContent = prof.name;
    if (metaEl) metaEl.textContent = prof.meta;

    container.textContent = '';
    var items = activeProfileSub === 'installed' ? prof.installed : prof.store;

    items.forEach(function (modName) {
      var row = document.createElement('div');
      row.className = 'mk-mod-row';

      var info = document.createElement('div');
      var title = document.createElement('div');
      title.style.fontSize = '12.5px';
      title.style.fontWeight = '600';
      title.textContent = modName;
      var sub = document.createElement('div');
      sub.style.fontSize = '10.5px';
      sub.style.color = 'var(--dim)';
      sub.textContent = activeProfileSub === 'installed' ? 'Modrinth · Verified SHA-256' : 'Available on Modrinth';
      info.append(title, sub);

      var btn = document.createElement('button');
      btn.type = 'button';
      if (activeProfileSub === 'installed') {
        btn.className = 'mk-btn-ghost';
        btn.textContent = 'Remove';
        btn.addEventListener('click', function () {
          prof.installed = prof.installed.filter(function (m) {
            return m !== modName;
          });
          if (prof.store.indexOf(modName) === -1) prof.store.unshift(modName);
          renderProfileMods();
        });
      } else {
        btn.className = 'mk-btn-cyan';
        btn.textContent = 'Install';
        btn.addEventListener('click', function () {
          prof.store = prof.store.filter(function (m) {
            return m !== modName;
          });
          if (prof.installed.indexOf(modName) === -1) prof.installed.unshift(modName);
          renderProfileMods();
        });
      }

      row.append(info, btn);
      container.append(row);
    });
  }

  function initProfiles() {
    renderProfileMods();

    document.querySelectorAll('#mk-profile-list [data-profile]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeProfileKey = btn.dataset.profile;
        document.querySelectorAll('#mk-profile-list .mk-profile-item').forEach(function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        renderProfileMods();
      });
    });

    document.querySelectorAll('[data-psub]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeProfileSub = btn.dataset.psub;
        document.querySelectorAll('[data-psub]').forEach(function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        renderProfileMods();
      });
    });

    var fpsBtn = document.getElementById('mk-fps-boost-btn');
    if (fpsBtn) {
      fpsBtn.addEventListener('click', function () {
        var prof = PROFILES[activeProfileKey];
        ['Sodium', 'Lithium', 'FerriteCore'].forEach(function (m) {
          if (prof.installed.indexOf(m) === -1) prof.installed.unshift(m);
        });
        fpsBtn.textContent = 'FPS Boost Applied ✓';
        renderProfileMods();
        setTimeout(function () {
          fpsBtn.textContent = '1-Click FPS Boost';
        }, 1800);
      });
    }
  }

  // --- 6. Library (Heatmap, Worlds, Screenshots) ---
  function initLibrary() {
    var grid = document.getElementById('mk-heatmap-grid');
    var hoverEl = document.getElementById('mk-hm-hover');
    if (grid) {
      var totalDays = 53 * 7;
      for (var i = 0; i < totalDays; i++) {
        var cell = document.createElement('div');
        cell.className = 'mk-hm-cell';
        // Deterministic pattern resembling real play streaks
        var seed = (i * 37 + 13) % 19;
        var level = i > 345 ? (seed % 4) + 1 : seed < 7 ? 0 : (seed % 4) + 1;
        cell.dataset.level = String(level);
        var mins = level === 0 ? 0 : level * 48 + (i % 25);
        cell.dataset.label =
          mins === 0 ? 'No playtime recorded' : Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm played';
        cell.addEventListener('mouseenter', function (e) {
          if (hoverEl) hoverEl.textContent = e.currentTarget.dataset.label;
        });
        grid.appendChild(cell);
      }
    }

    document.querySelectorAll('#mk-library-tabs [data-lsub]').forEach(function (pill) {
      pill.addEventListener('click', function () {
        var target = pill.dataset.lsub;
        document.querySelectorAll('#mk-library-tabs .mk-pill').forEach(function (p) {
          p.classList.toggle('is-active', p === pill);
        });
        document.querySelectorAll('[data-lpanel]').forEach(function (panel) {
          panel.hidden = panel.dataset.lpanel !== target;
        });
      });
    });

    document.querySelectorAll('.mk-backup-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.textContent = 'Backed up to backups/ ✓';
        btn.disabled = true;
      });
    });
  }

  // --- 7. Community Feed ---
  function initCommunity() {
    document.querySelectorAll('#mk-community-filters [data-cfilter]').forEach(function (pill) {
      pill.addEventListener('click', function () {
        var kind = pill.dataset.cfilter;
        document.querySelectorAll('#mk-community-filters .mk-pill').forEach(function (p) {
          p.classList.toggle('is-active', p === pill);
        });
        document.querySelectorAll('#mk-community-feed [data-ckind]').forEach(function (card) {
          card.hidden = kind !== 'all' && card.dataset.ckind !== kind;
        });
      });
    });

    document.querySelectorAll('.mk-like-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var liked = btn.classList.toggle('is-active');
        var base = Number(btn.dataset.likes) || 0;
        var span = btn.querySelector('span');
        if (span) span.textContent = String(liked ? base + 1 : base);
      });
    });

    document.querySelectorAll('.mk-install-jar-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.textContent = 'Installed to FPS Boost ✓';
        btn.disabled = true;
      });
    });
  }

  // --- 8. Friends, Squads & VoiceBar ---
  function initFriendsAndVoice() {
    var voiceBar = document.getElementById('mk-voice-bar');
    var joinVoiceBtn = document.getElementById('mk-join-voice-btn');
    var muteBtn = document.getElementById('mk-voice-mute');
    var deafenBtn = document.getElementById('mk-voice-deafen');
    var leaveBtn = document.getElementById('mk-voice-leave');

    if (joinVoiceBtn && voiceBar) {
      joinVoiceBtn.addEventListener('click', function () {
        voiceBar.hidden = false;
        joinVoiceBtn.textContent = 'In Voice ✓';
      });
    }
    if (leaveBtn && voiceBar) {
      leaveBtn.addEventListener('click', function () {
        voiceBar.hidden = true;
        if (joinVoiceBtn) joinVoiceBtn.textContent = 'Join Voice';
      });
    }
    if (muteBtn) {
      muteBtn.addEventListener('click', function () {
        var muted = muteBtn.classList.toggle('is-warn');
        muteBtn.textContent = muted ? 'Muted' : 'Mute';
      });
    }
    if (deafenBtn) {
      deafenBtn.addEventListener('click', function () {
        var deaf = deafenBtn.classList.toggle('is-warn');
        deafenBtn.textContent = deaf ? 'Deafened' : 'Deafen';
      });
    }

    var installPackBtn = document.getElementById('mk-install-pack-btn');
    if (installPackBtn) {
      installPackBtn.addEventListener('click', function () {
        installPackBtn.textContent = 'Installed ✓';
        installPackBtn.disabled = true;
      });
    }

    var chatForm = document.getElementById('mk-chat-form');
    var chatInput = document.getElementById('mk-chat-input');
    var chatMsgs = document.getElementById('mk-chat-msgs');
    if (chatForm && chatInput && chatMsgs) {
      chatForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var text = chatInput.value.trim();
        if (!text) return;
        var wrap = document.createElement('div');
        var author = document.createElement('strong');
        author.style.color = 'var(--text)';
        author.textContent = '@steve';
        var body = document.createElement('div');
        body.style.color = 'var(--text-secondary)';
        body.textContent = text;
        wrap.append(author, body);
        chatMsgs.appendChild(wrap);
        chatMsgs.scrollTop = chatMsgs.scrollHeight;
        chatInput.value = '';
      });
    }
  }

  // --- 9. Settings (RAM Slider, JVM Presets, Toggles, Wardrobe) ---
  var JVM_FLAGS = {
    lowLatency: '-XX:+UseZGC -XX:+ZGenerational -XX:+UnlockExperimentalVMOptions',
    largeModpack: '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200',
    light: '-XX:+UseG1GC -XX:MaxGCPauseMillis=100 -XX:+UseStringDeduplication -XX:CICompilerCount=2',
  };

  function initSettings() {
    var ramSlider = document.getElementById('mk-ram-slider');
    var ramVal = document.getElementById('mk-ram-val');
    if (ramSlider && ramVal) {
      ramSlider.addEventListener('input', function () {
        var gb = Number(ramSlider.value);
        var pct = ((gb - 2) / 10) * 100;
        ramSlider.style.setProperty('--fill', pct + '%');
        ramVal.textContent = gb + ' GB (' + gb * 1024 + ' MB)';
      });
    }

    var flagsEl = document.getElementById('mk-jvm-flags');
    document.querySelectorAll('#mk-jvm-presets [data-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('#mk-jvm-presets .mk-preset-btn').forEach(function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        if (flagsEl) flagsEl.textContent = JVM_FLAGS[btn.dataset.preset] || '';
      });
    });

    document.querySelectorAll('.mk-toggle[role="switch"]').forEach(function (sw) {
      sw.addEventListener('click', function () {
        var on = sw.classList.toggle('is-on');
        sw.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    });

    document.querySelectorAll('#mk-wardrobe .mk-skin-card').forEach(function (card) {
      card.addEventListener('click', function () {
        document.querySelectorAll('#mk-wardrobe .mk-skin-card').forEach(function (c) {
          c.classList.remove('is-active');
        });
        card.classList.add('is-active');
      });
    });
  }

  // --- Boot ---
  initReleaseFetcher();
  initTabs();
  initPlayAndConsole();
  initVersions();
  initProfiles();
  initLibrary();
  initCommunity();
  initFriendsAndVoice();
  initSettings();
})();
