import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Download,
  Eye,
  EyeOff,
  Flag,
  FileArchive,
  Hash,
  Heart,
  HelpCircle,
  ImagePlus,
  Images,
  Loader2,
  MessageCircle,
  MessagesSquare,
  MoreHorizontal,
  Package,
  PenSquare,
  Plus,
  RefreshCw,
  Search,
  SendHorizontal,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import { INPUT_CLASS, Modal, PRIMARY_BUTTON, SECONDARY_BUTTON } from '../components/ui.jsx';
import Avatar from '../components/Avatar.jsx';
import { playError, playSuccess } from '../audio/sfx.js';

const api = () => window.haku?.community;
const KINDS = ['discussion', 'question', 'showcase', 'mod'];
const KIND_ICONS = { discussion: MessagesSquare, question: HelpCircle, showcase: Images, mod: Package };
const KIND_STYLES = {
  discussion: 'bg-sky-400/10 text-sky-300',
  question: 'bg-amber-300/10 text-amber-200',
  showcase: 'bg-fuchsia-400/10 text-fuchsia-300',
  mod: 'bg-emerald-400/10 text-emerald-300',
};
const TAG_RE = /^[a-z0-9][a-z0-9-]{0,19}$/;

function useErrorText() {
  const { t } = useLanguage();
  return (res) => {
    const code = res?.error ?? 'unknown';
    for (const key of [`community.errors.${code}`, `profiles.errors.${code}`]) if (hasTranslation(key)) return t(key);
    return t('community.errors.unknown');
  };
}

function useTimeAgo() {
  const { t } = useLanguage();
  return (iso) => {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return t('community.time.now');
    if (s < 3600) return t('community.time.minutes', { count: Math.floor(s / 60) });
    if (s < 86400) return t('community.time.hours', { count: Math.floor(s / 3600) });
    if (s < 86400 * 30) return t('community.time.days', { count: Math.floor(s / 86400) });
    return new Date(iso).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
  };
}

const formatSize = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/**
 * Community: herkese açık akış. Haku hesabıyla (Friends sekmesi) giriş gerekir.
 * social: useSocial(), profiles: useProfiles()
 */
export default function CommunityView({ social, profiles, onGoToFriends }) {
  const { t } = useLanguage();
  let body;
  if (!social.loaded) {
    body = (
      <div className="flex flex-1 items-center justify-center text-zinc-500">
        <Loader2 className="size-6 animate-spin" />
      </div>
    );
  } else if (!social.configured || social.offline || !social.user) {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <div className="glass flex max-w-md flex-col items-center rounded-2xl p-8 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-sky-400/10 text-sky-300">
            <Users className="size-6" />
          </span>
          <h3 className="mt-4 text-base font-semibold text-zinc-100">{t('community.signIn.title')}</h3>
          <p className="mt-1.5 text-sm text-zinc-400">{t('community.signIn.body')}</p>
          <button type="button" onClick={onGoToFriends} className={`${PRIMARY_BUTTON} mt-5`}>
            {t('community.signIn.button')}
          </button>
        </div>
      </div>
    );
  } else body = <Feed social={social} profiles={profiles} />;

  return (
    <section className="animate-fade-in relative h-full bg-gradient-to-b from-slate-900/60 to-zinc-950">
      <div className="flex h-full flex-col overflow-y-auto px-10 pt-10 pb-10">
        <header>
          <h2 className="text-2xl font-bold text-zinc-100">{t('community.title')}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t('community.subtitle')}</p>
        </header>
        {body}
      </div>
    </section>
  );
}

function Feed({ social, profiles }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const [filter, setFilter] = useState({ kind: null, sort: 'new', query: '', tag: null });
  const [search, setSearch] = useState('');
  const [state, setState] = useState({ loading: true, posts: [], hasMore: false, error: null, isAdmin: false, banned: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [composing, setComposing] = useState(false);
  const [reporting, setReporting] = useState(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [toast, setToast] = useState(null);
  const reqId = useRef(0);

  const opts = useCallback(
    (extra = {}) => ({
      kind: filter.kind ?? undefined,
      sort: filter.sort,
      query: filter.query || undefined,
      tag: filter.tag ?? undefined,
      ...extra,
    }),
    [filter],
  );

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    const res = await api()?.feed(opts());
    if (id !== reqId.current) return;
    if (!res || res.error) setState((s) => ({ ...s, loading: false, error: res ?? { error: 'unknown' } }));
    else setState({ loading: false, posts: res.posts, hasMore: res.hasMore, error: null, isAdmin: res.isAdmin, banned: res.banned });
  }, [opts]);

  useEffect(() => {
    load();
  }, [load]);

  // Arama kutusu: yazmayı bırakınca ara
  useEffect(() => {
    const timer = setTimeout(() => setFilter((f) => (f.query === search.trim() ? f : { ...f, query: search.trim() })), 400);
    return () => clearTimeout(timer);
  }, [search]);

  const loadMore = async () => {
    const last = state.posts.at(-1);
    if (!last) return;
    setLoadingMore(true);
    const res = await api().feed(opts(filter.sort === 'top' ? { offset: state.posts.length } : { before: last.createdAt }));
    setLoadingMore(false);
    if (res?.posts) setState((s) => ({ ...s, posts: [...s.posts, ...res.posts.filter((p) => !s.posts.some((x) => x.id === p.id))], hasMore: res.hasMore }));
  };

  const updatePost = (id, patch) => setState((s) => ({ ...s, posts: s.posts.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  const dropPost = (id) => setState((s) => ({ ...s, posts: s.posts.filter((p) => p.id !== id) }));
  const flash = (text, kind = 'ok') => {
    setToast({ text, kind });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3500);
  };

  const block = async (author) => {
    const res = await api().block(author.id, true);
    if (res?.ok) {
      setState((s) => ({ ...s, posts: s.posts.filter((p) => p.author.id !== author.id) }));
      flash(t('community.blocked', { name: author.username ?? '?' }));
    } else flash(errorText(res), 'error');
  };

  const relation = (userId) => {
    if (userId === social.user?.id) return 'me';
    if (social.friends?.some((f) => f.userId === userId)) return 'friend';
    if (social.outgoing?.some((f) => f.userId === userId) || social.incoming?.some((f) => f.userId === userId)) return 'pending';
    return 'none';
  };
  const addFriend = async (author) => {
    const res = await social.sendFriendRequest(author.username);
    if (res?.ok) flash(t('community.friendRequested', { name: author.username }));
    else flash(hasTranslation(`friends.errors.${res?.error}`) ? t(`friends.errors.${res.error}`) : errorText(res), 'error');
  };

  const ctx = { social, profiles, relation, addFriend, block, updatePost, dropPost, setReporting, setLightbox, flash, setTag: (tag) => setFilter((f) => ({ ...f, tag })) };

  return (
    <div className="mt-6 flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t('community.filter.label')}>
          {[null, ...KINDS].map((k) => (
            <button
              key={k ?? 'all'}
              type="button"
              role="tab"
              aria-selected={filter.kind === k}
              onClick={() => setFilter((f) => ({ ...f, kind: k }))}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter.kind === k ? 'bg-cyan-400 text-zinc-950' : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
              }`}
            >
              {t(`community.filter.${k ?? 'all'}`)}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-lg border border-white/10 p-0.5">
            {['new', 'top'].map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filter.sort === s}
                onClick={() => setFilter((f) => ({ ...f, sort: s }))}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${filter.sort === s ? 'bg-white/10 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}
              >
                {t(`community.sort.${s}`)}
              </button>
            ))}
          </div>
          {state.isAdmin && (
            <button type="button" onClick={() => setAdminOpen(true)} className={SECONDARY_BUTTON}>
              <ShieldCheck className="size-4" />
              {t('community.admin.open')}
            </button>
          )}
          <button type="button" onClick={() => setComposing(true)} disabled={state.banned} className={PRIMARY_BUTTON}>
            <PenSquare className="size-4" />
            {t('community.newPost')}
          </button>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-600" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={60}
            placeholder={t('community.search')}
            aria-label={t('community.search')}
            className={`${INPUT_CLASS} py-2 pl-9`}
          />
        </label>
        {filter.tag && (
          <button type="button" onClick={() => setFilter((f) => ({ ...f, tag: null }))} className="flex items-center gap-1 rounded-full bg-cyan-400/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-400/20">
            <Hash className="size-3" />
            {filter.tag}
            <X className="size-3" aria-label={t('community.clearTag')} />
          </button>
        )}
        <button type="button" onClick={load} aria-label={t('community.refresh')} title={t('community.refresh')} className="rounded-lg p-2 text-zinc-400 hover:bg-white/5 hover:text-cyan-300">
          <RefreshCw className={`size-4 ${state.loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {state.banned && (
        <p role="alert" className="mt-3 flex items-center gap-2 rounded-lg border border-rose-400/20 bg-rose-400/[0.07] px-3 py-2 text-xs text-rose-200">
          <Ban className="size-3.5" />
          {t('community.bannedNotice')}
        </p>
      )}

      <div className="mx-auto mt-5 w-full max-w-3xl space-y-4">
        {state.loading && !state.posts.length ? (
          [0, 1, 2].map((i) => <div key={i} className="glass h-40 animate-pulse rounded-2xl" />)
        ) : state.error ? (
          <div className="glass flex flex-col items-center rounded-2xl p-8 text-center">
            <CircleAlert className="size-6 text-amber-300" />
            <p className="mt-3 text-sm text-zinc-300">{errorText(state.error)}</p>
            <button type="button" onClick={load} className={`${SECONDARY_BUTTON} mt-4`}>
              <RefreshCw className="size-4" />
              {t('community.retry')}
            </button>
          </div>
        ) : !state.posts.length ? (
          <div className="glass flex flex-col items-center rounded-2xl p-10 text-center">
            <MessagesSquare className="size-8 text-zinc-600" />
            <p className="mt-3 text-sm font-semibold text-zinc-300">{t('community.empty.title')}</p>
            <p className="mt-1 text-xs text-zinc-500">{t('community.empty.body')}</p>
          </div>
        ) : (
          <>
            {state.posts.map((post) => (
              <PostCard key={post.id} post={post} ctx={ctx} />
            ))}
            {state.hasMore && (
              <button type="button" onClick={loadMore} disabled={loadingMore} className={`${SECONDARY_BUTTON} mx-auto`}>
                {loadingMore ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                {t('community.loadMore')}
              </button>
            )}
          </>
        )}
      </div>

      {toast && (
        <div
          role={toast.kind === 'ok' ? 'status' : 'alert'}
          className={`animate-fade-in fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl px-4 py-2.5 text-sm font-medium shadow-xl ${
            toast.kind === 'ok' ? 'bg-zinc-800 text-zinc-100' : 'bg-rose-500/90 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
      {composing && (
        <ComposeDialog
          profiles={profiles}
          onClose={() => setComposing(false)}
          onCreated={(post) => {
            setComposing(false);
            setState((s) => ({ ...s, posts: [post, ...s.posts] }));
            playSuccess();
          }}
        />
      )}
      {reporting && <ReportDialog target={reporting} onClose={() => setReporting(null)} onDone={() => flash(t('community.report.sent'))} />}
      {adminOpen && <AdminDialog onClose={() => setAdminOpen(false)} onChanged={load} />}
      {lightbox && <Lightbox {...lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gönderi kartı
// ---------------------------------------------------------------------------

function KindBadge({ kind }) {
  const { t } = useLanguage();
  const Icon = KIND_ICONS[kind];
  return (
    <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${KIND_STYLES[kind]}`}>
      <Icon className="size-3" />
      {t(`community.kinds.${kind}`)}
    </span>
  );
}

function PostCard({ post, ctx }) {
  const { t } = useLanguage();
  const timeAgo = useTimeAgo();
  const errorText = useErrorText();
  const [expanded, setExpanded] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [menu, setMenu] = useState(false);
  const [liking, setLiking] = useState(false);
  const long = post.body.length > 420;
  const rel = ctx.relation(post.author.id);

  const toggleLike = async () => {
    if (liking) return;
    setLiking(true);
    const next = !post.liked;
    ctx.updatePost(post.id, { liked: next, likeCount: post.likeCount + (next ? 1 : -1) });
    const res = await api().like(post.id, next);
    setLiking(false);
    if (res?.ok) ctx.updatePost(post.id, { liked: res.liked, likeCount: res.likeCount });
    else {
      ctx.updatePost(post.id, { liked: post.liked, likeCount: post.likeCount });
      ctx.flash(errorText(res), 'error');
    }
  };

  const remove = async () => {
    setMenu(false);
    if (!window.confirm(t('community.confirmDelete'))) return;
    const res = await api().remove(post.id);
    if (res?.ok) ctx.dropPost(post.id);
    else ctx.flash(errorText(res), 'error');
  };
  const hide = async () => {
    setMenu(false);
    const res = await api().adminHide({ postId: post.id }, !post.hidden);
    if (res?.ok) ctx.updatePost(post.id, { hidden: !post.hidden });
    else ctx.flash(errorText(res), 'error');
  };

  return (
    <article className={`glass rounded-2xl p-5 ${post.hidden ? 'opacity-60' : ''}`} aria-label={post.title}>
      <div className="flex items-center gap-3">
        <Avatar name={post.author.username} url={post.author.avatarUrl} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-zinc-100">{post.author.username ?? t('community.unknownUser')}</span>
            {rel === 'friend' && <span className="rounded bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">{t('community.friend')}</span>}
            {rel === 'none' && post.author.username && (
              <button
                type="button"
                onClick={() => ctx.addFriend(post.author)}
                aria-label={t('community.addFriend', { name: post.author.username })}
                title={t('community.addFriend', { name: post.author.username })}
                className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/5 hover:text-cyan-300"
              >
                <UserPlus className="size-3.5" />
              </button>
            )}
          </div>
          <p className="text-[11px] text-zinc-500">
            {timeAgo(post.createdAt)}
            {post.editedAt && ` · ${t('community.edited')}`}
          </p>
        </div>
        {post.hidden && (
          <span className="flex items-center gap-1 rounded-full bg-rose-400/10 px-2 py-0.5 text-[10px] font-bold text-rose-300">
            <EyeOff className="size-3" />
            {t('community.hidden')}
          </span>
        )}
        {post.kind === 'question' && post.solvedCommentId && (
          <span className="flex items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
            <CircleCheck className="size-3" />
            {t('community.solved')}
          </span>
        )}
        <KindBadge kind={post.kind} />
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-label={t('community.menu')}
            aria-expanded={menu}
            className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
          >
            <MoreHorizontal className="size-4" />
          </button>
          {menu && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl border border-white/10 bg-zinc-900 py-1 shadow-2xl">
                {!post.mine && (
                  <MenuItem icon={Flag} onClick={() => (setMenu(false), ctx.setReporting({ postId: post.id, title: post.title }))}>
                    {t('community.report.action')}
                  </MenuItem>
                )}
                {!post.mine && rel !== 'friend' && (
                  <MenuItem icon={Ban} onClick={() => (setMenu(false), ctx.block(post.author))}>
                    {t('community.block', { name: post.author.username ?? '?' })}
                  </MenuItem>
                )}
                {post.canModerate && (
                  <MenuItem icon={post.hidden ? Eye : EyeOff} onClick={hide}>
                    {post.hidden ? t('community.admin.unhide') : t('community.admin.hide')}
                  </MenuItem>
                )}
                {(post.mine || post.canModerate) && (
                  <MenuItem icon={Trash2} danger onClick={remove}>
                    {t('community.delete')}
                  </MenuItem>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <h3 className="mt-3 text-base font-bold break-words text-zinc-100">{post.title}</h3>
      {post.body && (
        <div className="mt-1.5">
          <p className={`text-sm leading-relaxed break-words whitespace-pre-wrap text-zinc-300 ${!expanded && long ? 'line-clamp-6' : ''}`}>{post.body}</p>
          {long && (
            <button type="button" onClick={() => setExpanded((e) => !e)} className="mt-1 text-xs font-semibold text-cyan-300 hover:text-cyan-200">
              {expanded ? t('community.showLess') : t('community.showMore')}
            </button>
          )}
        </div>
      )}

      {post.images.length > 0 && (
        <div className={`mt-3 grid gap-2 ${post.images.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {post.images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => ctx.setLightbox({ images: post.images, index: i })}
              aria-label={t('community.openImage', { index: i + 1 })}
              className="overflow-hidden rounded-xl border border-white/10 bg-zinc-900"
            >
              <img src={src} alt="" loading="lazy" draggable={false} className={`w-full object-cover transition-transform hover:scale-[1.02] ${post.images.length === 1 ? 'max-h-96' : 'aspect-video'}`} />
            </button>
          ))}
        </div>
      )}

      {post.attachment?.kind === 'jar' && <JarCard post={post} ctx={ctx} />}
      {post.attachment?.kind === 'modpack' && <PackAttachment post={post} ctx={ctx} />}

      {post.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {post.tags.map((tag) => (
            <button key={tag} type="button" onClick={() => ctx.setTag(tag)} className="rounded-full bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-zinc-400 hover:bg-cyan-400/10 hover:text-cyan-200">
              #{tag}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 flex items-center gap-1 border-t border-white/5 pt-3">
        <button
          type="button"
          onClick={toggleLike}
          aria-pressed={post.liked}
          aria-label={t('community.like', { count: post.likeCount })}
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
            post.liked ? 'text-rose-300 hover:bg-rose-400/10' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
          }`}
        >
          <Heart className={`size-4 ${post.liked ? 'fill-current' : ''}`} />
          <span className="tabular-nums">{post.likeCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setShowComments((s) => !s)}
          aria-expanded={showComments}
          aria-label={t('community.comments.toggle', { count: post.commentCount })}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-200"
        >
          <MessageCircle className="size-4" />
          <span className="tabular-nums">{post.commentCount}</span>
        </button>
      </div>
      {showComments && <Comments post={post} ctx={ctx} />}
    </article>
  );
}

function MenuItem({ icon: Icon, onClick, danger, children }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium transition-colors ${
        danger ? 'text-rose-300 hover:bg-rose-400/10' : 'text-zinc-300 hover:bg-white/5 hover:text-zinc-100'
      }`}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Ekler
// ---------------------------------------------------------------------------

function ProfilePicker({ profiles, value, onChange, filter }) {
  const { t } = useLanguage();
  const list = (profiles?.profiles ?? []).filter(filter ?? (() => true));
  return (
    <select
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
      aria-label={t('community.jar.profile')}
      className="min-w-0 flex-1 rounded-lg border border-white/10 bg-zinc-950/60 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-cyan-400/50 focus:outline-none"
    >
      <option value="">{list.length ? t('community.jar.chooseProfile') : t('community.jar.noProfiles')}</option>
      {list.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name} · {p.loader} {p.mcVersion}
        </option>
      ))}
    </select>
  );
}

function JarCard({ post, ctx }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const jar = post.attachment;
  const [profileId, setProfileId] = useState(null);
  const [state, setState] = useState(null);
  const compatible = (p) => p.loader !== 'vanilla' && (!jar.loaders.length || jar.loaders.includes(p.loader));

  const install = async () => {
    setState({ busy: true });
    const res = await api().installJar(post.id, profileId);
    if (res?.ok) {
      playSuccess();
      setState({ done: res.alreadyInstalled ? t('community.jar.already') : t('community.jar.installed', { name: res.profileName ?? '' }) });
    } else {
      playError();
      setState({ error: errorText(res) });
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.04] p-3.5">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-400/10 text-emerald-300">
          <FileArchive className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-zinc-100">
            {jar.modName ?? jar.fileName}
            {jar.modVersion && <span className="ml-1.5 font-normal text-zinc-500">{jar.modVersion}</span>}
          </p>
          <p className="truncate text-[11px] text-zinc-500">
            {jar.fileName} · {formatSize(jar.size)} · {jar.loaders.map((l) => t(`community.loaders.${l}`)).join(', ')}
          </p>
        </div>
      </div>
      <p className="mt-2.5 flex items-start gap-1.5 text-[11px] text-amber-200/80">
        <TriangleAlert className="mt-px size-3.5 shrink-0" />
        {t('community.jar.warning')}
      </p>
      <p className="mt-1 truncate font-mono text-[10px] text-zinc-600" title={jar.sha256}>
        SHA-256 {jar.sha256}
      </p>
      <div className="mt-2.5 flex items-center gap-2">
        <ProfilePicker profiles={ctx.profiles} value={profileId} onChange={setProfileId} filter={compatible} />
        <button type="button" onClick={install} disabled={!profileId || state?.busy} className={PRIMARY_BUTTON}>
          {state?.busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          {t('community.jar.install')}
        </button>
      </div>
      {state?.done && <p role="status" className="mt-2 text-xs text-emerald-300">{state.done}</p>}
      {state?.error && <p role="alert" className="mt-2 text-xs text-rose-300">{state.error}</p>}
    </div>
  );
}

function PackAttachment({ post, ctx }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const pack = post.attachment;
  const [state, setState] = useState(null);
  const install = async () => {
    setState({ busy: true });
    const res = await ctx.profiles.installShared(pack, post.author.username);
    if (res?.ok) {
      playSuccess();
      setState({ done: true, missing: res.missing?.length ?? 0 });
    } else {
      playError();
      setState({ error: errorText(res) });
    }
  };
  return (
    <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.04] p-3.5">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-400/10 text-emerald-300">
        <Package className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-zinc-100">{pack.name}</p>
        <p className="truncate text-[11px] text-zinc-500">
          {t(`community.loaders.${pack.loader}`)} {pack.mcVersion} · {t('community.pack.items', { count: pack.items.length })}
        </p>
        {state?.done && (
          <p role="status" className="mt-1 text-xs text-emerald-300">
            {state.missing ? t('community.pack.installedMissing', { count: state.missing }) : t('community.pack.installed')}
          </p>
        )}
        {state?.error && <p role="alert" className="mt-1 text-xs text-rose-300">{state.error}</p>}
      </div>
      <button type="button" onClick={install} disabled={state?.busy || state?.done} className={PRIMARY_BUTTON}>
        {state?.busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        {t('community.pack.install')}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Yorumlar
// ---------------------------------------------------------------------------

function Comments({ post, ctx }) {
  const { t } = useLanguage();
  const timeAgo = useTimeAgo();
  const errorText = useErrorText();
  const [comments, setComments] = useState(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const res = await api().comments(post.id);
    if (res?.comments) setComments(res.comments);
    else setError(errorText(res));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id]);
  useEffect(() => {
    load();
  }, [load]);

  const send = async (e) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    const res = await api().comment(post.id, body);
    setSending(false);
    if (res?.ok) {
      setDraft('');
      ctx.updatePost(post.id, { commentCount: post.commentCount + 1 });
      load();
    } else {
      playError();
      setError(errorText(res));
    }
  };

  const remove = async (c) => {
    const res = await api().deleteComment(c.id);
    if (res?.ok) {
      setComments((list) => list.filter((x) => x.id !== c.id));
      ctx.updatePost(post.id, { commentCount: Math.max(0, post.commentCount - 1), ...(post.solvedCommentId === c.id ? { solvedCommentId: null } : {}) });
    } else setError(errorText(res));
  };
  const solve = async (c) => {
    const next = post.solvedCommentId === c.id ? null : c.id;
    const res = await api().solve(post.id, next);
    if (res?.ok) ctx.updatePost(post.id, { solvedCommentId: next });
    else setError(errorText(res));
  };

  const ordered = comments ? [...comments].sort((a, b) => (b.id === post.solvedCommentId) - (a.id === post.solvedCommentId)) : [];

  return (
    <div className="mt-3 space-y-3">
      {comments === null && !error && <Loader2 className="mx-auto size-4 animate-spin text-zinc-500" />}
      {ordered.map((c) => {
        const solved = c.id === post.solvedCommentId;
        return (
          <div key={c.id} className={`group flex gap-2.5 rounded-xl p-2.5 ${solved ? 'border border-emerald-400/30 bg-emerald-400/[0.05]' : 'bg-white/[0.02]'} ${c.hidden ? 'opacity-50' : ''}`}>
            <Avatar name={c.author.username} url={c.author.avatarUrl} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs">
                <span className="font-semibold text-zinc-200">{c.author.username ?? t('community.unknownUser')}</span>
                <span className="ml-2 text-zinc-600">{timeAgo(c.createdAt)}</span>
                {solved && (
                  <span className="ml-2 inline-flex items-center gap-1 font-semibold text-emerald-300">
                    <CircleCheck className="size-3" />
                    {t('community.comments.solution')}
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-sm break-words whitespace-pre-wrap text-zinc-300">{c.body}</p>
            </div>
            <div className="flex items-start gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              {post.mine && post.kind === 'question' && (
                <IconButton icon={CircleCheck} label={solved ? t('community.comments.unmark') : t('community.comments.mark')} onClick={() => solve(c)} />
              )}
              {!c.mine && <IconButton icon={Flag} label={t('community.report.action')} onClick={() => ctx.setReporting({ commentId: c.id, title: c.body.slice(0, 60) })} />}
              {(c.mine || c.canModerate) && <IconButton icon={Trash2} label={t('community.delete')} onClick={() => remove(c)} danger />}
            </div>
          </div>
        );
      })}
      {comments?.length === 0 && <p className="text-center text-xs text-zinc-600">{t('community.comments.empty')}</p>}
      <form onSubmit={send} className="flex items-end gap-2">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) send(e);
          }}
          rows={1}
          maxLength={2000}
          placeholder={post.kind === 'question' ? t('community.comments.answerPlaceholder') : t('community.comments.placeholder')}
          aria-label={t('community.comments.placeholder')}
          className={`${INPUT_CLASS} max-h-32 min-h-[40px] resize-none py-2`}
        />
        <button type="submit" disabled={!draft.trim() || sending} aria-label={t('community.comments.send')} className={`${PRIMARY_BUTTON} h-10`}>
          {sending ? <Loader2 className="size-4 animate-spin" /> : <SendHorizontal className="size-4" />}
        </button>
      </form>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}

function IconButton({ icon: Icon, label, onClick, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`rounded-md p-1 text-zinc-500 transition-colors ${danger ? 'hover:bg-rose-400/10 hover:text-rose-300' : 'hover:bg-white/5 hover:text-zinc-200'}`}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Yeni gönderi
// ---------------------------------------------------------------------------

function ComposeDialog({ profiles, onClose, onCreated }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const [kind, setKind] = useState('discussion');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [images, setImages] = useState([]);
  const [modSource, setModSource] = useState('jar');
  const [jar, setJar] = useState(null);
  const [packProfile, setPackProfile] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const uploads = useRef([]);
  uploads.current = [...images.map((i) => i.id), ...(jar ? [jar.id] : [])];

  // Pencere kapanırken paylaşılmamış seçimleri bellekten at
  useEffect(() => () => uploads.current.forEach((id) => api()?.discardUpload(id)), []);

  const tags = tagInput
    .split(/[\s,]+/)
    .map((x) => x.replace(/^#/, '').toLowerCase())
    .filter(Boolean);
  const badTag = tags.find((x) => !TAG_RE.test(x)) ?? (tags.length > 5 ? tags[5] : null);

  const pickImages = async () => {
    setError(null);
    setBusy('images');
    const res = await api().pickImages(images.length);
    setBusy(null);
    if (res?.images) setImages((list) => [...list, ...res.images]);
    else if (!res?.canceled) setError(errorText(res));
  };
  const removeImage = (id) => {
    api().discardUpload(id);
    setImages((list) => list.filter((i) => i.id !== id));
  };
  const pickJar = async () => {
    setError(null);
    setBusy('jar');
    const res = await api().pickJar();
    setBusy(null);
    if (res?.jar) {
      if (jar) api().discardUpload(jar.id);
      setJar(res.jar);
      if (!title.trim() && res.jar.modName) setTitle(res.jar.modName + (res.jar.modVersion ? ` ${res.jar.modVersion}` : ''));
    } else if (!res?.canceled) setError(errorText(res));
  };

  const valid =
    title.trim().length >= 3 &&
    !badTag &&
    (kind !== 'showcase' || images.length > 0) &&
    (kind !== 'mod' || (modSource === 'jar' ? jar : packProfile));

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy('post');
    setError(null);
    let pack;
    if (kind === 'mod' && modSource === 'pack') {
      const res = await window.haku?.profiles?.sharePack(packProfile);
      if (!res?.ok) {
        setBusy(null);
        setError(errorText(res));
        return;
      }
      pack = res.pack;
    }
    const res = await api().create({
      kind,
      title: title.trim(),
      body: body.trim(),
      tags,
      imageIds: images.map((i) => i.id),
      jarId: kind === 'mod' && modSource === 'jar' ? jar?.id : undefined,
      pack,
    });
    setBusy(null);
    if (res?.post) {
      uploads.current = [];
      onCreated(res.post);
    } else {
      playError();
      setError(errorText(res));
    }
  };

  return (
    <Modal title={t('community.compose.title')} onClose={onClose} closable={busy !== 'post'} width="max-w-2xl">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={t('community.compose.kind')}>
          {KINDS.map((k) => {
            const Icon = KIND_ICONS[k];
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-xs font-semibold transition-colors ${
                  kind === k ? 'border-cyan-400/50 bg-cyan-400/10 text-cyan-200' : 'border-white/10 text-zinc-400 hover:border-white/20 hover:text-zinc-200'
                }`}
              >
                <Icon className="size-4" />
                {t(`community.kinds.${k}`)}
              </button>
            );
          })}
        </div>
        <p className="-mt-2 text-[11px] text-zinc-500">{t(`community.compose.hint.${kind}`)}</p>

        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t('community.compose.titlePlaceholder')} aria-label={t('community.compose.titlePlaceholder')} className={INPUT_CLASS} />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={5000}
          rows={5}
          placeholder={t('community.compose.bodyPlaceholder')}
          aria-label={t('community.compose.bodyPlaceholder')}
          className={`${INPUT_CLASS} resize-y`}
        />

        {kind === 'mod' && (
          <div className="rounded-xl border border-white/10 p-3">
            <div className="flex gap-1.5">
              {['jar', 'pack'].map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={modSource === s}
                  onClick={() => setModSource(s)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${modSource === s ? 'bg-white/10 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}
                >
                  {t(`community.compose.source.${s}`)}
                </button>
              ))}
            </div>
            {modSource === 'jar' ? (
              <div className="mt-3">
                {jar ? (
                  <div className="flex items-center gap-3 rounded-lg bg-white/[0.03] p-2.5">
                    <FileArchive className="size-5 shrink-0 text-emerald-300" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-zinc-100">{jar.modName ?? jar.fileName}</p>
                      <p className="truncate text-[11px] text-zinc-500">
                        {jar.fileName} · {formatSize(jar.size)} · {jar.loaders.map((l) => t(`community.loaders.${l}`)).join(', ')}
                      </p>
                    </div>
                    <button type="button" onClick={pickJar} className={SECONDARY_BUTTON}>
                      {t('community.compose.changeJar')}
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={pickJar} disabled={busy === 'jar'} className={SECONDARY_BUTTON}>
                    {busy === 'jar' ? <Loader2 className="size-4 animate-spin" /> : <FileArchive className="size-4" />}
                    {t('community.compose.chooseJar')}
                  </button>
                )}
                <p className="mt-2 text-[11px] text-zinc-500">{t('community.compose.jarRules')}</p>
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2">
                <ProfilePicker profiles={profiles} value={packProfile} onChange={setPackProfile} />
              </div>
            )}
          </div>
        )}

        <div>
          <div className="flex flex-wrap gap-2">
            {images.map((img) => (
              <div key={img.id} className="relative size-20 overflow-hidden rounded-lg border border-white/10">
                <img src={img.preview} alt="" className="size-full object-cover" />
                <button
                  type="button"
                  onClick={() => removeImage(img.id)}
                  aria-label={t('community.compose.removeImage')}
                  className="absolute top-1 right-1 rounded-full bg-black/70 p-0.5 text-zinc-200 hover:text-white"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
            {images.length < 4 && (
              <button
                type="button"
                onClick={pickImages}
                disabled={busy === 'images'}
                className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/15 text-[10px] font-semibold text-zinc-500 transition-colors hover:border-cyan-400/40 hover:text-cyan-200"
              >
                {busy === 'images' ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
                {t('community.compose.addImages')}
              </button>
            )}
          </div>
          <p className="mt-1.5 text-[11px] text-zinc-600">{t('community.compose.imageRules')}</p>
        </div>

        <div>
          <input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            maxLength={120}
            placeholder={t('community.compose.tagsPlaceholder')}
            aria-label={t('community.compose.tagsPlaceholder')}
            className={INPUT_CLASS}
          />
          {badTag && <p className="mt-1 text-[11px] text-amber-200">{t('community.compose.badTag', { tag: badTag })}</p>}
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2 text-xs text-amber-200">
            <CircleAlert className="size-3.5 shrink-0" />
            {error}
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-zinc-600">{t('community.compose.public')}</p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={busy === 'post'} className={SECONDARY_BUTTON}>
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={!valid || Boolean(busy)} className={PRIMARY_BUTTON}>
              {busy === 'post' ? <Loader2 className="size-4 animate-spin" /> : <SendHorizontal className="size-4" />}
              {t('community.compose.publish')}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Şikâyet, yönetici, görsel önizleme
// ---------------------------------------------------------------------------

const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'malware', 'other'];

function ReportDialog({ target, onClose, onDone }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const [reason, setReason] = useState('spam');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const text = `${reason}${details.trim() ? `: ${details.trim()}` : ''}`.slice(0, 300);
    const res = await api().report(target.postId ? { postId: target.postId } : { commentId: target.commentId }, text);
    setBusy(false);
    if (res?.ok) {
      onDone();
      onClose();
    } else setError(errorText(res));
  };
  return (
    <Modal title={t('community.report.title')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="truncate text-xs text-zinc-500">“{target.title}”</p>
        <div className="space-y-1.5" role="radiogroup" aria-label={t('community.report.reason')}>
          {REPORT_REASONS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-zinc-300 hover:bg-white/5">
              <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} className="accent-cyan-400" />
              {t(`community.report.reasons.${r}`)}
            </label>
          ))}
        </div>
        <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={250} rows={2} placeholder={t('community.report.details')} aria-label={t('community.report.details')} className={`${INPUT_CLASS} resize-none`} />
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={SECONDARY_BUTTON}>
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Flag className="size-4" />}
            {t('community.report.submit')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AdminDialog({ onClose, onChanged }) {
  const { t } = useLanguage();
  const timeAgo = useTimeAgo();
  const errorText = useErrorText();
  const [reports, setReports] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    const res = await api().adminReports();
    if (res?.reports) setReports(res.reports);
    else setError(errorText(res));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const act = async (fn) => {
    const res = await fn();
    if (res?.ok) {
      await load();
      onChanged();
    } else setError(errorText(res));
  };
  const target = (r) => (r.postId ? { postId: r.postId } : { commentId: r.commentId });

  return (
    <Modal title={t('community.admin.title')} onClose={onClose} width="max-w-3xl">
      {error && <p role="alert" className="mb-3 text-xs text-rose-300">{error}</p>}
      {reports === null ? (
        <Loader2 className="mx-auto size-5 animate-spin text-zinc-500" />
      ) : !reports.length ? (
        <p className="py-6 text-center text-sm text-zinc-500">{t('community.admin.empty')}</p>
      ) : (
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {reports.map((r) => (
            <li key={r.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                <ShieldAlert className="size-3.5 text-amber-300" />
                <span className="font-semibold text-amber-200">{r.reason}</span>
                <span>· {t('community.admin.reportedBy', { name: r.reporter?.username ?? '?', count: r.count })}</span>
                <span className="ml-auto">{timeAgo(r.createdAt)}</span>
              </div>
              <p className="mt-1.5 text-sm font-semibold text-zinc-200">
                {r.commentId ? t('community.admin.commentOn', { title: r.title ?? '' }) : r.title}
                {r.hidden && <span className="ml-2 text-[10px] font-bold text-rose-300">{t('community.hidden')}</span>}
              </p>
              <p className="mt-0.5 line-clamp-3 text-xs whitespace-pre-wrap text-zinc-400">{r.excerpt}</p>
              <p className="mt-1 text-[11px] text-zinc-500">{t('community.admin.author', { name: r.author?.username ?? '?' })}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button type="button" onClick={() => act(() => api().adminHide(target(r), !r.hidden))} className={SECONDARY_BUTTON}>
                  {r.hidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                  {r.hidden ? t('community.admin.unhide') : t('community.admin.hide')}
                </button>
                <button type="button" onClick={() => act(() => api().adminResolve(r.id))} className={SECONDARY_BUTTON}>
                  <CircleCheck className="size-3.5" />
                  {t('community.admin.dismiss')}
                </button>
                {r.author && (
                  <button
                    type="button"
                    onClick={() => window.confirm(t('community.admin.confirmBan', { name: r.author.username ?? '?' })) && act(() => api().adminBan(r.author.id, r.reason, true))}
                    className="flex items-center gap-2 rounded-lg border border-rose-400/30 px-4 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-400/10"
                  >
                    <Ban className="size-3.5" />
                    {t('community.admin.ban')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function Lightbox({ images, index, onClose }) {
  const { t } = useLanguage();
  const [i, setI] = useState(index);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setI((x) => (x + 1) % images.length);
      if (e.key === 'ArrowLeft') setI((x) => (x - 1 + images.length) % images.length);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [images.length, onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={t('community.imageViewer')} className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-10" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <img src={images[i]} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
      <button type="button" onClick={onClose} aria-label={t('common.close')} className="absolute top-5 right-5 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
        <X className="size-5" />
      </button>
      {images.length > 1 && (
        <>
          <button type="button" onClick={() => setI((x) => (x - 1 + images.length) % images.length)} aria-label={t('community.prevImage')} className="absolute left-5 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
            <ChevronLeft className="size-5" />
          </button>
          <button type="button" onClick={() => setI((x) => (x + 1) % images.length)} aria-label={t('community.nextImage')} className="absolute right-5 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
            <ChevronRight className="size-5" />
          </button>
          <p className="absolute bottom-5 text-xs text-zinc-400 tabular-nums">{i + 1} / {images.length}</p>
        </>
      )}
    </div>
  );
}
