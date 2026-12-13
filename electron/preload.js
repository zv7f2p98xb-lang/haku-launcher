const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * Main → renderer olaylarına abone olmak için yardımcı.
 * Electron'un event nesnesi renderer'a sızdırılmaz; geri dönen fonksiyon aboneliği iptal eder.
 */
const subscribe = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// Renderer'a yalnızca izin verilen, dar kapsamlı fonksiyonlar açılır.
// ipcRenderer'ın kendisi asla doğrudan açılmaz.
contextBridge.exposeInMainWorld('haku', {
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    close: () => ipcRenderer.send('window:close'),
    toggleFullscreen: () => ipcRenderer.send('window:toggleFullscreen'),
    /** → boolean */
    isFullscreen: () => ipcRenderer.invoke('window:isFullscreen'),
    /** cb({ minimized, visible, fullscreen }) */
    onStateChange: subscribe('window:state'),
  },
  background: {
    /** → { background: { url, name } | null } */
    get: () => ipcRenderer.invoke('background:get'),
    /**
     * labels: { title, button, filter } — seçili dildeki diyalog metinleri
     * → { background } | { canceled: true } | { error: hataKodu }
     */
    choose: (labels) => ipcRenderer.invoke('background:choose', labels),
    /** → { background: null } | { error: hataKodu } */
    reset: () => ipcRenderer.invoke('background:reset'),
  },
  // Hata durumunda tüm çağrılar { error: kod, detail? } döner; kodlar arayüzde çevrilir.
  game: {
    /** → { settings, gameDir } */
    getSettings: () => ipcRenderer.invoke('game:getSettings'),
    /** partial: değişen alanlar (ör. { username, ramMb, showSnapshots }) → { settings } */
    updateSettings: (partial) => ipcRenderer.invoke('game:updateSettings', partial),

    /**
     * Ayarlardaki snapshot/eski sürüm filtrelerine göre resmi liste.
     * → { versions: [{ id, type, releaseTime, installed }], latest, source: 'network' | 'cache' | 'local' }
     */
    fetchVersions: (opts) => ipcRenderer.invoke('game:fetchVersions', { refresh: Boolean(opts?.refresh) }),

    /** → { ok: true, java, required } | { ok: false, reason, java, required, downloadUrl } */
    checkJava: (versionId) => ipcRenderer.invoke('game:checkJava', versionId),
    /** → { installations: [{ path, version, major, is64Bit }] } */
    findJava: () => ipcRenderer.invoke('game:findJava'),
    /** labels: { title, button } → { java, settings } | { canceled: true } | { error: 'notJava' } */
    chooseJava: (labels) => ipcRenderer.invoke('game:chooseJava', labels),
    /** Adoptium (Temurin) indirme sayfasını tarayıcıda açar */
    openJavaDownload: (major) => ipcRenderer.invoke('game:openJavaDownload', major),
    /** Haku'nun taşınabilir Java'sı (Temurin, runtimes/) → { ok, major, version, path } | { error } */
    installJava: (required) => ipcRenderer.invoke('game:installJava', required),
    listRuntimes: () => ipcRenderer.invoke('game:listRuntimes'),
    /** JVM profilleri önizlemesi → { javaMajor, javaAuto, ramMb, customGc, recommended, presets: [{ id, args, gc, notes }] } */
    jvmPresets: () => ipcRenderer.invoke('game:jvmPresets'),
    /** İşlem önceliği artırıcı bu sistemde çalışır mı (yalnızca Windows) */
    prioritySupported: () => ipcRenderer.invoke('game:prioritySupported'),
    removeJava: (major) => ipcRenderer.invoke('game:removeJava', major),
    onJavaProgress: subscribe('game:javaProgress'),
    openGameFolder: () => ipcRenderer.invoke('game:openGameFolder'),

    /** İndirir ve başlatır. Oyun açılınca → { ok: true }; Java sorunu → { error: 'java', java } */
    // options.serverId: Hızlı Sunucu Girişi (favori sunucuya doğrudan bağlan)
    launch: (versionId, options) => ipcRenderer.invoke('game:launch', versionId, options),
    /** Profili (vanilla/Fabric/Quilt/Forge/NeoForge) kendi klasöründe başlatır */
    launchProfile: (profileId, options) => ipcRenderer.invoke('game:launchProfile', profileId, options),
    /** Dosyaları SHA-1 ile doğrular, bozukları yeniden indirir → { ok, checked, fixed } */
    repair: (versionId) => ipcRenderer.invoke('game:repair', versionId),

    /** → { phase, action, versionId, running, busy } */
    getState: () => ipcRenderer.invoke('game:getState'),
    /** → { logs: [{ time, level, text }] } */
    getLogs: () => ipcRenderer.invoke('game:getLogs'),
    clearLogs: () => ipcRenderer.invoke('game:clearLogs'),

    /** cb({ phase, action, versionId, running, busy }) */
    onStateChange: subscribe('game:state'),
    /** cb({ stage, current, total, percent }) — percent null ise belirsiz ilerleme */
    onProgress: subscribe('game:progress'),
    /** cb([{ time, level: 'info' | 'debug' | 'game' | 'error', text }]) */
    onLog: subscribe('game:log'),
    /** cb({ versionId, code, crashed }) */
    onExit: subscribe('game:exit'),
    /** Oyun çökünce gelen analiz: { reason, action, details, crashReport, logTail, … } */
    onCrashAnalysis: subscribe('game:crashAnalysis'),
  },
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    /** { name?, mcVersion, loader: vanilla|fabric|quilt|forge|neoforge, loaderVersion?, fpsBoost? } */
    create: (input) => ipcRenderer.invoke('profiles:create', input),
    rename: (id, name) => ipcRenderer.invoke('profiles:rename', id, name),
    /** deleteFiles: oyun klasörü Geri Dönüşüm Kutusu'na taşınır */
    remove: (id, opts) => ipcRenderer.invoke('profiles:delete', id, { deleteFiles: Boolean(opts?.deleteFiles) }),
    openFolder: (id) => ipcRenderer.invoke('profiles:openFolder', id),
    loaderVersions: (loader, mcVersion) => ipcRenderer.invoke('loaders:versions', loader, mcVersion),
    /** Dosya seçici açar ve paketi okur (henüz kurmaz): { path, info } */
    chooseModpack: (labels) => ipcRenderer.invoke('modpack:choose', labels),
    /** Sürükle-bırak: File nesnesinin diskteki yolu */
    pathForFile: (file) => webUtils.getPathForFile(file),
    inspectModpack: (filePath) => ipcRenderer.invoke('modpack:inspect', filePath),
    /** Profilin Modrinth içeriğinden arkadaşa gönderilecek paket → { ok, pack } | { error: 'nothingToShare' } */
    sharePack: (id) => ipcRenderer.invoke('profiles:sharePack', id),
    /** Arkadaşın açık dünyası için profili hazırla (sürüm, loader, modlar) → { ok, profile, world, missing, unsynced, synced } */
    prepareFriendJoin: (hostId) => ipcRenderer.invoke('profiles:prepareFriendJoin', hostId),
    cancelFriendJoin: () => ipcRenderer.invoke('profiles:cancelFriendJoin'),
    /** { hostId, kind: waiting|prepare|loader|mod|file, current?, total?, done?, count?, title? } */
    onFriendJoinProgress: subscribe('friends:joinProgress'),
    /** Arkadaştan gelen paketi yeni profile kurar → { ok, profile, installed, missing } */
    installShared: (pack, from) => ipcRenderer.invoke('profiles:installShared', pack, from),
    importModpack: (filePath) => ipcRenderer.invoke('modpack:import', filePath),
    /** { profileId, kind: loader|files|overrides|mod, projectId?, title?, current, total } */
    onProgress: subscribe('content:progress'),
  },
  modrinth: {
    /** params: { query?, type?: mod|shader|resourcepack, loader?: fabric|forge|neoforge|quilt, categories?, sort?, offset?, limit? } */
    search: (profileId, params) => ipcRenderer.invoke('modrinth:search', profileId, params),
    categories: () => ipcRenderer.invoke('modrinth:categories'),
    installed: (profileId) => ipcRenderer.invoke('modrinth:installed', profileId),
    install: (profileId, projectId) => ipcRenderer.invoke('modrinth:install', profileId, projectId),
    uninstall: (profileId, projectId) => ipcRenderer.invoke('modrinth:uninstall', profileId, projectId),
    /** Sodium + Lithium + FerriteCore */
    fpsBoost: (profileId) => ipcRenderer.invoke('modrinth:fpsBoost', profileId),
  },
  // Microsoft (orijinal) hesaplar; offline hesap 'offline' kimliğiyle temsil edilir
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    login: () => ipcRenderer.invoke('accounts:login'),
    setActive: (id) => ipcRenderer.invoke('accounts:setActive', id),
    remove: (uuid) => ipcRenderer.invoke('accounts:remove', uuid),
    validate: (uuid) => ipcRenderer.invoke('accounts:validate', uuid),
  },
  skins: {
    get: (accountId) => ipcRenderer.invoke('skins:get', accountId),
    choose: (labels) => ipcRenderer.invoke('skins:choose', labels),
    load: (filePath) => ipcRenderer.invoke('skins:load', filePath),
    upload: (uuid, fileId, variant) => ipcRenderer.invoke('skins:upload', uuid, fileId, variant),
    reset: (uuid) => ipcRenderer.invoke('skins:reset', uuid),
    setCape: (uuid, capeId) => ipcRenderer.invoke('skins:setCape', uuid, capeId),
    setOffline: (fileId, variant) => ipcRenderer.invoke('skins:setOffline', fileId, variant),
  },
  /** Skin dolabı: kayıtlı skinler, profillere bağlama ('*' = diğer profiller), hesaba giydirme */
  wardrobe: {
    list: () => ipcRenderer.invoke('wardrobe:list'),
    add: (fileId, name, variant) => ipcRenderer.invoke('wardrobe:add', fileId, name, variant),
    saveCurrent: (uuid, name) => ipcRenderer.invoke('wardrobe:saveCurrent', uuid, name),
    update: (id, patch) => ipcRenderer.invoke('wardrobe:update', id, patch),
    remove: (id) => ipcRenderer.invoke('wardrobe:remove', id),
    bind: (profileId, id) => ipcRenderer.invoke('wardrobe:bind', profileId, id),
    wear: (uuid, id) => ipcRenderer.invoke('wardrobe:wear', uuid, id),
  },
  servers: {
    list: () => ipcRenderer.invoke('servers:list'),
    add: (entry) => ipcRenderer.invoke('servers:add', entry),
    update: (id, patch) => ipcRenderer.invoke('servers:update', id, patch),
    remove: (id) => ipcRenderer.invoke('servers:remove', id),
    ping: (address) => ipcRenderer.invoke('servers:ping', address),
  },
  /** Oyun klasörleri: 'root' | 'profile-<id>' | 'version-<id>' */
  instances: {
    list: () => ipcRenderer.invoke('instances:list'),
  },
  crash: {
    last: () => ipcRenderer.invoke('crash:last'),
    /** what: 'log' | 'report' → panoya kopyalar */
    copy: (what) => ipcRenderer.invoke('crash:copy', what),
    openReport: () => ipcRenderer.invoke('crash:openReport'),
    disableMod: (fileName) => ipcRenderer.invoke('crash:disableMod', fileName),
  },
  playtime: {
    /** { profiles: { id: { ms, sessions, lastPlayed } }, versions: {…}, totalMs } */
    get: () => ipcRenderer.invoke('playtime:get'),
    onUpdate: subscribe('playtime:update'),
  },
  screenshots: {
    list: (scope) => ipcRenderer.invoke('screenshots:list', scope),
    copy: (scope, name) => ipcRenderer.invoke('screenshots:copy', scope, name),
    reveal: (scope, name) => ipcRenderer.invoke('screenshots:reveal', scope, name),
    remove: (scope, name) => ipcRenderer.invoke('screenshots:delete', scope, name),
    openFolder: (scope) => ipcRenderer.invoke('screenshots:openFolder', scope),
  },
  worlds: {
    list: (scope) => ipcRenderer.invoke('worlds:list', scope),
    backup: (scope, folder) => ipcRenderer.invoke('worlds:backup', scope, folder),
    openBackups: (scope) => ipcRenderer.invoke('worlds:openBackups', scope),
    openFolder: (scope, folder) => ipcRenderer.invoke('worlds:openFolder', scope, folder),
    /** { scope, folder, processed, total, done? } */
    onProgress: subscribe('worlds:progress'),
  },
  /** Otomatik güncelleme: { state, version, newVersion?, percent?, error? } */
  updates: {
    status: () => ipcRenderer.invoke('updates:status'),
    /** reason: 'online' (internet geri geldi) — kısa aralıkla tekrar edilmez */
    check: (reason) => ipcRenderer.invoke('updates:check', reason === 'online' ? 'online' : undefined),
    install: () => ipcRenderer.invoke('updates:install'),
    onStatus: subscribe('updates:status'),
  },
  /**
   * Haku hesabı ve arkadaşlar. Hatalar { error, message } döner.
   * getSession → { user: { id, email, username, avatarUrl } | null, configured, offline?, avatars? }
   */
  community: {
    /** opts: { kind, tag, query, authorId, before, sort, offset } → { posts, hasMore, isAdmin, banned } */
    feed: (opts) => ipcRenderer.invoke('community:feed', opts),
    post: (id) => ipcRenderer.invoke('community:post', id),
    /** → { images: [{ id, preview, width, height }] } | { canceled } */
    pickImages: (already) => ipcRenderer.invoke('community:pickImages', already),
    /** → { jar: { id, fileName, size, sha256, modName, modVersion, loaders } } | { canceled } */
    pickJar: () => ipcRenderer.invoke('community:pickJar'),
    discardUpload: (id) => ipcRenderer.invoke('community:discardUpload', id),
    /** input: { kind, title, body, tags, imageIds, jarId?, pack? } → { post } */
    create: (input) => ipcRenderer.invoke('community:create', input),
    edit: (id, input) => ipcRenderer.invoke('community:edit', id, input),
    remove: (id) => ipcRenderer.invoke('community:delete', id),
    like: (id, like) => ipcRenderer.invoke('community:like', id, like),
    comments: (postId) => ipcRenderer.invoke('community:comments', postId),
    comment: (postId, body) => ipcRenderer.invoke('community:comment', postId, body),
    deleteComment: (id) => ipcRenderer.invoke('community:deleteComment', id),
    solve: (postId, commentId) => ipcRenderer.invoke('community:solve', postId, commentId),
    /** target: { postId } | { commentId } */
    report: (target, reason) => ipcRenderer.invoke('community:report', target, reason),
    blocked: () => ipcRenderer.invoke('community:blocked'),
    block: (userId, block) => ipcRenderer.invoke('community:block', userId, block),
    installJar: (postId, profileId) => ipcRenderer.invoke('community:installJar', postId, profileId),
    adminReports: () => ipcRenderer.invoke('community:adminReports'),
    adminHide: (target, hidden) => ipcRenderer.invoke('community:adminHide', target, hidden),
    adminResolve: (id) => ipcRenderer.invoke('community:adminResolve', id),
    adminBan: (userId, reason, ban) => ipcRenderer.invoke('community:adminBan', userId, reason, ban),
  },
  voice: {
    /** target: { type: 'squad', squadId } | { type: 'dm', friendId } → { ok, room, me, target } | { error } */
    join: (target) => ipcRenderer.invoke('voice:join', target),
    leave: () => ipcRenderer.invoke('voice:leave'),
    /** WebRTC bağlantı kurulum mesajı (offer / answer / ice / bye) */
    signal: (to, signal) => ipcRenderer.invoke('voice:signal', to, signal),
    setMuted: (muted) => ipcRenderer.invoke('voice:setMuted', muted),
    /** Görebildiğin odalardaki aktif kişiler → { rooms: [{ room, target, users }] } */
    rooms: () => ipcRenderer.invoke('voice:rooms'),
    state: () => ipcRenderer.invoke('voice:state'),
    onState: subscribe('voice:state'),
    onPeers: subscribe('voice:peers'),
    onSignal: subscribe('voice:signal'),
  },
  social: {
    getSession: () => ipcRenderer.invoke('social:getSession'),
    checkUsername: (username) => ipcRenderer.invoke('social:checkUsername', username),
    signUp: (form) => ipcRenderer.invoke('social:signUp', form),
    signIn: (form) => ipcRenderer.invoke('social:signIn', form),
    signOut: () => ipcRenderer.invoke('social:signOut'),
    /** { friends, incoming, outgoing }: [{ id, userId, username, createdAt, updatedAt }] */
    listFriends: () => ipcRenderer.invoke('social:listFriends'),
    sendFriendRequest: (username) => ipcRenderer.invoke('social:sendFriendRequest', username),
    acceptRequest: (friendshipId) => ipcRenderer.invoke('social:acceptRequest', friendshipId),
    removeFriendship: (friendshipId) => ipcRenderer.invoke('social:removeFriendship', friendshipId),
    /** Dosya seçtirir → { ok, id, preview, width, height } | { canceled } | { error } */
    pickAvatar: () => ipcRenderer.invoke('social:pickAvatar'),
    /** Seçilen fotoğrafı kırpıp yükler; crop: { x, y, size } (kaynak piksel) → { ok, user } | { error } */
    uploadAvatar: (id, crop) => ipcRenderer.invoke('social:uploadAvatar', id, crop),
    discardAvatar: () => ipcRenderer.invoke('social:discardAvatar'),
    removeAvatar: () => ipcRenderer.invoke('social:removeAvatar'),
    /** { conversations: [{ friendId, lastBody, lastAt, lastFromMe, unread }], unreadTotal } */
    listConversations: () => ipcRenderer.invoke('social:listConversations'),
    /** opts: { after?: ISO, before?: ISO } → { messages: [{ id, fromMe, body, createdAt, readAt }], hasMore } */
    getMessages: (friendId, opts) => ipcRenderer.invoke('social:getMessages', friendId, opts),
    /** attachment: isteğe bağlı mod paketi (profiles.sharePack → pack) */
    sendMessage: (friendId, body, attachment) => ipcRenderer.invoke('social:sendMessage', friendId, body, attachment ?? null),
    markRead: (friendId) => ipcRenderer.invoke('social:markRead', friendId),
    /** Arkadaşların açık dünyaları → { worlds: [{ hostId, username, avatarUrl, address, mcVersion, loader, profileName }], hosting, hostingStatus, hostingError, realtimeConnected } */
    listFriendWorlds: () => ipcRenderer.invoke('social:listFriendWorlds'),
    retryAnnounceWorld: () => ipcRenderer.invoke('social:retryAnnounceWorld'),
    onFriendWorldsChanged: subscribe('social:friendWorldsChanged'),
    /** Canlı durum gizliliği → { settings: { enabled, showGame, showServer }, available } */
    getPresenceSettings: () => ipcRenderer.invoke('social:getPresenceSettings'),
    setPresenceSettings: (partial) => ipcRenderer.invoke('social:setPresenceSettings', partial),
    /** Squads → { squads: [{ id, name, ownerId, isOwner, members, lastBody, lastAt, lastSenderId, unread }], unreadTotal } */
    listSquads: () => ipcRenderer.invoke('social:listSquads'),
    createSquad: (name, memberIds) => ipcRenderer.invoke('social:createSquad', name, memberIds),
    addSquadMembers: (squadId, memberIds) => ipcRenderer.invoke('social:addSquadMembers', squadId, memberIds),
    removeSquadMember: (squadId, userId) => ipcRenderer.invoke('social:removeSquadMember', squadId, userId),
    leaveSquad: (squadId) => ipcRenderer.invoke('social:leaveSquad', squadId),
    renameSquad: (squadId, name) => ipcRenderer.invoke('social:renameSquad', squadId, name),
    deleteSquad: (squadId) => ipcRenderer.invoke('social:deleteSquad', squadId),
    /** opts: { after?, before? } → { messages: [{ id, senderId, fromMe, body, createdAt, attachment }], hasMore } */
    getSquadMessages: (squadId, opts) => ipcRenderer.invoke('social:getSquadMessages', squadId, opts),
    /** attachment: mod paketi ya da dünya duyurusu ({ kind: 'world', ... }) */
    sendSquadMessage: (squadId, body, attachment) => ipcRenderer.invoke('social:sendSquadMessage', squadId, body, attachment ?? null),
    markSquadRead: (squadId) => ipcRenderer.invoke('social:markSquadRead', squadId),
    /** Duyurulabilecek dünyalar → { hosting: world | null, servers: [world] } */
    shareableWorlds: () => ipcRenderer.invoke('social:shareableWorlds'),
  },
});
