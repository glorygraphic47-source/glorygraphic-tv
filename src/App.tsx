import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Earth,
  ExternalLink,
  FolderOpen,
  Info,
  LoaderCircle,
  Menu,
  MessageCircle,
  Plug,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  ACTIVITIES,
  CHANNELS,
  COUNTRIES,
  DEFAULT_WORKSPACE,
  buildContactLinks,
  getCountryFlag,
  getCountryName,
  matchesMarkets,
  sanitizeHttpUrl,
  scoreChannel,
  validateWorkspaceState,
  type CampaignDraft,
  type ChannelAccessCheck,
  type ChannelItem,
  type RegionFilter,
  type WorkspaceState,
} from '@/src/data/catalog';
import { ChannelCard } from '@/src/components/ChannelCard';
import { ChannelDetailModal } from '@/src/components/ChannelDetailModal';
import { CompareModal } from '@/src/components/CompareModal';
import { CampaignComposerModal } from '@/src/components/CampaignComposerModal';
import { DiffusionKitModal } from '@/src/components/DiffusionKitModal';
import { ContactsView } from '@/src/components/ContactsView';
import { CampaignsView } from '@/src/components/CampaignsView';
import { ConnectionsView } from '@/src/components/ConnectionsView';

type TabId = 'discover' | 'campaigns' | 'contacts' | 'connections';

interface DiscoverResult {
  title: string;
  url: string;
  description: string;
}

const LOCAL_STORAGE_KEY = 'glory-pub-v1';

const TAB_LABELS: Record<TabId, string> = {
  discover: 'Explorer les canaux',
  campaigns: 'Mes campagnes',
  contacts: 'Mes contacts',
  connections: 'Connexions',
};

function downloadFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('discover');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Workspace state (persisted to server + localStorage)
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => {
    try {
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (cached) {
        return validateWorkspaceState(JSON.parse(cached));
      }
    } catch {
      // Fall back to default
    }
    return DEFAULT_WORKSPACE;
  });
  const [saveStatus, setSaveStatus] = useState('Enregistré');
  const [hydrated, setHydrated] = useState(false);
  const lastSerializedRef = useRef<string>('');

  // Discover filters
  const [activity, setActivity] = useState('graphisme');
  const [searchQuery, setSearchQuery] = useState('');
  const [preferDirect, setPreferDirect] = useState(true);
  const [kindFilter, setKindFilter] = useState('Tous');
  const [sortBy, setSortBy] = useState<'score' | 'name'>('score');
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('Tous');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Modals & composer state
  const [inspectingChannel, setInspectingChannel] = useState<ChannelItem | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [kitOpen, setKitOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [heroImageError, setHeroImageError] = useState(false);

  // Toast & async checks
  const [toast, setToast] = useState('');
  const [accessChecks, setAccessChecks] = useState<Record<string, ChannelAccessCheck>>({});
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverNote, setDiscoverNote] = useState('');
  const [discoverResults, setDiscoverResults] = useState<DiscoverResult[]>([]);

  const countryMenuRef = useRef<HTMLDivElement | null>(null);

  // Load workspace from backend on mount
  useEffect(() => {
    let cancelled = false;
    fetch('/api/workspace', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { state?: unknown } | null) => {
        if (cancelled || !data?.state) return;
        try {
          const valid = validateWorkspaceState(data.state);
          lastSerializedRef.current = JSON.stringify(valid);
          setWorkspace(valid);
          try {
            localStorage.setItem(LOCAL_STORAGE_KEY, lastSerializedRef.current);
          } catch {
            // Ignore storage quota
          }
          setSaveStatus('Enregistré');
        } catch {
          // Keep current state
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-save workspace changes to backend + localStorage
  useEffect(() => {
    if (!hydrated) return;
    let serialized = '';
    try {
      const validated = validateWorkspaceState(workspace);
      serialized = JSON.stringify(validated);
    } catch {
      setSaveStatus('Coordonnées à vérifier');
      return;
    }

    if (serialized === lastSerializedRef.current) return;

    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, serialized);
    } catch {
      // Ignore storage error
    }

    setSaveStatus('Enregistrement…');
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/workspace', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: workspace }),
        });
        if (res.ok) {
          lastSerializedRef.current = serialized;
          setSaveStatus('Enregistré');
        } else {
          setSaveStatus('Enregistré localement');
        }
      } catch {
        setSaveStatus('Enregistré localement');
      }
    }, 650);

    return () => window.clearTimeout(timer);
  }, [workspace, hydrated]);

  // Close country picker on outside click or Escape
  useEffect(() => {
    if (!countryPickerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCountryPickerOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (countryMenuRef.current && !countryMenuRef.current.contains(e.target as Node)) {
        setCountryPickerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [countryPickerOpen]);

  // Toast timeout
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 5500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const channelKinds = useMemo(
    () => Array.from(new Set(CHANNELS.map((ch) => ch.kind))),
    []
  );

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CHANNELS.filter((ch) => matchesMarkets(ch, workspace.markets))
      .filter((ch) => !preferDirect || ch.contact !== 'restricted')
      .filter((ch) => kindFilter === 'Tous' || ch.kind === kindFilter)
      .filter((ch) => {
        if (!q) return true;
        const haystack = [
          ch.name,
          ch.kind,
          ch.notes,
          ...ch.countries.map(getCountryName),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        return (
          scoreChannel(b, activity, workspace.markets, preferDirect).total -
          scoreChannel(a, activity, workspace.markets, preferDirect).total
        );
      });
  }, [workspace.markets, preferDirect, kindFilter, searchQuery, sortBy, activity]);

  const selectedChannels = useMemo(
    () => CHANNELS.filter((ch) => selectedIds.includes(ch.id)),
    [selectedIds]
  );

  const marketsLabel = useMemo(
    () => workspace.markets.map(getCountryName).join(', '),
    [workspace.markets]
  );

  const contactLinks = useMemo(
    () => buildContactLinks(workspace.contact, draftTitle, marketsLabel),
    [workspace.contact, draftTitle, marketsLabel]
  );
  const configuredContactsCount =
    Number(Boolean(contactLinks.whatsapp)) + Number(Boolean(contactLinks.email));
  const hasAnyContact = configuredContactsCount > 0;

  const toggleMarket = useCallback((code: string) => {
    setWorkspace((prev) => {
      const exists = prev.markets.includes(code);
      if (exists && prev.markets.length <= 1) return prev;
      const nextMarkets = exists
        ? prev.markets.filter((m) => m !== code)
        : [...prev.markets, code];
      return { ...prev, markets: nextMarkets };
    });
  }, []);

  const toggleSelectChannel = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }, []);

  const switchTab = (tab: TabId) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const openNewCampaign = () => {
    setDraftTitle('');
    setDraftBody('');
    setComposerOpen(true);
  };

  const handleCopyDraft = async () => {
    const text = [draftTitle, draftBody].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setToast('Texte copié dans le presse-papiers.');
    } catch {
      setToast('Copie indisponible. Sélectionnez et copiez votre texte manuellement.');
    }
  };

  const handleSaveDraft = () => {
    if (!draftTitle.trim() || !draftBody.trim()) {
      setToast('Complétez le titre et le texte de votre annonce.');
      return;
    }
    const newDraft: CampaignDraft = {
      id: crypto.randomUUID(),
      title: draftTitle.trim(),
      body: draftBody.trim(),
      countries: [...workspace.markets],
      platforms: [...selectedIds],
      at: new Date().toISOString(),
    };
    setWorkspace((prev) => ({
      ...prev,
      campaigns: [newDraft, ...prev.campaigns].slice(0, 30),
    }));
    setComposerOpen(false);
    setToast('Brouillon ajouté à vos campagnes.');
  };

  const buildKitText = () => {
    const contactLines = [
      contactLinks.whatsapp ? `WhatsApp : ${contactLinks.whatsapp}` : '',
      contactLinks.email ? `E-mail : ${workspace.contact.email}` : '',
      sanitizeHttpUrl(workspace.contact.portfolio)
        ? `Portfolio : ${sanitizeHttpUrl(workspace.contact.portfolio)}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const destLines = selectedChannels
      .map(
        (ch) =>
          `- ${ch.name} (${ch.url})\n  Dépôt : ${ch.method}\n  Contact : ${ch.contactNote}\n  Source : ${ch.source}`
      )
      .join('\n\n');

    return [
      workspace.contact.brand || 'GLORY GRAPHIC',
      '='.repeat(40),
      `TITRE : ${draftTitle}`,
      '',
      draftBody,
      '',
      `PAYS CIBLÉS : ${marketsLabel}`,
      '',
      'CONTACT :',
      contactLines || 'À configurer dans Mes contacts',
      '',
      'DESTINATIONS :',
      destLines || 'Aucune destination sélectionnée',
      '',
      'NOTE : Kit de préparation uniquement. Aucune publication automatique effectuée.',
    ].join('\n');
  };

  const handleExportKit = () => {
    if (!draftTitle.trim() || !draftBody.trim()) {
      setKitOpen(false);
      setComposerOpen(true);
      setToast('Complétez votre annonce avant l’export.');
      return;
    }
    if (!hasAnyContact) {
      setKitOpen(false);
      setActiveTab('contacts');
      setToast('Ajoutez un e-mail ou un numéro WhatsApp valide.');
      return;
    }
    downloadFile('GLORY_Pub_kit_diffusion.txt', buildKitText());
    setToast('Kit exporté. Aucune annonce n’a été publiée automatiquement.');
  };

  const handleExportComparison = () => {
    const text = selectedChannels
      .map(
        (ch) =>
          `${ch.name}\n${ch.url}\nContact : ${ch.contactNote}\nDépôt : ${ch.method}\nCoût : ${ch.cost}\nAutomatisation : ${ch.automation}\nFréquentation : non renseignée\nSource : ${ch.source}\n`
      )
      .join('\n---\n\n');
    downloadFile('GLORY_Pub_comparatif.txt', text);
    setToast('Comparatif exporté.');
  };

  const handleExportContactHtml = () => {
    if (!hasAnyContact) return;
    const esc = (s: string) =>
      s.replace(/[&<>"']/g, (ch) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch)
      );
    const portfolio = sanitizeHttpUrl(workspace.contact.portfolio);
    const html = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(workspace.contact.brand)} — contact</title><style>body{margin:0;background:#f7f9fc;font:17px system-ui,-apple-system,sans-serif;color:#0f172a;display:grid;min-height:100vh;place-items:center}main{background:#fff;border:1px solid #e2e8f0;padding:40px;border-radius:18px;max-width:500px;width:calc(100% - 32px);margin:20px}h1{margin-top:0;font-size:26px}a{display:block;background:#1d4ed8;color:#fff;padding:14px 18px;margin:12px 0;border-radius:10px;text-decoration:none;font-weight:600;text-align:center}a.wa{background:#15803d}a.sec{background:#fff;color:#0f172a;border:1px solid #cbd5e1}</style><main><h1>${esc(workspace.contact.brand)}</h1><p>Parlons de votre projet.</p>${contactLinks.whatsapp ? `<a class="wa" href="${esc(contactLinks.whatsapp)}">Me contacter sur WhatsApp</a>` : ''}${contactLinks.email ? `<a href="${esc(contactLinks.email)}">M’écrire par e-mail</a>` : ''}${portfolio ? `<a class="sec" href="${esc(portfolio)}">Voir mon portfolio</a>` : ''}<p style="color:#64748b;font-size:14px;margin-top:24px">Basé au ${esc(getCountryName(workspace.contact.home))} · À distance</p></main></html>`;
    downloadFile('GLORY_GRAPHIC_contact.html', html, 'text/html;charset=utf-8');
    setToast('Fiche contact HTML exportée. Hébergez ce fichier pour disposer d’un lien public.');
  };

  const handleCheckAccess = async (channel: ChannelItem) => {
    setCheckingId(channel.id);
    try {
      const res = await fetch('/api/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: channel.id }),
      });
      const data = (await res.json()) as Partial<ChannelAccessCheck> & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Vérification indisponible.');
      if (!data.state || !data.at || !data.message) {
        throw new Error('Réponse de vérification invalide.');
      }
      setAccessChecks((prev) => ({
        ...prev,
        [channel.id]: {
          state: data.state as 'accessible' | 'review',
          statusCode: data.statusCode,
          at: data.at as string,
          message: data.message as string,
        },
      }));
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Vérification indisponible.');
    } finally {
      setCheckingId(null);
    }
  };

  const handleDiscover = async () => {
    setDiscoverLoading(true);
    setDiscoverNote('');
    try {
      const res = await fetch('/api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: searchQuery.trim() || activity,
          country: workspace.markets[0] || 'FR',
        }),
      });
      const data = (await res.json()) as {
        results?: DiscoverResult[];
        note?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Recherche indisponible.');
      const validResults = Array.isArray(data.results)
        ? data.results.filter(
            (r) =>
              typeof r.title === 'string' &&
              typeof r.description === 'string' &&
              Boolean(sanitizeHttpUrl(r.url))
          )
        : [];
      setDiscoverResults(validResults);
      setDiscoverNote(data.note || 'Sources découvertes : conditions à vérifier.');
    } catch (err) {
      setDiscoverNote(err instanceof Error ? err.message : 'Recherche indisponible.');
    } finally {
      setDiscoverLoading(false);
    }
  };

  const navItems: Array<{ id: TabId; label: string; icon: typeof Compass }> = [
    { id: 'discover', label: 'Explorer les canaux', icon: Compass },
    { id: 'campaigns', label: 'Mes campagnes', icon: FolderOpen },
    { id: 'contacts', label: 'Mes contacts', icon: MessageCircle },
    { id: 'connections', label: 'Connexions', icon: Plug },
  ];

  return (
    <div className="min-h-screen bg-[#F7F9FC] text-slate-900 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-white border-r border-slate-200 flex flex-col justify-between p-5 shrink-0 smooth-transition ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-2">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                switchTab('discover');
              }}
              className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              <span className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center">
                <Earth className="w-4 h-4" />
              </span>
              <span>
                GLORY <span className="font-normal text-blue-700">Pub</span>
              </span>
            </a>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Fermer le menu"
              className="lg:hidden w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <p className="text-xs font-medium text-slate-400 mb-1">Activité active</p>
            <p className="text-sm font-semibold text-slate-900 truncate">
              {workspace.contact.brand || 'GLORY GRAPHIC'}
            </p>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {getCountryFlag(workspace.contact.home)} {getCountryName(workspace.contact.home)}
            </p>
          </div>

          <nav aria-label="Navigation principale" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap smooth-transition ${
                    isActive
                      ? 'bg-blue-50 text-blue-800 font-semibold'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-blue-700' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'campaigns' && workspace.campaigns.length > 0 && (
                    <span className="font-mono-tabular text-xs text-slate-500">
                      {workspace.campaigns.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-5 border-t border-slate-100 space-y-2">
          <p className="text-xs font-semibold text-slate-800">Du Bénin au monde.</p>
          <p className="text-xs text-slate-500 leading-relaxed">
            Vos coordonnées restent les mêmes ; vos horizons s’élargissent.
          </p>
          <button
            type="button"
            onClick={() => switchTab('contacts')}
            className="text-xs font-semibold text-blue-700 hover:underline pt-1 inline-block"
          >
            Configurer mes contacts
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left + Save note & 1 Primary CTA on right */}
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-5 sm:px-8 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Ouvrir le menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden w-9 h-9 -ml-2 rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-100 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap shrink-0 hidden sm:inline">
                Mon espace
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 hidden sm:inline" />
              <strong className="font-semibold text-slate-900 truncate">
                {TAB_LABELS[activeTab]}
              </strong>
            </div>
          </div>

          <div className="flex items-center gap-5 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {saveStatus}
            </span>
            <button
              type="button"
              onClick={openNewCampaign}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 whitespace-nowrap shrink-0 smooth-transition"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Nouvelle campagne</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 py-8 pb-24 space-y-10">
          {activeTab === 'discover' && (
            <>
              {/* Hero Split */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                <div className="lg:col-span-6 flex flex-col justify-center space-y-5 py-2">
                  <p className="text-sm font-medium text-blue-700">Audience internationale</p>
                  <h1 className="text-4xl sm:text-5xl font-bold text-slate-900 tracking-tight leading-[1.1] text-balance">
                    Vos clients peuvent être{' '}
                    <span className="text-blue-700">partout.</span>
                  </h1>
                  <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                    Trouvez les bons espaces, comparez vos options et préparez une annonce claire qui donne envie de vous contacter directement.
                  </p>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-sm text-slate-600">
                    <span className="inline-flex items-center gap-2">
                      <Earth className="w-4 h-4 text-blue-700 shrink-0" />
                      <span>Europe, Amériques, Afrique</span>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>WhatsApp et e-mail</span>
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-6 relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 min-h-[260px] lg:min-h-[320px]">
                  {!heroImageError ? (
                    <img
                      src="/src/assets/images/hero_global_studio_1796308151217.jpg"
                      alt="Bureau de studio créatif international GLORY Pub"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImageError(true)}
                      className="w-full h-full object-cover lg:absolute lg:inset-0"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-slate-200 via-slate-100 to-blue-100" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-900/25 to-transparent" />
                  <div className="absolute bottom-0 inset-x-0 p-5 sm:p-6 text-white space-y-1.5">
                    <p className="text-xs text-white/85">
                      🇫🇷 France · 🇨🇦 Canada · 🇧🇯 Bénin
                    </p>
                    <p className="text-base font-semibold leading-snug">
                      Un contact direct, où que soit votre client.
                    </p>
                  </div>
                </div>
              </section>

              {/* 3-Column KPI Strip */}
              <section
                aria-label="Synthèse de votre ciblage"
                className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200"
              >
                <div className="p-5 flex items-center gap-4">
                  <div className="w-11 h-11 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Earth className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl font-semibold text-slate-900 font-mono-tabular">
                      {workspace.markets.length}{' '}
                      <span className="text-sm font-normal text-slate-600 font-sans">
                        pays ciblés
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      {workspace.markets.slice(0, 3).map(getCountryName).join(', ')}
                      {workspace.markets.length > 3 ? '…' : ''}
                    </p>
                  </div>
                </div>

                <div className="p-5 flex items-center gap-4">
                  <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                    <BarChart3 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl font-semibold text-slate-900 font-mono-tabular">
                      {filteredChannels.length}{' '}
                      <span className="text-sm font-normal text-slate-600 font-sans">
                        canaux à étudier
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      Répertoire initial documenté
                    </p>
                  </div>
                </div>

                <div className="p-5 flex items-center gap-4">
                  <div className="w-11 h-11 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xl font-semibold text-slate-900 font-mono-tabular">
                      {configuredContactsCount}{' '}
                      <span className="text-sm font-normal text-slate-600 font-sans">
                        contacts configurés
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={() => switchTab('contacts')}
                      className="text-xs font-semibold text-blue-700 hover:underline mt-0.5"
                    >
                      {hasAnyContact ? 'Voir mes coordonnées' : 'Ajouter mes coordonnées'}
                    </button>
                  </div>
                </div>
              </section>

              {/* Channel Explorer Section */}
              <section className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
                      Le bon canal pour le bon public
                    </h2>
                    <p className="text-sm text-slate-600 mt-1">
                      Comparez avant de choisir où diffuser votre annonce.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={selectedChannels.length < 2}
                    onClick={() => setCompareOpen(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 self-start sm:self-auto"
                  >
                    <BarChart3 className="w-4 h-4 text-blue-700" />
                    <span>
                      Comparer
                      {selectedChannels.length > 1
                        ? ` (${Math.min(3, selectedChannels.length)})`
                        : ''}
                    </span>
                  </button>
                </div>

                {/* Filter Controls Bar */}
                <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col md:flex-row items-stretch gap-3">
                  {/* Country Picker Dropdown */}
                  <div className="relative" ref={countryMenuRef}>
                    <button
                      type="button"
                      aria-expanded={countryPickerOpen}
                      onClick={() => setCountryPickerOpen((o) => !o)}
                      className="w-full md:w-auto inline-flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-slate-50/70 text-sm font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Earth className="w-4 h-4 text-slate-500" />
                        <span>
                          {workspace.markets.length === 1
                            ? getCountryName(workspace.markets[0])
                            : `${workspace.markets.length} pays sélectionnés`}
                        </span>
                      </span>
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    </button>

                    {countryPickerOpen && (
                      <div className="absolute left-0 top-full mt-2 z-30 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl p-4 shadow-xl space-y-3">
                        <div className="flex items-center justify-between">
                          <strong className="text-sm font-semibold text-slate-900">
                            Choisir mes marchés
                          </strong>
                          <button
                            type="button"
                            aria-label="Fermer les pays"
                            onClick={() => setCountryPickerOpen(false)}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                          {(['Tous', 'Afrique', 'Europe', 'Amériques'] as RegionFilter[]).map(
                            (reg) => (
                              <button
                                key={reg}
                                type="button"
                                onClick={() => setRegionFilter(reg)}
                                className={`flex-1 py-1.5 px-2 rounded-md text-xs font-medium whitespace-nowrap smooth-transition ${
                                  regionFilter === reg
                                    ? 'bg-white text-blue-700 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {reg}
                              </button>
                            )
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto py-1">
                          {COUNTRIES.filter(
                            (c) => regionFilter === 'Tous' || c.region === regionFilter
                          ).map((country) => (
                            <label
                              key={country.code}
                              className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer hover:text-slate-900 py-1"
                            >
                              <input
                                type="checkbox"
                                checked={workspace.markets.includes(country.code)}
                                onChange={() => toggleMarket(country.code)}
                                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                              />
                              <span className="truncate">
                                {country.flag} {country.name}
                              </span>
                            </label>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => setCountryPickerOpen(false)}
                          className="w-full py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800"
                        >
                          Appliquer la sélection
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Activity Select */}
                  <label className="relative flex items-center md:w-64">
                    <span className="sr-only">Votre activité</span>
                    <select
                      value={activity}
                      onChange={(e) => setActivity(e.target.value)}
                      className="w-full appearance-none px-3.5 py-2.5 pr-9 rounded-lg border border-slate-200 bg-white text-sm text-slate-800 focus:outline-none focus:border-blue-600"
                    >
                      {ACTIVITIES.map((act) => (
                        <option key={act.value} value={act.value}>
                          {act.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 pointer-events-none" />
                  </label>

                  {/* Search Input */}
                  <div className="relative flex-1 flex items-center">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label="Filtrer les canaux"
                      placeholder="Un site, un pays, un type de canal…"
                      className="w-full pl-10 pr-9 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        aria-label="Effacer la recherche"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 w-6 h-6 rounded flex items-center justify-center text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Interactive Country Filter Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {workspace.markets.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => toggleMarket(code)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50/80 border border-blue-200/80 text-xs font-medium text-blue-800 hover:bg-blue-100/70 whitespace-nowrap"
                    >
                      <span>
                        {getCountryFlag(code)} {getCountryName(code)}
                      </span>
                      {workspace.markets.length > 1 && <X className="w-3.5 h-3.5 text-blue-600" />}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCountryPickerOpen((o) => !o)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ajouter un pays</span>
                  </button>
                </div>

                {/* Subfilters Row */}
                <div className="pb-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2.5 cursor-pointer text-sm text-slate-700 select-none">
                    <input
                      type="checkbox"
                      checked={preferDirect}
                      onChange={(e) => setPreferDirect(e.target.checked)}
                      className="sr-only peer"
                    />
                    <span className="w-8 h-5 rounded-full bg-slate-300 peer-checked:bg-blue-700 relative smooth-transition after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-3 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-focus-visible:ring-offset-2" />
                    <span>Privilégier le contact direct</span>
                  </label>

                  <div className="flex items-center gap-3">
                    <select
                      value={kindFilter}
                      aria-label="Type de canal"
                      onChange={(e) => setKindFilter(e.target.value)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-blue-600"
                    >
                      <option value="Tous">Tous les canaux</option>
                      {channelKinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {kind}
                        </option>
                      ))}
                    </select>

                    <select
                      value={sortBy}
                      aria-label="Tri"
                      onChange={(e) => setSortBy(e.target.value as 'score' | 'name')}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:border-blue-600"
                    >
                      <option value="score">Par adéquation</option>
                      <option value="name">Par nom</option>
                    </select>
                  </div>
                </div>

                {/* Results Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <strong className="font-semibold text-slate-800 font-mono-tabular">
                    {filteredChannels.length} canaux à étudier
                  </strong>
                  <span className="text-xs text-slate-500">
                    Sources initiales : 3 décembre 2026 · Trafic non renseigné
                  </span>
                </div>

                {/* Channel Cards Grid */}
                {filteredChannels.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                    {filteredChannels.map((channel) => (
                      <ChannelCard
                        key={channel.id}
                        channel={channel}
                        selected={selectedIds.includes(channel.id)}
                        scoreTotal={
                          scoreChannel(channel, activity, workspace.markets, preferDirect).total
                        }
                        accessCheck={accessChecks[channel.id]}
                        onToggleSelect={toggleSelectChannel}
                        onInspect={setInspectingChannel}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                    <Search className="w-8 h-8 text-slate-400 mx-auto" />
                    <h3 className="text-base font-semibold text-slate-900">
                      Aucun canal dans cette sélection
                    </h3>
                    <p className="text-sm text-slate-600">
                      Essayez d’autres filtres ou lancez une recherche web.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setKindFilter('Tous');
                        setPreferDirect(false);
                      }}
                      className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Réinitialiser les filtres
                    </button>
                  </div>
                )}

                {/* Web Discovery Extension */}
                <section className="bg-blue-50/50 border border-blue-200/70 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-lg bg-white border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
                      <Search className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">
                        Élargir la recherche
                      </h3>
                      <p className="text-sm text-slate-600 mt-0.5">
                        Découvrez d’autres destinations, puis vérifiez leurs conditions.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <a
                      href={`https://www.google.com/search?q=${encodeURIComponent(
                        `${activity} annonce services annuaire ${workspace.markets.map(getCountryName).join(' ')}`
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>Recherche manuelle</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      disabled={discoverLoading}
                      onClick={handleDiscover}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                    >
                      {discoverLoading ? (
                        <LoaderCircle className="w-4 h-4 animate-spin" />
                      ) : (
                        <Search className="w-4 h-4" />
                      )}
                      <span>Recherche connectée</span>
                    </button>
                  </div>
                </section>

                {discoverNote && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 p-4 rounded-xl bg-white border border-slate-200 text-xs text-slate-700"
                  >
                    <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                    <span>{discoverNote}</span>
                  </div>
                )}

                {discoverResults.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {discoverResults.map((res) => (
                      <article key={res.url} className="p-4 space-y-1">
                        <a
                          href={res.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline"
                        >
                          <span>{res.title}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                        <p className="text-xs text-slate-600">{res.description}</p>
                        <p className="text-[11px] text-slate-400">
                          Source découverte, autorisations de publication non vérifiées.
                        </p>
                      </article>
                    ))}
                  </div>
                )}

                <p className="flex items-start gap-2 text-xs text-slate-500 pt-2">
                  <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <span>
                    La grille compare l’activité, le pays et les possibilités de contact. Elle ne mesure ni le trafic ni les ventes futures. Les conditions restent à vérifier.
                  </span>
                </p>
              </section>
            </>
          )}

          {activeTab === 'campaigns' && (
            <CampaignsView
              campaigns={workspace.campaigns}
              onCreateNew={openNewCampaign}
              onOpenDraft={(draft) => {
                setDraftTitle(draft.title);
                setDraftBody(draft.body);
                setWorkspace((prev) => ({
                  ...prev,
                  markets: draft.countries.length ? draft.countries : prev.markets,
                }));
                setSelectedIds(draft.platforms);
                setComposerOpen(true);
              }}
              onDeleteDraft={(id) => {
                setWorkspace((prev) => ({
                  ...prev,
                  campaigns: prev.campaigns.filter((c) => c.id !== id),
                }));
                setToast('Brouillon supprimé.');
              }}
            />
          )}

          {activeTab === 'contacts' && (
            <ContactsView
              contact={workspace.contact}
              markets={workspace.markets}
              saveStatus={saveStatus}
              onChangeContact={(nextContact) =>
                setWorkspace((prev) => ({ ...prev, contact: nextContact }))
              }
              onExportContactHtml={handleExportContactHtml}
            />
          )}

          {activeTab === 'connections' && <ConnectionsView />}
        </main>

        {/* Quiet Footer */}
        <footer className="border-t border-slate-200 bg-white px-5 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>GLORY Pub · Votre activité, sans frontières.</span>
          <button
            type="button"
            onClick={() => switchTab('connections')}
            className="text-blue-700 font-medium hover:underline"
          >
            État des connexions
          </button>
        </footer>
      </div>

      {/* Bottom Floating Selection Bar (when selecting channels on Discover) */}
      {selectedIds.length > 0 && activeTab === 'discover' && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-2xl bg-slate-900 text-white rounded-xl px-4 py-3 shadow-xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center">
              <Check className="w-4 h-4" />
            </span>
            <strong className="text-sm font-semibold font-mono-tabular">
              {selectedIds.length} {selectedIds.length > 1 ? 'canaux sélectionnés' : 'canal sélectionné'}
            </strong>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-xs text-slate-300 hover:text-white underline"
            >
              Effacer
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedChannels.length < 2}
              onClick={() => setCompareOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
            >
              Comparer
            </button>
            <button
              type="button"
              onClick={() => (draftTitle && draftBody ? setKitOpen(true) : setComposerOpen(true))}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-xs font-semibold text-white hover:bg-blue-500 whitespace-nowrap"
            >
              Préparer la diffusion
            </button>
          </div>
        </div>
      )}

      {/* Notification Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 right-5 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg flex items-center gap-3 text-sm"
        >
          <Info className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="flex-1">{toast}</span>
          <button
            type="button"
            aria-label="Fermer la notification"
            onClick={() => setToast('')}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Modals */}
      {inspectingChannel && (
        <ChannelDetailModal
          channel={inspectingChannel}
          selected={selectedIds.includes(inspectingChannel.id)}
          score={scoreChannel(
            inspectingChannel,
            activity,
            workspace.markets,
            preferDirect
          )}
          accessCheck={accessChecks[inspectingChannel.id]}
          checkingId={checkingId}
          onCheckAccess={handleCheckAccess}
          onToggleSelect={toggleSelectChannel}
          onClose={() => setInspectingChannel(null)}
        />
      )}

      {compareOpen && (
        <CompareModal
          channels={selectedChannels}
          getScoreTotal={(ch) =>
            scoreChannel(ch, activity, workspace.markets, preferDirect).total
          }
          onExportComparison={handleExportComparison}
          onPrepareAd={() => {
            setCompareOpen(false);
            setComposerOpen(true);
          }}
          onClose={() => setCompareOpen(false)}
        />
      )}

      {composerOpen && (
        <CampaignComposerModal
          title={draftTitle}
          body={draftBody}
          markets={workspace.markets}
          selectedChannels={selectedChannels}
          contact={workspace.contact}
          onChangeTitle={setDraftTitle}
          onChangeBody={setDraftBody}
          onCopy={handleCopyDraft}
          onSaveDraft={handleSaveDraft}
          onOpenKit={() => {
            setComposerOpen(false);
            setKitOpen(true);
          }}
          onGoToContacts={() => {
            setComposerOpen(false);
            switchTab('contacts');
          }}
          onClose={() => setComposerOpen(false)}
        />
      )}

      {kitOpen && (
        <DiffusionKitModal
          title={draftTitle}
          body={draftBody}
          selectedChannels={selectedChannels}
          onEdit={() => {
            setKitOpen(false);
            setComposerOpen(true);
          }}
          onExportKit={handleExportKit}
          onClose={() => setKitOpen(false)}
        />
      )}
    </div>
  );
}